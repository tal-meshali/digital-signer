// Server side of the field type registry.
//
// To add a field type:
//   1. add an entry here with `validate` and `draw`
//   2. add the matching entry in web/src/fieldTypes.js (editor + filler UI)
//
// validate(value, field) -> { ok: true, value, summary } | { ok: false, error }
//   `value` is what gets drawn; `summary` is the plain-text version kept in
//   the submission record and the notification email (null to omit).
// draw(ctx, value) -> draws onto ctx.page inside ctx.frame
// emptyValue (optional) -> the value an untouched field stands for. A type
//   that has one is never "missing", even when the field is required.

import { degrees, rgb } from 'pdf-lib';
import { drawTextInFrame } from './text.js';

const INK = rgb(0.05, 0.05, 0.2);
const MAX_SIGNATURE_BYTES = 400 * 1024;
const MAX_TEXT_LENGTH = 2000;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const isEmpty = (v) => v === undefined || v === null || v === '' || v === false;

export const fieldTypes = {
  signature: {
    validate(value) {
      if (typeof value !== 'string' || !value.startsWith('data:image/png;base64,')) {
        return { ok: false, error: 'invalid signature' };
      }
      const bytes = Buffer.from(value.slice('data:image/png;base64,'.length), 'base64');
      if (bytes.length < 60 || !bytes.subarray(0, 8).equals(PNG_MAGIC)) {
        return { ok: false, error: 'invalid signature image' };
      }
      if (bytes.length > MAX_SIGNATURE_BYTES) return { ok: false, error: 'signature image too large' };
      return { ok: true, value: bytes, summary: '[signed]' };
    },
    async draw({ pdf, page, frame }, bytes) {
      const image = await pdf.embedPng(bytes);
      const pad = Math.min(2, frame.width * 0.03);
      const scale = Math.min((frame.width - pad * 2) / image.width, (frame.height - pad * 2) / image.height);
      const w = image.width * scale;
      const h = image.height * scale;
      const u = frame.left + (frame.width - w) / 2;
      const v = frame.top + (frame.height - h) / 2 + h; // bottom-left corner in view space
      const p = frame.place(u, v);
      page.drawImage(image, { x: p.x, y: p.y, width: w, height: h, rotate: degrees(frame.rotation) });
    },
  },

  text: {
    validate(value) {
      if (typeof value !== 'string') return { ok: false, error: 'invalid text' };
      const text = value.replace(/\r\n?/g, '\n').trim();
      if (text.length > MAX_TEXT_LENGTH) return { ok: false, error: 'text too long' };
      return { ok: true, value: text, summary: text };
    },
    draw({ page, frame, font }, text) {
      drawTextInFrame(page, frame, text, font);
    },
  },

  date: {
    validate(value) {
      const m = typeof value === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
      if (!m) return { ok: false, error: 'invalid date' };
      const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
      if (d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return { ok: false, error: 'invalid date' };
      const text = `${m[3]}/${m[2]}/${m[1]}`;
      return { ok: true, value: text, summary: text };
    },
    draw({ page, frame, font }, text) {
      drawTextInFrame(page, frame, text, font, { align: 'left' });
    },
  },

  checkbox: {
    // An unticked box is an answer ("no"), not a missing value.
    emptyValue: false,
    validate(value) {
      if (typeof value !== 'boolean') return { ok: false, error: 'invalid checkbox' };
      return { ok: true, value, summary: value ? 'yes' : 'no' };
    },
    draw({ page, frame }, checked) {
      if (!checked) return;
      const s = Math.min(frame.width, frame.height) * 0.8;
      const left = frame.left + (frame.width - s) / 2;
      const top = frame.top + (frame.height - s) / 2;
      const pt = (fx, fy) => frame.place(left + fx * s, top + fy * s);
      const thickness = Math.max(1, s * 0.12);
      const a = pt(0.12, 0.55);
      const b = pt(0.4, 0.82);
      const c = pt(0.9, 0.18);
      page.drawLine({ start: a, end: b, thickness, color: INK });
      page.drawLine({ start: b, end: c, thickness, color: INK });
    },
  },
};

export const FIELD_TYPE_NAMES = Object.keys(fieldTypes);

/** Validate the admin-defined field list before saving it. */
export function validateFieldDefinitions(fields, pageCount) {
  if (!Array.isArray(fields)) throw new Error('fields must be a list');
  if (fields.length > 300) throw new Error('too many fields');
  const ids = new Set();
  return fields.map((f) => {
    if (!f || typeof f !== 'object') throw new Error('invalid field');
    const id = String(f.id || '');
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || ids.has(id)) throw new Error('invalid field id');
    ids.add(id);
    if (!fieldTypes[f.type]) throw new Error(`unknown field type: ${f.type}`);
    const page = Number(f.page);
    if (!Number.isInteger(page) || page < 0 || page >= pageCount) throw new Error('field is on a page that does not exist');
    const num = (n) => {
      const v = Number(n);
      if (!Number.isFinite(v) || v < 0 || v > 1) throw new Error('invalid field position');
      return Math.round(v * 1e5) / 1e5;
    };
    const x = num(f.x);
    const y = num(f.y);
    const w = num(f.w);
    const h = num(f.h);
    if (w < 0.004 || h < 0.004 || x + w > 1.0001 || y + h > 1.0001) throw new Error('invalid field size');
    return {
      id,
      type: f.type,
      page,
      x,
      y,
      w,
      h,
      label: String(f.label || '').slice(0, 120),
      required: f.required !== false,
    };
  });
}

/**
 * Check submitted values against the saved field list.
 * Returns { values: Map(fieldId -> drawable value), summary: [{label, type, value}] }
 * or throws an Error with `.fieldId` set.
 */
export function validateSubmission(fields, submitted) {
  const input = submitted && typeof submitted === 'object' ? submitted : {};
  const values = new Map();
  const summary = [];
  for (const field of fields) {
    const type = fieldTypes[field.type];
    let raw = input[field.id];
    let empty = isEmpty(raw) || (typeof raw === 'string' && raw.trim() === '');
    if (empty && type.emptyValue !== undefined) {
      raw = type.emptyValue;
      empty = false;
    }
    if (empty) {
      if (field.required) {
        const err = new Error(`"${field.label || field.type}" is required`);
        err.fieldId = field.id;
        throw err;
      }
      continue;
    }
    const result = type.validate(raw, field);
    if (!result.ok) {
      const err = new Error(`${field.label || field.type}: ${result.error}`);
      err.fieldId = field.id;
      throw err;
    }
    values.set(field.id, result.value);
    if (result.summary != null) summary.push({ label: field.label || field.type, type: field.type, value: result.summary });
  }
  return { values, summary };
}
