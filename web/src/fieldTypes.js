// Browser side of the field type registry.
//
// To add a field type:
//   1. add an entry here (how it looks in the editor, how a filler fills it)
//   2. add the matching entry in functions/lib/fieldTypes.js (validate + draw)
//
// Each entry:
//   name          shown in the editor toolbar
//   icon          inline SVG
//   sizePt        default size in PDF points when placed with a single click
//   isFilled(v)   does this value count as filled?
//   validWhenEmpty   (optional) true when leaving the field untouched is a
//                 valid answer, so it is never asked for or marked as missing
//   renderValue(box, v)   show the value inside the field box on the page
//   edit(ctx)     let the filler enter a value; resolves to the new value,
//                 or undefined to leave it unchanged.
//                 ctx = { field, value, title, t (strings), values, fields }

import { openDialog } from './dialog.js';
import { h } from './dom.js';
import { createSignaturePad } from './signaturePad.js';

const svg = (path) =>
  `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;

const todayIso = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export const fieldTypes = {
  signature: {
    name: 'Signature',
    icon: svg('<path d="M3 17c3-6 5-10 7-10s0 8 2 8 3-4 4-4 1 3 5 3"/><path d="M3 21h18"/>'),
    sizePt: { w: 170, h: 48 },
    isFilled: (v) => typeof v === 'string' && v.startsWith('data:image/png'),
    renderValue(box, value) {
      box.append(h('img.value-signature', { src: value, alt: '' }));
    },
    async edit({ field, title, t, values, fields }) {
      const canvas = h('canvas.signature-canvas', { 'aria-label': t.drawHint });
      const ratio = Math.min(5, Math.max(1.6, field.aspect || 3));
      canvas.style.aspectRatio = String(ratio);
      const previous = fields
        .filter((f) => f.type === 'signature' && f.id !== field.id && fieldTypes.signature.isFilled(values[f.id]))
        .map((f) => values[f.id])
        .pop();
      let pad;
      let result;
      const clear = h('button.btn', { type: 'button', onclick: () => pad.clear() }, t.clear);
      const ok = await openDialog({
        title,
        className: 'dialog-wide',
        content: [
          h('div.signature-area', canvas, h('div.signature-line')),
          h('p.hint', t.drawHint),
          previous
            ? h('button.btn.link', {
                type: 'button',
                onclick: (e) => {
                  result = previous;
                  e.target.closest('dialog').close('ok');
                },
              }, t.usePrevious)
            : null,
        ],
        primary: t.done,
        cancel: t.cancel,
        extra: [clear],
        onOpen() {
          pad = createSignaturePad(canvas);
        },
      });
      const drawn = pad.toDataUrl();
      pad.destroy();
      if (!ok) return undefined;
      // Confirming an empty pad keeps whatever was there before.
      return result ?? drawn ?? undefined;
    },
  },

  text: {
    name: 'Text',
    icon: svg('<path d="M5 6h14M12 6v13M9 19h6"/>'),
    sizePt: { w: 180, h: 22 },
    isFilled: (v) => typeof v === 'string' && v.trim() !== '',
    renderValue(box, value) {
      box.append(h('span.value-text', { dir: 'auto' }, value));
    },
    async edit({ field, value, title, t }) {
      const multiline = field.heightPt >= 34;
      const input = multiline
        ? h('textarea.input', { rows: 4, maxLength: 2000, dir: 'auto', autofocus: true })
        : h('input.input', { type: 'text', maxLength: 300, dir: 'auto', autofocus: true, enterKeyHint: 'done', autocomplete: 'off' });
      input.value = value || '';
      input.setAttribute('aria-label', title);
      const ok = await openDialog({ title, content: input, primary: t.done, cancel: t.cancel });
      return ok ? input.value.trim() : undefined;
    },
  },

  date: {
    name: 'Date',
    icon: svg('<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>'),
    sizePt: { w: 95, h: 22 },
    isFilled: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || ''),
    renderValue(box, value) {
      const [y, m, d] = value.split('-');
      box.append(h('span.value-text', { dir: 'ltr' }, `${d}/${m}/${y}`));
    },
    async edit({ value, title, t }) {
      const input = h('input.input', { type: 'date', autofocus: true });
      input.value = value || todayIso();
      input.setAttribute('aria-label', title);
      const today = h('button.btn', { type: 'button', onclick: () => (input.value = todayIso()) }, t.today);
      const ok = await openDialog({ title, content: input, primary: t.done, cancel: t.cancel, extra: [today] });
      return ok ? input.value : undefined;
    },
  },

  checkbox: {
    name: 'Checkbox',
    icon: svg('<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 5-6"/>'),
    sizePt: { w: 16, h: 16 },
    isFilled: (v) => v === true,
    // An unticked box is an answer ("no"), not a missing value.
    validWhenEmpty: true,
    renderValue(box) {
      box.insertAdjacentHTML(
        'beforeend',
        '<svg class="value-check" viewBox="0 0 10 10" aria-hidden="true"><path d="M1.2 5.5 4 8.2 9 1.8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
      );
    },
    // Toggles in place; no dialog needed.
    async edit({ value }) {
      return value !== true;
    },
  },
};

export const FIELD_TYPE_NAMES = Object.keys(fieldTypes);
