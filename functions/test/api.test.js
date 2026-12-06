import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { makePdf, signatureDataUrl, startApi } from './helpers.js';

const pdfHeaders = { 'Content-Type': 'application/pdf' };
const fields = [
  { id: 'name', type: 'text', page: 0, x: 0.1, y: 0.2, w: 0.4, h: 0.04, label: 'Full name', required: true },
  { id: 'sig', type: 'signature', page: 0, x: 0.1, y: 0.7, w: 0.3, h: 0.08, label: 'Signature', required: true },
];

async function createForm(api) {
  const created = await api.call('POST', '/admin/forms?name=Lease.pdf', { token: 'good', body: await makePdf(), headers: pdfHeaders });
  assert.equal(created.status, 201);
  const saved = await api.call('PATCH', `/admin/forms/${created.data.id}`, { token: 'good', json: { fields } });
  assert.equal(saved.status, 200);
  return created.data.id;
}

test('admin routes need an allowed, verified account', async (t) => {
  const api = await startApi();
  t.after(api.close);
  assert.equal((await api.call('GET', '/admin/forms')).status, 401);
  assert.equal((await api.call('GET', '/admin/forms', { token: 'garbage' })).status, 401);
  const stranger = await api.call('GET', '/admin/forms', { token: 'stranger' });
  assert.equal(stranger.status, 403);
  assert.equal(stranger.data.code, 'not_admin');
  const unverified = await api.call('GET', '/admin/forms', { token: 'unverified' });
  assert.equal(unverified.data.code, 'email_not_verified');
  assert.equal((await api.call('GET', '/admin/forms', { token: 'good' })).status, 200);
});

test('upload rejects files that are not PDFs', async (t) => {
  const api = await startApi();
  t.after(api.close);
  const res = await api.call('POST', '/admin/forms?name=x', { token: 'good', body: Buffer.from('not a pdf'), headers: pdfHeaders });
  assert.equal(res.status, 400);
  assert.match(res.data.error, /not a PDF/);
});

test('full flow: upload, mark fields, fill, email, download', async (t) => {
  const api = await startApi();
  t.after(api.close);
  const id = await createForm(api);

  const pub = await api.call('GET', `/public/forms/${id}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.data.name, 'Lease');
  assert.equal(pub.data.fields.length, 2);
  assert.equal(pub.data.notifyEmail, undefined, 'private settings are not exposed');
  const original = await api.call('GET', `/public/forms/${id}/pdf`);
  assert.equal(original.data.subarray(0, 5).toString(), '%PDF-');

  const missing = await api.call('POST', `/public/forms/${id}/submissions`, { json: { values: { name: 'Dana' } } });
  assert.equal(missing.status, 400);
  assert.equal(missing.data.fieldId, 'sig');

  const done = await api.call('POST', `/public/forms/${id}/submissions`, {
    json: { values: { name: 'דנה לוי', sig: signatureDataUrl() }, fillerEmail: 'dana@example.com', sendCopy: true, lang: 'he' },
  });
  assert.equal(done.status, 201);
  assert.equal(done.data.copySent, true);
  const signed = Buffer.from(done.data.pdfBase64, 'base64');
  assert.equal((await PDFDocument.load(signed)).getPageCount(), 1);

  assert.equal(api.sent.length, 2);
  assert.deepEqual(api.sent[0].to, ['admin@visa-kal.co.il']);
  assert.equal(api.sent[0].subject, 'Signed: Lease');
  assert.match(api.sent[0].text, /Full name: דנה לוי/);
  assert.ok(api.sent[0].attachments[0].content.equals(signed));
  assert.equal(api.sent[1].to, 'dana@example.com');
  assert.match(api.sent[1].subject, /העותק החתום/);

  const detail = await api.call('GET', `/admin/forms/${id}`, { token: 'good' });
  assert.equal(detail.data.submissionCount, 1);
  assert.equal(detail.data.submissions[0].email.status, 'sent');
  assert.equal(JSON.stringify(detail.data.submissions[0]).includes('base64'), false, 'signature image is not kept in the record');
  const stored = await api.call('GET', `/admin/forms/${id}/submissions/${done.data.id}/pdf`, { token: 'good' });
  assert.ok(stored.data.equals(signed));
  assert.equal((await api.call('GET', `/admin/forms/${id}/submissions/${done.data.id}/pdf`)).status, 401);
});

test('a document can add recipients next to the main mailbox', async (t) => {
  const api = await startApi();
  t.after(api.close);
  const id = await createForm(api);
  const saved = await api.call('PATCH', `/admin/forms/${id}`, { token: 'good', json: { notifyEmail: 'office@example.com; Boss@Example.com' } });
  assert.equal(saved.data.notifyEmail, 'office@example.com, Boss@Example.com');
  await api.call('POST', `/public/forms/${id}/submissions`, { json: { values: { name: 'A', sig: signatureDataUrl() } } });
  assert.deepEqual(api.sent[0].to, ['admin@visa-kal.co.il', 'office@example.com', 'boss@example.com']);
  const bad = await api.call('PATCH', `/admin/forms/${id}`, { token: 'good', json: { notifyEmail: 'not-an-address' } });
  assert.equal(bad.data.code, 'bad_email');
});

test('a mail failure keeps the submission and can be retried', async (t) => {
  const api = await startApi({ failMail: true });
  t.after(api.close);
  const id = await createForm(api);
  const done = await api.call('POST', `/public/forms/${id}/submissions`, { json: { values: { name: 'A', sig: signatureDataUrl() } } });
  assert.equal(done.status, 201);
  let detail = await api.call('GET', `/admin/forms/${id}`, { token: 'good' });
  assert.equal(detail.data.submissions[0].email.status, 'failed');
  assert.match(detail.data.submissions[0].email.error, /SMTP down/);

  api.mailer.send = async (m) => api.sent.push(m);
  const again = await api.call('POST', `/admin/forms/${id}/submissions/${done.data.id}/resend`, { token: 'good' });
  assert.equal(again.data.email.status, 'sent');
  assert.equal(api.sent.length, 1);
});

test('without SMTP settings submissions still work', async (t) => {
  const api = await startApi({ mailConfigured: false });
  t.after(api.close);
  const id = await createForm(api);
  const done = await api.call('POST', `/public/forms/${id}/submissions`, { json: { values: { name: 'A', sig: signatureDataUrl() } } });
  assert.equal(done.status, 201);
  const detail = await api.call('GET', `/admin/forms/${id}`, { token: 'good' });
  assert.equal(detail.data.submissions[0].email.status, 'not_configured');
  const link = await api.call('POST', `/admin/forms/${id}/send-link`, { token: 'good', json: { email: 'a@b.co', url: `https://x.test/sign.html?f=${id}` } });
  assert.equal(link.status, 503);
});

test('disabled and deleted links stop working', async (t) => {
  const api = await startApi();
  t.after(api.close);
  const id = await createForm(api);
  await api.call('PATCH', `/admin/forms/${id}`, { token: 'good', json: { active: false } });
  assert.equal((await api.call('GET', `/public/forms/${id}`)).status, 410);
  assert.equal((await api.call('POST', `/public/forms/${id}/submissions`, { json: { values: {} } })).status, 410);
  assert.equal((await api.call('DELETE', `/admin/forms/${id}`, { token: 'good' })).status, 204);
  assert.equal((await api.call('GET', `/public/forms/${id}`)).status, 404);
  assert.equal((await api.call('GET', '/public/forms/short')).status, 404);
});

test('signing link email goes to the address given', async (t) => {
  const api = await startApi();
  t.after(api.close);
  const id = await createForm(api);
  const url = `https://example.github.io/digital-signer/sign.html?f=${id}`;
  const ok = await api.call('POST', `/admin/forms/${id}/send-link`, { token: 'good', json: { email: 'dana@example.com', url } });
  assert.equal(ok.status, 200);
  assert.equal(api.sent[0].to, 'dana@example.com');
  assert.ok(api.sent[0].text.includes(url));
  const bad = await api.call('POST', `/admin/forms/${id}/send-link`, { token: 'good', json: { email: 'dana@example.com', url: 'https://evil.test/' } });
  assert.equal(bad.status, 400);
});

test('owner notification can be sent in Hebrew, and errors carry codes', async (t) => {
  const api = await startApi({ ownerLang: 'he' });
  t.after(api.close);
  const id = await createForm(api);
  await api.call('POST', `/public/forms/${id}/submissions`, { json: { values: { name: 'דנה', sig: signatureDataUrl() } } });
  assert.equal(api.sent[0].subject, 'נחתם: Lease');
  assert.match(api.sent[0].html, /dir="rtl"/);
  assert.match(api.sent[0].text, /Full name: דנה/);
  const bad = await api.call('POST', '/admin/forms?name=x', { token: 'good', body: Buffer.from('nope'), headers: pdfHeaders });
  assert.equal(bad.data.code, 'not_pdf');
});
