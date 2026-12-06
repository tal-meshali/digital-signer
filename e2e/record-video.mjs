// Records a short screen video of creating a document template, in Hebrew.
// Run with:  npm run video      (output: e2e/out/create-template.webm)

import { spawn } from 'node:child_process';
import { mkdir, readdir, rename, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { samplePdf } from './sample.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { SMTPServer } = require('smtp-server');

const OUT = new URL('./out/', import.meta.url).pathname;
const TMP = `${OUT}video-tmp/`;
const SITE = 'http://localhost:5173';
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const ADMIN = { email: 'admin@visa-kal.co.il', password: 'correct horse battery' };
const SIZE = { width: 1280, height: 800 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await mkdir(TMP, { recursive: true });

const smtp = new SMTPServer({ disabledCommands: ['STARTTLS', 'AUTH'], onData: (stream, s, done) => stream.resume().on('end', done) });
await new Promise((resolve) => smtp.listen(2525, '127.0.0.1', resolve));

const vite = spawn('npx', ['vite', '--host', 'localhost'], { cwd: new URL('../web/', import.meta.url).pathname, stdio: 'ignore' });
for (let i = 0; ; i++) {
  try {
    if ((await fetch(SITE)).ok) break;
  } catch {
    /* not up yet */
  }
  if (i > 100) throw new Error('web dev server did not start');
  await sleep(200);
}

const post = async (url, body, headers = {}) => {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return res.json();
};
const account = await post(`${AUTH}/accounts:signUp?key=demo-key`, { ...ADMIN, returnSecureToken: true });
if (account.localId) await post(`${AUTH}/accounts:update?key=demo-key`, { localId: account.localId, emailVerified: true }, { Authorization: 'Bearer owner' });

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: SIZE, locale: 'he-IL', recordVideo: { dir: TMP, size: SIZE } });
const page = await context.newPage();

// Headless video shows no pointer, so draw one, plus a caption bar. Both are
// popovers so they stay above modal dialogs.
await page.addInitScript(() => {
  window.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style');
    style.textContent = `
      #demo-cursor, #demo-caption { position: fixed; margin: 0; border: 0; pointer-events: none; overflow: visible; }
      #demo-cursor { inset: auto; left: 0; top: 0; width: 22px; height: 22px; padding: 0; background: none;
        transition: scale .12s; transform-origin: 3px 3px; }
      #demo-cursor.down { scale: .8; }
      #demo-caption { inset: auto 0 26px 0; width: fit-content; max-width: 80vw; margin-inline: auto; padding: 12px 22px;
        border-radius: 12px; background: rgb(18 22 40 / 92%); color: #fff; font: 600 21px/1.35 system-ui, sans-serif;
        text-align: center; opacity: 0; transition: opacity .25s; }
      #demo-caption.on { opacity: 1; }`;
    document.head.append(style);
    const cursor = document.createElement('div');
    cursor.id = 'demo-cursor';
    cursor.popover = 'manual';
    cursor.innerHTML =
      '<svg viewBox="0 0 22 22" width="22" height="22"><path d="M3 2l15 9-6.5 1.6L9 19z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    const caption = document.createElement('div');
    caption.id = 'demo-caption';
    caption.popover = 'manual';
    caption.dir = 'rtl';
    document.body.append(caption, cursor);
    const raise = () => {
      for (const el of [caption, cursor]) {
        if (el.matches(':popover-open')) el.hidePopover();
        el.showPopover();
      }
    };
    raise();
    new MutationObserver((list) => {
      if (list.some((m) => [...m.addedNodes].some((n) => n.nodeName === 'DIALOG'))) setTimeout(raise, 0);
    }).observe(document.body, { childList: true });
    const saved = JSON.parse(sessionStorage.getItem('demo-cursor') || '{"x":640,"y":400}');
    const place = (x, y) => {
      cursor.style.translate = `${x - 3}px ${y - 2}px`;
      sessionStorage.setItem('demo-cursor', JSON.stringify({ x, y }));
    };
    place(saved.x, saved.y);
    document.addEventListener('mousemove', (e) => place(e.clientX, e.clientY), true);
    document.addEventListener('mousedown', () => cursor.classList.add('down'), true);
    document.addEventListener('mouseup', () => cursor.classList.remove('down'), true);
  });
});

let pos = { x: 640, y: 400 };
async function moveTo(x, y, ms = 650) {
  const steps = Math.max(8, Math.round(ms / 16));
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2; // ease in-out
    await page.mouse.move(pos.x + (x - pos.x) * e, pos.y + (y - pos.y) * e);
    await sleep(ms / steps);
  }
  pos = { x, y };
}
async function centre(locator) {
  const b = await locator.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}
async function click(locator) {
  const c = await centre(locator);
  await moveTo(c.x, c.y);
  await sleep(150);
  await page.mouse.down();
  await sleep(90);
  await page.mouse.up();
  await sleep(350);
}
async function caption(text) {
  await page.evaluate((s) => {
    const el = document.getElementById('demo-caption');
    el.textContent = s;
    el.classList.toggle('on', Boolean(s));
  }, text);
  await sleep(text ? 900 : 200);
}
const type = (text) => page.keyboard.type(text, { delay: 55 });
async function showPoint(layer, fy) {
  await layer.evaluate((el, f) => {
    const r = el.getBoundingClientRect();
    window.scrollTo({ top: window.scrollY + r.top + r.height * f - window.innerHeight * 0.45, behavior: 'smooth' });
  }, fy);
  await sleep(700);
}
async function drawField(tool, pageIndex, x, y, w, h, label) {
  const button = page.getByRole('button', { name: tool, exact: true });
  if ((await button.getAttribute('aria-pressed')) !== 'true') await click(button);
  const layer = page.locator('.page-layer').nth(pageIndex);
  await showPoint(layer, y + h / 2);
  const box = await layer.boundingBox();
  await moveTo(box.x + x * box.width, box.y + y * box.height);
  await page.mouse.down();
  await moveTo(box.x + (x + w) * box.width, box.y + (y + h) * box.height, 800);
  await page.mouse.up();
  await sleep(300);
  if (label) {
    const input = page.getByLabel('התווית שתוצג לממלא');
    await click(input);
    await input.selectText();
    await type(label);
    await sleep(350);
  }
}

try {
  // ---- sign in
  await page.goto(SITE);
  await page.getByLabel('מייל').waitFor();
  await caption('מתחברים לאתר הניהול');
  await click(page.getByLabel('מייל'));
  await type(ADMIN.email);
  await click(page.getByLabel('סיסמה', { exact: true }));
  await type(ADMIN.password);
  await click(page.getByRole('button', { name: 'התחברות', exact: true }));
  await page.getByRole('heading', { name: 'מסמכים' }).waitFor();
  await sleep(600);

  // ---- upload
  await caption('מעלים את המסמך: PDF או תמונה סרוקה');
  const c = await centre(page.locator('.dropzone'));
  await moveTo(c.x, c.y);
  await sleep(700);
  await page.locator('input[type=file]').setInputFiles({ name: 'הסכם שירות.pdf', mimeType: 'application/pdf', buffer: await samplePdf() });
  await page.locator('.page.is-rendered').first().waitFor();
  await sleep(900);

  // ---- text fields
  await caption('בוחרים סוג שדה, וגוררים על העמוד כדי לסמן איפה ממלאים');
  await drawField('טקסט', 0, 0.22, 0.172, 0.42, 0.028, 'שם מלא');
  await caption('נותנים לכל שדה תווית שהממלא יראה');
  await drawField('טקסט', 0, 0.22, 0.214, 0.42, 0.028, 'מספר זהות');
  await drawField('טקסט', 0, 0.222, 0.287, 0.666, 0.07, 'כתובת');

  // ---- checkbox
  await caption('יש גם תיבות סימון ותאריכים');
  await drawField('תיבת סימון', 0, 0.1, 0.519, 0.022, 0.016, 'אישור התנאים');
  await drawField('תאריך', 1, 0.17, 0.148, 0.21, 0.026, 'תאריך');

  // ---- signature
  await caption('ושדה חתימה, שבו הממלא יחתום באצבע או בעכבר');
  await drawField('חתימה', 1, 0.22, 0.2, 0.4, 0.075, 'חתימה');

  // ---- move and resize
  await caption('אפשר להזיז שדה או לשנות את גודלו בכל רגע');
  await click(page.getByRole('button', { name: 'בחירה', exact: true }));
  const sig = page.locator('.efield-signature');
  let b = await sig.boundingBox();
  await moveTo(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await moveTo(b.x + b.width / 2 + 60, b.y + b.height / 2 - 14, 700);
  await page.mouse.up();
  await sleep(300);
  const handle = await centre(sig.locator('.handle-se'));
  await moveTo(handle.x, handle.y);
  await page.mouse.down();
  await moveTo(handle.x - 70, handle.y + 4, 700);
  await page.mouse.up();
  await sleep(500);

  await caption('השינויים נשמרים אוטומטית');
  const state = await centre(page.locator('.save-state'));
  await moveTo(state.x, state.y);
  await page.getByText('כל השינויים נשמרו').waitFor();
  await sleep(1200);

  // ---- share
  await caption('לסיום לוחצים "שיתוף" ומקבלים קישור לחתימה');
  await click(page.getByRole('button', { name: 'שיתוף', exact: true }));
  await sleep(900);
  await click(page.getByRole('button', { name: 'העתקת הקישור' }));
  await sleep(700);
  await caption('אפשר גם לשלוח את הקישור ישירות במייל');
  await click(page.getByLabel('שליחת הקישור במייל'));
  await type('dana@example.com');
  await click(page.getByRole('button', { name: 'שליחה', exact: true }));
  await page.getByText('הקישור נשלח אל dana@example.com.').waitFor();
  await sleep(1600);
  await caption('המסמך החתום יגיע במייל כקובץ PDF');
  await sleep(2600);
} finally {
  await context.close(); // flushes the video file
  await browser.close();
  vite.kill();
  smtp.close();
}

const [file] = await readdir(TMP);
await rename(`${TMP}${file}`, `${OUT}create-template.webm`);
await rm(TMP, { recursive: true, force: true });
console.log(`Video saved to ${OUT}create-template.webm`);
process.exit(0);
