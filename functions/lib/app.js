import { randomBytes } from 'node:crypto';
import express from 'express';
import { validateFieldDefinitions, validateSubmission } from './fieldTypes.js';
import { fillPdf, inspectPdf } from './pdf.js';
import { fillerMessage, isEmail, linkMessage, ownerMessage, safeFileName } from './mail.js';

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const newId = (bytes) => randomBytes(bytes).toString('base64url');
/** Split a list of addresses typed with commas, semicolons or spaces. */
const parseEmails = (value) => String(value || '').split(/[\s,;]+/).filter(Boolean);

class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** Small fixed-window limiter, per function instance. */
function rateLimiter({ limit, windowMs }) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    const entry = hits.get(key);
    if (!entry || entry.reset < now) {
      hits.set(key, { count: 1, reset: now + windowMs });
      return true;
    }
    return ++entry.count <= limit;
  };
}

function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.ip || '';
}

/**
 * Build the HTTP API.
 *   store       see store.js
 *   mailer      see mail.js
 *   verifyToken async (idToken) -> { email, email_verified }
 *   config      { adminEmails: string[], notifyTo: string, ownerLang: 'he' | 'en' }
 */
export function createApp({ store, mailer, verifyToken, config }) {
  const app = express();
  app.disable('x-powered-by');
  const adminEmails = new Set(config.adminEmails.map((e) => e.trim().toLowerCase()).filter(Boolean));
  const allowSubmission = rateLimiter({ limit: 20, windowMs: 10 * 60 * 1000 });
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    next();
  });

  // ---------------------------------------------------------------- helpers

  const publicForm = (form) => ({
    id: form.id,
    name: form.name,
    pageCount: form.pageCount,
    fields: form.fields,
  });

  async function loadActiveForm(id) {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(id)) throw new HttpError(404, 'This link is not valid.');
    const form = await store.getForm(id);
    if (!form) throw new HttpError(404, 'This link is not valid.');
    if (!form.active) throw new HttpError(410, 'This document is no longer accepting signatures.');
    return form;
  }

  async function loadForm(id) {
    const form = /^[A-Za-z0-9_-]{20,64}$/.test(id) ? await store.getForm(id) : null;
    if (!form) throw new HttpError(404, 'Document not found.', { code: 'not_found' });
    return form;
  }

  /** Send the owner notification and the filler's copy; record the outcome. */
  async function deliver(form, submission, pdf) {
    if (!mailer.configured) return { status: 'not_configured', at: Date.now() };
    const result = { status: 'sent', at: Date.now(), to: [] };
    // The main mailbox always gets a copy; a document can add more recipients.
    const owners = [...new Set([config.notifyTo || mailer.from, ...parseEmails(form.notifyEmail)].map((e) => e.toLowerCase()))];
    try {
      await mailer.send({ to: owners, ...ownerMessage({ form, submission, pdf, lang: config.ownerLang }) });
      result.to.push(...owners);
    } catch (err) {
      console.warn('Owner notification failed', { form: form.id, to: owners, error: String(err?.message || err) });
      return { status: 'failed', at: Date.now(), error: String(err?.message || err).slice(0, 300) };
    }
    if (submission.sendCopy && submission.fillerEmail) {
      try {
        await mailer.send({ to: submission.fillerEmail, ...fillerMessage({ form, pdf, lang: submission.lang }) });
        result.to.push(submission.fillerEmail);
      } catch (err) {
        console.warn('Filler copy failed', { form: form.id, error: String(err?.message || err) });
        result.copyError = String(err?.message || err).slice(0, 300);
      }
    }
    return result;
  }

  // ----------------------------------------------------------------- public

  app.get('/public/forms/:id', wrap(async (req, res) => {
    res.json(publicForm(await loadActiveForm(req.params.id)));
  }));

  app.get('/public/forms/:id/pdf', wrap(async (req, res) => {
    // Admins preview disabled forms too, so this does not check `active`:
    // the id is an unguessable 192-bit token either way.
    const form = await loadForm(req.params.id);
    res.type('application/pdf').send(await store.getFormPdf(form.id));
  }));

  app.post('/public/forms/:id/submissions', wrap(async (req, res) => {
    const ip = clientIp(req);
    if (!allowSubmission(ip)) throw new HttpError(429, 'Too many submissions. Please try again in a few minutes.', { code: 'rate_limited' });
    const form = await loadActiveForm(req.params.id);
    if (!form.fields.length) throw new HttpError(409, 'This document has no fields to fill yet.');
    const body = req.body && typeof req.body === 'object' ? req.body : {};

    let checked;
    try {
      checked = validateSubmission(form.fields, body.values);
    } catch (err) {
      throw new HttpError(400, err.message, { fieldId: err.fieldId });
    }
    const fillerEmail = typeof body.fillerEmail === 'string' ? body.fillerEmail.trim() : '';
    if (fillerEmail && !isEmail(fillerEmail)) throw new HttpError(400, 'The email address is not valid.', { code: 'bad_email' });

    const pdf = await fillPdf(await store.getFormPdf(form.id), form.fields, checked.values, { title: form.name });
    const sid = newId(12);
    const submission = {
      createdAt: Date.now(),
      fillerEmail: fillerEmail || null,
      sendCopy: Boolean(fillerEmail && body.sendCopy),
      lang: body.lang === 'he' ? 'he' : 'en',
      summary: checked.summary,
      audit: { ip, userAgent: String(req.headers['user-agent'] || '').slice(0, 300) },
      email: { status: 'pending', at: Date.now() },
    };
    // Save first, so a mail failure can never lose a signed document.
    await store.addSubmission(form.id, sid, submission, pdf);
    const email = await deliver(form, submission, pdf);
    await store.updateSubmission(form.id, sid, { email });

    res.status(201).json({
      id: sid,
      fileName: safeFileName(form.name),
      pdfBase64: pdf.toString('base64'),
      copySent: Boolean(fillerEmail && email.to?.includes(fillerEmail)),
    });
  }));

  // ------------------------------------------------------------------ admin

  const admin = express.Router();

  admin.use(wrap(async (req, res, next) => {
    const header = String(req.headers.authorization || '');
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) throw new HttpError(401, 'Sign in to continue.');
    let claims;
    try {
      claims = await verifyToken(token);
    } catch {
      throw new HttpError(401, 'Your session has expired. Sign in again.', { code: 'session_expired' });
    }
    const email = String(claims.email || '').toLowerCase();
    if (!email || !adminEmails.has(email)) {
      throw new HttpError(403, `${email || 'This account'} is not allowed to manage documents.`, { code: 'not_admin' });
    }
    if (!claims.email_verified) {
      throw new HttpError(403, 'Verify your email address first.', { code: 'email_not_verified' });
    }
    req.adminEmail = email;
    next();
  }));

  admin.get('/me', (req, res) => {
    res.json({ email: req.adminEmail, mailConfigured: mailer.configured, mailFrom: mailer.from, notifyTo: config.notifyTo || mailer.from });
  });

  admin.get('/forms', wrap(async (req, res) => {
    const forms = await store.listForms();
    res.json(forms.map((f) => ({
      id: f.id,
      name: f.name,
      createdAt: f.createdAt,
      pageCount: f.pageCount,
      fieldCount: f.fields.length,
      active: f.active,
      submissionCount: f.submissionCount || 0,
      lastSubmissionAt: f.lastSubmissionAt || null,
    })));
  }));

  admin.post('/forms', wrap(async (req, res) => {
    const bytes = req.rawBody;
    if (!Buffer.isBuffer(bytes) || !bytes.length) throw new HttpError(400, 'No file was uploaded.');
    if (bytes.length > MAX_UPLOAD_BYTES) throw new HttpError(413, 'The file is larger than 20 MB.', { code: 'too_large' });
    let info;
    try {
      info = await inspectPdf(bytes);
    } catch (err) {
      throw new HttpError(400, err.message, { code: err.code });
    }
    const name = String(req.query.name || 'Untitled document').replace(/\.pdf$/i, '').trim().slice(0, 120) || 'Untitled document';
    const id = newId(24);
    const form = await store.createForm(id, {
      name,
      createdAt: Date.now(),
      createdBy: req.adminEmail,
      pageCount: info.pageCount,
      fields: [],
      notifyEmail: '',
      active: true,
      submissionCount: 0,
      lastSubmissionAt: null,
    }, bytes);
    res.status(201).json(form);
  }));

  admin.get('/forms/:id', wrap(async (req, res) => {
    const form = await loadForm(req.params.id);
    const submissions = await store.listSubmissions(form.id);
    res.json({ ...form, submissions });
  }));

  admin.patch('/forms/:id', wrap(async (req, res) => {
    const form = await loadForm(req.params.id);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const patch = { updatedAt: Date.now() };
    if (body.name !== undefined) {
      const name = String(body.name).trim().slice(0, 120);
      if (!name) throw new HttpError(400, 'The document needs a name.');
      patch.name = name;
    }
    if (body.fields !== undefined) {
      try {
        patch.fields = validateFieldDefinitions(body.fields, form.pageCount);
      } catch (err) {
        throw new HttpError(400, err.message);
      }
    }
    if (body.notifyEmail !== undefined) {
      const emails = parseEmails(body.notifyEmail);
      if (emails.length > 5 || !emails.every(isEmail)) throw new HttpError(400, 'The notification email is not valid.', { code: 'bad_email' });
      patch.notifyEmail = emails.join(', ');
    }
    if (body.active !== undefined) patch.active = Boolean(body.active);
    await store.updateForm(form.id, patch);
    res.json({ ...form, ...patch });
  }));

  admin.delete('/forms/:id', wrap(async (req, res) => {
    const form = await loadForm(req.params.id);
    await store.deleteForm(form.id);
    res.status(204).end();
  }));

  admin.post('/forms/:id/send-link', wrap(async (req, res) => {
    const form = await loadForm(req.params.id);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const to = String(body.email || '').trim();
    if (!isEmail(to)) throw new HttpError(400, 'The email address is not valid.', { code: 'bad_email' });
    let url;
    try {
      url = new URL(String(body.url));
    } catch {
      throw new HttpError(400, 'Invalid link.');
    }
    if (!/^https?:$/.test(url.protocol) || !url.href.includes(form.id)) throw new HttpError(400, 'Invalid link.');
    if (!mailer.configured) throw new HttpError(503, 'Email is not set up yet. Copy the link and send it yourself.', { code: 'mail_not_configured' });
    try {
      await mailer.send({ to, ...linkMessage({ form, url: url.href, lang: body.lang === 'he' ? 'he' : 'en', note: body.note }) });
    } catch (err) {
      throw new HttpError(502, `The email could not be sent: ${String(err?.message || err).slice(0, 200)}`, { code: 'mail_failed' });
    }
    res.json({ ok: true });
  }));

  admin.get('/forms/:id/submissions/:sid/pdf', wrap(async (req, res) => {
    const form = await loadForm(req.params.id);
    const submission = await store.getSubmission(form.id, req.params.sid);
    if (!submission) throw new HttpError(404, 'Submission not found.');
    res.type('application/pdf').send(await store.getSubmissionPdf(form.id, submission.id));
  }));

  admin.post('/forms/:id/submissions/:sid/resend', wrap(async (req, res) => {
    const form = await loadForm(req.params.id);
    const submission = await store.getSubmission(form.id, req.params.sid);
    if (!submission) throw new HttpError(404, 'Submission not found.');
    if (!mailer.configured) throw new HttpError(503, 'Email is not set up yet.', { code: 'mail_not_configured' });
    const pdf = await store.getSubmissionPdf(form.id, submission.id);
    const email = await deliver(form, submission, pdf);
    await store.updateSubmission(form.id, submission.id, { email });
    res.json({ email });
  }));

  app.use('/admin', admin);

  app.use((req, res) => res.status(404).json({ error: 'Not found.' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 && !err.status ? 'Something went wrong. Please try again.' : err.message, ...err.extra });
  });

  return app;
}
