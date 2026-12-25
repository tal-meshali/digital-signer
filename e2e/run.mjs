// End-to-end check against the Firebase emulators:
//   admin signs in -> uploads a PDF -> marks fields -> shares the link ->
//   a filler on a phone fills and signs -> the signed PDF arrives by email.
//
// Run with:  npm run test:e2e
// Needs Playwright (npm i -D playwright && npx playwright install chromium).

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { samplePdf } from './sample.mjs';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const { SMTPServer } = require('smtp-server');
const { simpleParser } = require('mailparser');

const OUT = new URL('./out/', import.meta.url).pathname;
const SITE = 'http://localhost:5173';
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const ADMIN = { email: 'admin@visa-kal.co.il', password: 'correct horse battery' };

await mkdir(OUT, { recursive: true });

// --- mail catcher -----------------------------------------------------------
const mails = [];
const smtp = new SMTPServer({
  disabledCommands: ['STARTTLS', 'AUTH'],
  onData(stream, session, done) {
    simpleParser(stream).then((mail) => {
      mails.push(mail);
      done();
    }, done);
  },
});
await new Promise((resolve) => smtp.listen(2525, '127.0.0.1', resolve));

// --- web dev server ---------------------------------------------------------
const vite = spawn('npx', ['vite', '--host', 'localhost'], { cwd: new URL('../web/', import.meta.url).pathname, stdio: 'ignore' });
for (let i = 0; ; i++) {
  try {
    if ((await fetch(SITE)).ok) break;
  } catch {
    /* not up yet */
  }
  if (i > 100) throw new Error('web dev server did not start');
  await new Promise((r) => setTimeout(r, 200));
}

// --- admin account in the Auth emulator ------------------------------------
async function post(url, body, headers = {}) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(JSON.stringify(data));
  return data;
}
const account = await post(`${AUTH}/accounts:signUp?key=demo-key`, { ...ADMIN, returnSecureToken: true });
const outsider = await post(`${AUTH}/accounts:signUp?key=demo-key`, { email: 'outsider@example.com', password: 'whatever-123', returnSecureToken: true });

const browser = await chromium.launch();
let failed = false;
try {
  // ======================================================= admin, desktop
  const desktop = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true });
  const admin = await desktop.newPage();
  admin.on('pageerror', (e) => {
    throw e;
  });
  await admin.goto(SITE);
  await admin.getByLabel('Email').fill(ADMIN.email);
  await admin.getByLabel('Password', { exact: true }).fill('wrong password');
  await admin.getByRole('button', { name: 'Sign in', exact: true }).click();
  await admin.getByText('The email or password is not correct.').waitFor();
  await admin.screenshot({ path: `${OUT}01-login.png` });

  // An unverified address is not let in.
  await admin.getByLabel('Password', { exact: true }).fill(ADMIN.password);
  await admin.getByRole('button', { name: 'Sign in', exact: true }).click();
  await admin.getByRole('heading', { name: 'Verify your email' }).waitFor();
  await post(`${AUTH}/accounts:update?key=demo-key`, { localId: account.localId, emailVerified: true }, { Authorization: 'Bearer owner' });
  await admin.getByRole('button', { name: 'I have verified, continue' }).click();
  await admin.getByRole('heading', { name: 'Documents' }).waitFor();

  // Upload
  await admin.locator('input[type=file]').setInputFiles({ name: 'Service agreement.pdf', mimeType: 'application/pdf', buffer: await samplePdf() });
  await admin.locator('.page.is-rendered').first().waitFor();
  const formId = /#\/form\/([\w-]+)/.exec(admin.url())[1];

  // Mark fields. Coordinates are fractions of the page.
  // Tools stay selected after use; clicking the active one would switch it off.
  const pickTool = async (tool) => {
    const button = admin.getByRole('button', { name: tool, exact: true });
    if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
  };
  // Scroll so that a point on a page sits in the middle of the window.
  const showPoint = (layer, fy) =>
    layer.evaluate((el, f) => {
      const r = el.getBoundingClientRect();
      window.scrollTo(0, window.scrollY + r.top + r.height * f - window.innerHeight / 2);
    }, fy);
  const drawField = async (tool, pageIndex, x, y, w, h, label) => {
    await pickTool(tool);
    const layer = admin.locator('.page-layer').nth(pageIndex);
    await showPoint(layer, y + h / 2);
    const box = await layer.boundingBox();
    await admin.mouse.move(box.x + x * box.width, box.y + y * box.height);
    await admin.mouse.down();
    await admin.mouse.move(box.x + (x + w / 2) * box.width, box.y + (y + h / 2) * box.height, { steps: 4 });
    await admin.mouse.move(box.x + (x + w) * box.width, box.y + (y + h) * box.height, { steps: 4 });
    await admin.mouse.up();
    if (label) await admin.getByLabel('Label shown to the filler').fill(label);
  };
  await drawField('Text', 0, 0.22, 0.172, 0.42, 0.028, 'Full name');
  await drawField('Text', 0, 0.22, 0.214, 0.42, 0.028, 'ID number');
  await drawField('Text', 0, 0.222, 0.287, 0.666, 0.07, 'Address');
  await drawField('Checkbox', 0, 0.1, 0.519, 0.022, 0.016, 'I accept the terms');
  await drawField('Date', 1, 0.17, 0.148, 0.21, 0.026, 'Date');
  await drawField('Signature', 1, 0.22, 0.2, 0.4, 0.075, 'Signature');
  // One optional field, dropped with a single click.
  await pickTool('Text');
  const l0 = admin.locator('.page-layer').first();
  await showPoint(l0, 0.62);
  const b0 = await l0.boundingBox();
  await admin.mouse.click(b0.x + 0.5 * b0.width, b0.y + 0.62 * b0.height);
  await admin.getByLabel('Label shown to the filler').fill('Notes');
  await admin.getByLabel('Required').uncheck();
  await admin.keyboard.press('Escape');
  await admin.getByText('All changes saved').waitFor();

  // Move and resize with the pointer, then nudge with the keyboard.
  const notes = admin.locator('.efield', { hasText: 'Notes' });
  const nb = await notes.boundingBox();
  await admin.mouse.move(nb.x + nb.width / 2, nb.y + nb.height / 2);
  await admin.mouse.down();
  await admin.mouse.move(nb.x + nb.width / 2 - 100, nb.y + nb.height / 2 + 30, { steps: 5 });
  await admin.mouse.up();
  const hb = await notes.locator('.handle-se').boundingBox();
  await admin.mouse.move(hb.x + 5, hb.y + 5);
  await admin.mouse.down();
  await admin.mouse.move(hb.x + 85, hb.y + 15, { steps: 5 });
  await admin.mouse.up();
  await admin.keyboard.press('ArrowDown');
  const moved = await notes.boundingBox();
  assert.ok(moved.x < nb.x - 80 && moved.width > nb.width + 60, 'field moved and resized');
  await admin.getByText('All changes saved').waitFor();
  await admin.evaluate(() => window.scrollTo(0, 0));
  await admin.screenshot({ path: `${OUT}02-editor.png` });

  // Reload: the fields come back from the server.
  await admin.reload();
  await admin.locator('.efield').first().waitFor();
  assert.equal(await admin.locator('.efield').count(), 7);

  // Phone-sized editor: tapping a field offers a delete button right on it.
  await admin.setViewportSize({ width: 390, height: 800 });
  const spare = admin.locator('.efield', { hasText: 'Notes' });
  await spare.scrollIntoViewIfNeeded();
  assert.equal(await admin.locator('.efield-actions').count(), 0);
  await spare.click();
  const deleteOnField = admin.locator('.efield-actions').getByRole('button', { name: 'Delete field' });
  await deleteOnField.waitFor();
  await admin.screenshot({ path: `${OUT}02b-editor-phone-delete.png` });
  await deleteOnField.click();
  assert.equal(await admin.locator('.efield').count(), 6);
  await admin.getByText('All changes saved').waitFor();
  await admin.setViewportSize({ width: 1360, height: 900 });

  // Share
  await admin.getByRole('button', { name: 'Share' }).click();
  const link = await admin.getByLabel('Signing link').inputValue();
  assert.ok(link.includes(formId));
  await admin.getByLabel('Email the link to someone').fill('dana@example.com');
  await admin.getByRole('button', { name: 'Send', exact: true }).click();
  await admin.getByText('Link sent to dana@example.com.').waitFor();
  await admin.screenshot({ path: `${OUT}03-share.png` });
  await admin.getByRole('button', { name: 'Close' }).click();
  assert.equal(mails.length, 1);
  assert.ok(mails[0].text.includes(link));

  // ======================================================== filler, phone
  const phone = await browser.newContext({ ...devices['iPhone 13'], locale: 'he-IL', acceptDownloads: true });
  const filler = await phone.newPage();
  filler.on('pageerror', (e) => {
    throw e;
  });
  await filler.goto(link);
  await filler.locator('.page.is-rendered').first().waitFor();
  assert.equal(await filler.evaluate(() => document.documentElement.dir), 'rtl');
  await filler.screenshot({ path: `${OUT}04-filler-start.png` });

  const dialog = filler.locator('dialog[open]');
  const typeInto = async (value) => {
    await dialog.locator('.input').fill(value);
    await dialog.getByRole('button', { name: 'אישור' }).click();
    await dialog.waitFor({ state: 'detached' });
  };
  // Trying to finish early leads to the first missing field instead.
  await filler.getByRole('button', { name: 'התחלה' }).click();
  await dialog.getByRole('heading', { name: 'Full name' }).waitFor();
  await typeInto('דנה לוי (Dana Levi)');
  await filler.getByRole('button', { name: 'לשדה הבא' }).click();
  await dialog.getByRole('heading', { name: 'ID number' }).waitFor();
  await typeInto('012345678');
  await filler.getByRole('button', { name: 'לשדה הבא' }).click();
  await dialog.getByRole('heading', { name: 'Address' }).waitFor();
  await typeInto('רחוב הרצל 12, דירה 4\nתל אביב 6100000');
  // An unticked checkbox is a valid answer: it is not marked as required,
  // is not counted as missing, and the document can be sent without it.
  const terms = filler.getByRole('button', { name: /I accept the terms/ });
  assert.equal(await terms.evaluate((el) => el.classList.contains('is-required')), false);
  await terms.tap();
  assert.equal(await terms.getAttribute('aria-pressed'), 'true');
  await terms.tap();
  assert.equal(await terms.getAttribute('aria-pressed'), 'false');
  await filler.getByRole('button', { name: 'לשדה הבא' }).click();
  await dialog.getByRole('heading', { name: 'Date' }).waitFor();
  await dialog.locator('.input').fill('2026-12-06');
  await dialog.getByRole('button', { name: 'אישור' }).click();

  await filler.getByRole('button', { name: 'לשדה הבא' }).click();
  await dialog.getByRole('heading', { name: 'Signature' }).waitFor();
  const cb = await dialog.locator('canvas').boundingBox();
  const stroke = async (points) => {
    await filler.mouse.move(cb.x + points[0][0] * cb.width, cb.y + points[0][1] * cb.height);
    await filler.mouse.down();
    for (const [px, py] of points.slice(1)) await filler.mouse.move(cb.x + px * cb.width, cb.y + py * cb.height, { steps: 6 });
    await filler.mouse.up();
  };
  await stroke([[0.12, 0.7], [0.2, 0.25], [0.26, 0.72], [0.33, 0.3], [0.4, 0.7], [0.5, 0.45], [0.58, 0.68], [0.7, 0.35]]);
  await stroke([[0.1, 0.8], [0.5, 0.74], [0.88, 0.8]]);
  await filler.screenshot({ path: `${OUT}05-filler-signature.png` });
  await dialog.getByRole('button', { name: 'אישור' }).click();
  await dialog.waitFor({ state: 'detached' });
  await filler.getByText('כל שדות החובה מולאו').waitFor();
  await filler.screenshot({ path: `${OUT}06-filler-filled.png` });
  await filler.evaluate(() => window.scrollTo(0, 0));
  await filler.screenshot({ path: `${OUT}07-filler-filled-top.png` });

  await filler.getByRole('button', { name: 'סיום' }).click();
  await dialog.locator('input[type=email]').fill('dana@example.com');
  await filler.screenshot({ path: `${OUT}08-filler-finish.png` });
  await dialog.getByRole('button', { name: 'חתימה ושליחה' }).click();
  await filler.getByRole('heading', { name: 'תודה, המסמך נשלח' }).waitFor();
  await filler.screenshot({ path: `${OUT}09-filler-done.png` });
  const [download] = await Promise.all([filler.waitForEvent('download'), filler.getByRole('button', { name: 'הורדת ה-PDF החתום' }).click()]);
  assert.match(download.suggestedFilename(), /Service agreement - signed\.pdf/);

  // ================================================================ email
  assert.equal(mails.length, 3, 'owner notification and filler copy were sent');
  const [, toOwner, toFiller] = mails;
  assert.equal(toOwner.from.value[0].address, 'admin@visa-kal.co.il');
  assert.equal(toOwner.to.value[0].address, 'admin@visa-kal.co.il');
  assert.equal(toOwner.subject, 'נחתם: Service agreement');
  assert.match(toOwner.text, /Full name: דנה לוי \(Dana Levi\)/);
  assert.equal(toFiller.to.value[0].address, 'dana@example.com');
  const attachment = toOwner.attachments[0];
  assert.equal(attachment.contentType, 'application/pdf');
  assert.equal(attachment.content.subarray(0, 5).toString(), '%PDF-');
  await writeFile(`${OUT}signed.pdf`, attachment.content);

  // ================================================= admin sees the result
  await admin.goto(`${SITE}/#/form/${formId}/submissions`);
  await admin.getByText('Emailed').waitFor();
  await admin.screenshot({ path: `${OUT}10-submissions.png` });
  const [adminDownload] = await Promise.all([admin.waitForEvent('download'), admin.getByRole('button', { name: 'Download PDF' }).click()]);
  assert.ok(adminDownload.suggestedFilename().endsWith('.pdf'));
  await admin.goto(`${SITE}/#/`);
  await admin.getByText('1 signed').first().waitFor();
  await admin.screenshot({ path: `${OUT}11-dashboard.png` });

  // =========================================================== access rules
  const api = `http://127.0.0.1:5001/demo-digital-signer/europe-west1/api`;
  assert.equal((await fetch(`${api}/admin/forms`)).status, 401);
  assert.equal((await fetch(`${api}/admin/forms`, { headers: { Authorization: `Bearer ${outsider.idToken}` } })).status, 403);
  const rules = await fetch(`http://127.0.0.1:8085/v1/projects/demo-digital-signer/databases/(default)/documents/forms/${formId}`);
  assert.equal(rules.status, 403, 'the database is closed to direct access');

  // Turning the link off stops new signatures.
  await admin.goto(`${SITE}/#/form/${formId}`);
  await admin.getByRole('button', { name: 'Share' }).click();
  await admin.getByLabel(/Link is active/).uncheck();
  await admin.getByRole('button', { name: 'Save' }).click();
  await admin.getByText('Saved.').waitFor();
  await filler.goto(link);
  await filler.getByText('לא ניתן עוד לחתום על מסמך זה.').waitFor();

  console.log(`\nEnd-to-end flow passed. Screenshots and signed.pdf are in ${OUT}`);
} catch (err) {
  failed = true;
  console.error(err);
  // Keep a picture of where each page was when the run failed.
  const pages = browser.contexts().flatMap((c) => c.pages());
  await Promise.all(pages.map((p, i) => p.screenshot({ path: `${OUT}failure-${i}.png` }).catch(() => {})));
} finally {
  await browser.close();
  vite.kill();
  smtp.close();
}
process.exit(failed ? 1 : 0);
