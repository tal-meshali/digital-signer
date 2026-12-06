import zlib from 'node:zlib';
import express from 'express';
import { PDFDocument, StandardFonts, degrees } from 'pdf-lib';
import { createApp } from '../lib/app.js';
import { createMemoryStore } from '../lib/store.js';

/** Minimal RGBA PNG with a diagonal stroke, like a drawn signature. */
export function makePng(w = 120, h = 50) {
  const stride = w * 4 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * stride + 1 + x * 4;
      raw[i + 2] = 120;
      raw[i + 3] = Math.abs((x * h) / w - y) < 2 ? 255 : 0;
    }
  }
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = table[(c ^ b) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export const signatureDataUrl = () => `data:image/png;base64,${makePng().toString('base64')}`;

export async function makePdf({ pages = 1, rotation = 0 } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Agreement page ${i + 1}`, { x: 50, y: 780, size: 18, font });
    page.setRotation(degrees(rotation));
  }
  return Buffer.from(await doc.save());
}

/** Start the API on a random port with an in-memory store and a fake mailer. */
export async function startApi({ mailConfigured = true, failMail = false, ownerLang = 'en' } = {}) {
  const sent = [];
  const mailer = {
    configured: mailConfigured,
    from: 'admin@visa-kal.co.il',
    async send(message) {
      if (failMail) throw new Error('SMTP down');
      sent.push(message);
    },
  };
  const tokens = {
    good: { email: 'admin@visa-kal.co.il', email_verified: true },
    unverified: { email: 'admin@visa-kal.co.il', email_verified: false },
    stranger: { email: 'someone@example.com', email_verified: true },
  };
  const store = createMemoryStore();
  const api = createApp({
    store,
    mailer,
    verifyToken: async (t) => {
      if (!tokens[t]) throw new Error('bad token');
      return tokens[t];
    },
    config: { adminEmails: ['admin@visa-kal.co.il'], notifyTo: '', ownerLang },
  });
  // Cloud Functions parses bodies before our app runs; do the same here.
  const host = express();
  host.use(express.raw({ type: 'application/pdf', limit: '25mb' }), (req, res, next) => {
    if (Buffer.isBuffer(req.body)) req.rawBody = req.body;
    next();
  });
  host.use(express.json({ limit: '10mb' }));
  host.use(api);
  const server = await new Promise((resolve) => {
    const s = host.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { token, json, body, headers } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(json ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: json ? JSON.stringify(json) : body,
    });
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data };
  };
  return { call, sent, store, mailer, close: () => server.close() };
}
