import { api as rawApi } from './api.js';
import * as auth from './auth.js';
import { isConfigured, signUrl } from './config.js';
import { confirmDialog, openDialog } from './dialog.js';
import { downloadBytes, formatDate, h, setChildren, toast } from './dom.js';
import { openEditor } from './editor.js';

const app = document.getElementById('app');
const api = (method, path, opts = {}) => rawApi(method, path, { ...opts, getToken: () => auth.getToken() });

let me = null; // { email, mailConfigured, mailFrom, notifyTo }
let cleanup = null; // tears down the current view
let navigation = 0; // guards against a slow page load overwriting a newer one

function show(...nodes) {
  cleanup?.();
  cleanup = null;
  setChildren(app, nodes);
  window.scrollTo(0, 0);
}

const spinner = () => h('div.status', h('div.spinner'));

function header(...right) {
  return h(
    'header.topbar',
    h('a.brand', { href: '#/' }, 'Digital Signer'),
    h('div.topbar-right', right, h('span.user', me?.email || ''), h('button.btn.small', { type: 'button', onclick: () => auth.logOut() }, 'Sign out')),
  );
}

// ------------------------------------------------------------------ sign in

function showLogin() {
  const error = h('p.form-error', { role: 'alert' });
  const email = h('input.input', { type: 'email', id: 'email', name: 'email', autocomplete: 'username', spellcheck: false, required: true });
  const password = h('input.input', { type: 'password', id: 'current-password', name: 'password', autocomplete: 'current-password', required: true });
  const showPassword = h('input', { type: 'checkbox', id: 'show-password', onchange: (e) => (password.type = e.target.checked ? 'text' : 'password') });
  const submit = h('button.btn.primary.large', 'Sign in');
  const fail = (err) => {
    error.textContent = auth.authErrorMessage(err);
    submit.disabled = false;
  };
  show(
    h(
      'main.card.login',
      h('h1', 'Digital Signer'),
      h('p.muted', 'Sign in to manage documents.'),
      h(
        'form',
        {
          onsubmit: (e) => {
            e.preventDefault();
            error.textContent = '';
            submit.disabled = true;
            auth.signInWithPassword(email.value.trim(), password.value).catch(fail);
          },
        },
        h('label.label', { htmlFor: 'email' }, 'Email'),
        email,
        h('label.label', { htmlFor: 'current-password' }, 'Password'),
        password,
        h('label.check', showPassword, ' Show password'),
        error,
        submit,
      ),
      h('button.btn.large', { type: 'button', onclick: () => auth.signInWithGoogle().catch(fail) }, 'Sign in with Google'),
      h(
        'button.btn.link',
        {
          type: 'button',
          onclick: async () => {
            if (!email.reportValidity()) return;
            try {
              await auth.sendReset(email.value.trim());
            } catch {
              /* do not reveal whether the account exists */
            }
            toast('If that account exists, a password reset email is on its way.');
          },
        },
        'Forgot password?',
      ),
    ),
  );
}

function showBlocked(err) {
  const unverified = err.data?.code === 'email_not_verified';
  show(
    h(
      'main.card.login',
      h('h1', unverified ? 'Verify your email' : 'No access'),
      h('p', err.message),
      unverified
        ? [
            h('p.muted', `We can send a verification link to ${auth.currentUser()?.email}. Open it, then come back here.`),
            h(
              'button.btn.primary.large',
              {
                type: 'button',
                onclick: async (e) => {
                  e.target.disabled = true;
                  try {
                    await auth.sendVerification();
                    toast('Verification email sent.');
                  } catch {
                    toast('Could not send the email. Try again in a minute.', 'error');
                    e.target.disabled = false;
                  }
                },
              },
              'Send verification email',
            ),
            h(
              'button.btn.large',
              {
                type: 'button',
                onclick: async () => {
                  await auth.refreshUser().catch(() => {});
                  start();
                },
              },
              'I have verified, continue',
            ),
          ]
        : null,
      h('button.btn.link', { type: 'button', onclick: () => auth.logOut() }, 'Sign in with another account'),
    ),
  );
}

// ---------------------------------------------------------------- dashboard

async function fileToPdf(file) {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const isImage = /^image\/(png|jpeg)$/.test(file.type);
  if (isPdf) return new Uint8Array(await file.arrayBuffer());
  if (!isImage) throw new Error('Upload a PDF, PNG or JPEG. Save Word documents as PDF first.');
  // Wrap a photo or scan into a one-page A4 PDF.
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const bytes = await file.arrayBuffer();
  const image = file.type === 'image/png' ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  const landscape = image.width > image.height;
  const [pw, ph] = landscape ? [841.89, 595.28] : [595.28, 841.89];
  const scale = Math.min(pw / image.width, ph / image.height);
  const page = doc.addPage([pw, ph]);
  const w = image.width * scale;
  const hgt = image.height * scale;
  page.drawImage(image, { x: (pw - w) / 2, y: (ph - hgt) / 2, width: w, height: hgt });
  return doc.save();
}

async function upload(file) {
  if (!file) return;
  if (file.size > 20 * 1024 * 1024) return toast('The file is larger than 20 MB.', 'error');
  toast('Uploading…');
  try {
    const bytes = await fileToPdf(file);
    const name = file.name.replace(/\.[^.]+$/, '');
    const form = await api('POST', `/admin/forms?name=${encodeURIComponent(name)}`, {
      body: bytes,
      headers: { 'Content-Type': 'application/pdf' },
    });
    location.hash = `#/form/${form.id}`;
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function showDashboard() {
  const nav = ++navigation;
  show(header(), spinner());
  let forms;
  try {
    forms = await api('GET', '/admin/forms');
  } catch (err) {
    if (nav !== navigation) return;
    return show(header(), h('main.container', h('p.form-error', err.message)));
  }
  if (nav !== navigation) return;
  const input = h('input', { type: 'file', accept: 'application/pdf,image/png,image/jpeg', hidden: true, onchange: (e) => upload(e.target.files[0]) });
  const drop = h(
    'button.dropzone',
    { type: 'button', onclick: () => input.click() },
    h('strong', 'Upload a document'),
    h('span', 'PDF, PNG or JPEG, up to 20 MB. Click, or drop a file here.'),
  );
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('is-over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('is-over');
    upload(e.dataTransfer.files[0]);
  });

  const row = (f) =>
    h(
      'a.doc-row',
      { href: `#/form/${f.id}` },
      h('span.doc-name', f.name),
      h('span.doc-meta', `${f.fieldCount} ${f.fieldCount === 1 ? 'field' : 'fields'}`),
      h('span.doc-meta', `${f.submissionCount} signed`),
      h('span.doc-meta', f.lastSubmissionAt ? `Last: ${formatDate(f.lastSubmissionAt)}` : `Created ${formatDate(f.createdAt)}`),
      h(`span.badge${f.active ? '.ok' : ''}`, f.active ? 'Link active' : 'Link off'),
    );

  show(
    header(),
    h(
      'main.container',
      me.mailConfigured
        ? null
        : h('p.banner', 'Email is not set up yet, so signed documents are stored here but not emailed. Add the SMTP settings to the backend to turn it on.'),
      input,
      drop,
      h('h2', 'Documents'),
      forms.length ? h('div.doc-list', forms.map(row)) : h('p.muted', 'No documents yet. Upload one to get started.'),
    ),
  );
}

// ------------------------------------------------------------ document view

function emailStatus(form, s, refresh) {
  const resend = h(
    'button.btn.small',
    {
      type: 'button',
      onclick: async (e) => {
        e.target.disabled = true;
        try {
          const { email } = await api('POST', `/admin/forms/${form.id}/submissions/${s.id}/resend`);
          toast(email.status === 'sent' ? 'Email sent.' : `Sending failed: ${email.error}`, email.status === 'sent' ? 'info' : 'error');
          refresh();
        } catch (err) {
          toast(err.message, 'error');
          e.target.disabled = false;
        }
      },
    },
    'Send again',
  );
  const status = s.email?.status;
  if (status === 'sent') return [h('span.badge.ok', 'Emailed'), h('span.doc-meta', (s.email.to || []).join(', ')), resend];
  if (status === 'failed') return [h('span.badge.bad', { title: s.email.error }, 'Email failed'), resend];
  return [h('span.badge', 'Not emailed'), me.mailConfigured ? resend : null];
}

function submissionsView(form, refresh) {
  if (!form.submissions.length) {
    return h('main.container', h('p.muted', 'Nobody has signed this document yet. Share the link to collect signatures.'));
  }
  return h(
    'main.container',
    h(
      'div.doc-list',
      form.submissions.map((s) =>
        h(
          'div.doc-row.submission',
          h('span.doc-name', formatDate(s.createdAt)),
          h(
            'span.doc-meta.summary',
            { dir: 'auto' },
            [s.fillerEmail, ...s.summary.filter((r) => r.type === 'text').map((r) => r.value)].filter(Boolean).slice(0, 3).join(' · ') || 'No text fields',
          ),
          h('span.row-actions', emailStatus(form, s, refresh)),
          h(
            'button.btn.small.primary',
            {
              type: 'button',
              onclick: async () => {
                try {
                  const bytes = await api('GET', `/admin/forms/${form.id}/submissions/${s.id}/pdf`);
                  downloadBytes(bytes, `${form.name} - signed.pdf`);
                } catch (err) {
                  toast(err.message, 'error');
                }
              },
            },
            'Download PDF',
          ),
        ),
      ),
    ),
  );
}

async function shareDialog(form, onChange) {
  const url = signUrl(form.id);
  const link = h('input.input', { type: 'text', readOnly: true, value: url, 'aria-label': 'Signing link', onfocus: (e) => e.target.select() });
  const copy = h(
    'button.btn.primary',
    {
      type: 'button',
      onclick: async () => {
        try {
          await navigator.clipboard.writeText(url);
          toast('Link copied.');
        } catch {
          link.select();
          toast('Press Ctrl+C to copy the link.');
        }
      },
    },
    'Copy link',
  );
  const to = h('input.input', { type: 'email', id: 'share-email', placeholder: 'name@example.com', spellcheck: false, autocomplete: 'off' });
  const lang = h('select.input', { 'aria-label': 'Email language' }, h('option', { value: 'en' }, 'English'), h('option', { value: 'he' }, 'עברית'));
  const send = h(
    'button.btn',
    {
      type: 'button',
      disabled: !me.mailConfigured,
      onclick: async () => {
        if (!to.value.trim() || !to.reportValidity()) return to.focus();
        send.disabled = true;
        try {
          await api('POST', `/admin/forms/${form.id}/send-link`, { json: { email: to.value.trim(), url, lang: lang.value } });
          toast(`Link sent to ${to.value.trim()}.`);
          to.value = '';
        } catch (err) {
          toast(err.message, 'error');
        }
        send.disabled = false;
      },
    },
    'Send',
  );
  const notify = h('input.input', { type: 'email', id: 'notify-email', placeholder: me.notifyTo, spellcheck: false, autocomplete: 'off' });
  notify.value = form.notifyEmail || '';
  const active = h('input', { type: 'checkbox', checked: form.active });

  const ok = await openDialog({
    title: 'Share for signing',
    className: 'dialog-wide',
    content: [
      form.fields.length ? null : h('p.banner', 'This document has no fields yet. Mark at least one field before sharing.'),
      h('div.inline', link, copy),
      h('a.btn.link', { href: url, target: '_blank', rel: 'noopener' }, 'Open the signing page'),
      h('label.label', { htmlFor: 'share-email' }, 'Email the link to someone'),
      h('div.inline', to, lang, send),
      me.mailConfigured ? null : h('p.hint', 'Email is not set up yet. Copy the link and send it yourself.'),
      h('hr'),
      h('label.label', { htmlFor: 'notify-email' }, 'Send signed copies to'),
      notify,
      h('p.hint', `Leave empty to use ${me.notifyTo}. Emails are sent from ${me.mailFrom}.`),
      h('label.check', active, ' Link is active (untick to stop accepting signatures)'),
    ],
    primary: 'Save',
    cancel: 'Close',
  });
  if (!ok) return;
  if (notify.value.trim() === (form.notifyEmail || '') && active.checked === form.active) return;
  try {
    await api('PATCH', `/admin/forms/${form.id}`, { json: { notifyEmail: notify.value.trim(), active: active.checked } });
    toast('Saved.');
    onChange();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function showForm(id, tab) {
  const nav = ++navigation;
  show(header(), spinner());
  let form;
  let pdf;
  try {
    [form, pdf] = await Promise.all([api('GET', `/admin/forms/${id}`), tab === 'submissions' ? null : rawApi('GET', `/public/forms/${id}/pdf`)]);
  } catch (err) {
    if (nav !== navigation) return;
    return show(header(), h('main.container', h('p.form-error', err.message), h('a.btn', { href: '#/' }, 'Back to documents')));
  }
  if (nav !== navigation) return;
  const refresh = () => showForm(id, tab);
  const saveState = h('span.save-state', { role: 'status' });
  const name = h('input.input.name-input', {
    type: 'text',
    value: form.name,
    maxLength: 120,
    'aria-label': 'Document name',
    onchange: async () => {
      const value = name.value.trim();
      if (!value) return (name.value = form.name);
      try {
        await api('PATCH', `/admin/forms/${id}`, { json: { name: value } });
        form.name = value;
        toast('Renamed.');
      } catch (err) {
        toast(err.message, 'error');
      }
    },
  });
  const bar = h(
    'div.subbar',
    h('a.btn.small', { href: '#/' }, '← Documents'),
    name,
    h(
      'nav.tabs',
      h(`a${tab === 'submissions' ? '' : '.is-active'}`, { href: `#/form/${id}` }, 'Fields'),
      h(`a${tab === 'submissions' ? '.is-active' : ''}`, { href: `#/form/${id}/submissions` }, `Signed (${form.submissions.length})`),
    ),
    saveState,
    h(
      'button.btn.small.danger-outline',
      {
        type: 'button',
        onclick: async () => {
          const yes = await confirmDialog({
            title: 'Delete this document?',
            message: `"${form.name}" and its ${form.submissions.length} signed copies will be deleted for good. The signing link will stop working.`,
            primary: 'Delete',
            danger: true,
          });
          if (!yes) return;
          try {
            await api('DELETE', `/admin/forms/${id}`);
            location.hash = '#/';
          } catch (err) {
            toast(err.message, 'error');
          }
        },
      },
      'Delete',
    ),
    h('button.btn.primary', { type: 'button', onclick: () => shareDialog(form, refresh) }, 'Share'),
  );

  if (tab === 'submissions') return show(header(), bar, submissionsView(form, refresh));

  const workspace = h('main.editor');
  show(header(), bar, workspace);
  const editor = await openEditor(workspace, {
    pdf,
    fields: form.fields,
    onStatus: (text) => (saveState.textContent = text),
    save: async (fields) => {
      const saved = await api('PATCH', `/admin/forms/${id}`, { json: { fields } });
      form.fields = saved.fields;
    },
  });
  if (nav !== navigation) return editor.destroy();
  cleanup = () => editor.destroy();
}

// ------------------------------------------------------------------ routing

function route() {
  if (!me) return;
  const m = /^#\/form\/([A-Za-z0-9_-]+)(\/submissions)?$/.exec(location.hash);
  if (m) showForm(m[1], m[2] ? 'submissions' : 'fields');
  else showDashboard();
}

async function start() {
  me = null;
  show(spinner());
  try {
    me = await api('GET', '/admin/me');
  } catch (err) {
    if (err.status === 403) return showBlocked(err);
    return show(h('main.card.login', h('h1', 'Something went wrong'), h('p', err.message), h('button.btn.primary', { type: 'button', onclick: start }, 'Try again')));
  }
  route();
}

window.addEventListener('hashchange', route);

if (!isConfigured) {
  show(
    h(
      'main.card.login',
      h('h1', 'Almost there'),
      h('p', 'This site is not connected to a Firebase project yet. Fill in web/src/config.js as described in the README, then publish again.'),
    ),
  );
} else {
  auth.onUser((user) => (user ? start() : ((me = null), showLogin())));
}
