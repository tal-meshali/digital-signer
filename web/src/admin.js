import { api as rawApi } from './api.js';
import * as auth from './auth.js';
import { isConfigured, signUrl } from './config.js';
import { confirmDialog, openDialog } from './dialog.js';
import { downloadBytes, formatDate, h, setChildren, toast } from './dom.js';
import { openEditor } from './editor.js';
import { getStrings, pickLanguage } from './i18n.js';

const app = document.getElementById('app');
const lang = pickLanguage();
const t = getStrings(lang).admin;
document.documentElement.lang = lang;
document.documentElement.dir = getStrings(lang).dir;

const languageButton = () =>
  h(
    'button.btn.small',
    {
      type: 'button',
      lang: lang === 'he' ? 'en' : 'he',
      onclick: () => {
        localStorage.setItem('lang', lang === 'he' ? 'en' : 'he');
        location.reload();
      },
    },
    t.language,
  );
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
    h('div.topbar-right', right, h('span.user', { dir: 'ltr' }, me?.email || ''), languageButton(), h('button.btn.small', { type: 'button', onclick: () => auth.logOut() }, t.signOut)),
  );
}

// ------------------------------------------------------------------ sign in

function showLogin() {
  const error = h('p.form-error', { role: 'alert' });
  const email = h('input.input', { type: 'email', id: 'email', name: 'email', autocomplete: 'username', spellcheck: false, required: true });
  const password = h('input.input', { type: 'password', id: 'current-password', name: 'password', autocomplete: 'current-password', required: true });
  const showPassword = h('input', { type: 'checkbox', id: 'show-password', onchange: (e) => (password.type = e.target.checked ? 'text' : 'password') });
  const submit = h('button.btn.primary.large', t.signIn);
  const fail = (err) => {
    error.textContent = auth.authErrorMessage(err, t.authErrors);
    submit.disabled = false;
  };
  show(
    h(
      'main.card.login',
      h('h1', 'Digital Signer'),
      h('p.muted', t.loginIntro),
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
        h('label.label', { htmlFor: 'email' }, t.email),
        email,
        h('label.label', { htmlFor: 'current-password' }, t.password),
        password,
        h('label.check', showPassword, ` ${t.showPassword}`),
        error,
        submit,
      ),
      h('button.btn.large', { type: 'button', onclick: () => auth.signInWithGoogle().catch(fail) }, t.google),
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
            toast(t.resetSent);
          },
        },
        t.forgot,
      ),
      languageButton(),
    ),
  );
}

function showBlocked(err) {
  const unverified = err.data?.code === 'email_not_verified';
  show(
    h(
      'main.card.login',
      h('h1', unverified ? t.verifyTitle : t.noAccess),
      h('p', err.message),
      unverified
        ? [
            h('p.muted', t.verifyIntro(auth.currentUser()?.email)),
            h(
              'button.btn.primary.large',
              {
                type: 'button',
                onclick: async (e) => {
                  e.target.disabled = true;
                  try {
                    await auth.sendVerification();
                    toast(t.verifySent);
                  } catch {
                    toast(t.verifyFailed, 'error');
                    e.target.disabled = false;
                  }
                },
              },
              t.verifySend,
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
              t.verifyContinue,
            ),
          ]
        : null,
      h('button.btn.link', { type: 'button', onclick: () => auth.logOut() }, t.otherAccount),
    ),
  );
}

// ---------------------------------------------------------------- dashboard

async function fileToPdf(file) {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const isImage = /^image\/(png|jpeg)$/.test(file.type);
  if (isPdf) return new Uint8Array(await file.arrayBuffer());
  if (!isImage) throw new Error(t.badFile);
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
  if (file.size > 20 * 1024 * 1024) return toast(getStrings(lang).errors.too_large, 'error');
  toast(t.uploading);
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
    h('strong', t.uploadTitle),
    h('span', t.uploadHint),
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
      h('span.doc-meta', t.fieldCount(f.fieldCount)),
      h('span.doc-meta', t.signedCount(f.submissionCount)),
      h('span.doc-meta', f.lastSubmissionAt ? t.last(formatDate(f.lastSubmissionAt, lang)) : t.created(formatDate(f.createdAt, lang))),
      h(`span.badge${f.active ? '.ok' : ''}`, f.active ? t.linkOn : t.linkOff),
    );

  show(
    header(),
    h(
      'main.container',
      me.mailConfigured
        ? null
        : h('p.banner', t.mailBanner),
      input,
      drop,
      h('h2', t.documents),
      forms.length ? h('div.doc-list', forms.map(row)) : h('p.muted', t.noDocuments),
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
          toast(email.status === 'sent' ? t.emailSent : t.sendFailed(email.error), email.status === 'sent' ? 'info' : 'error');
          refresh();
        } catch (err) {
          toast(err.message, 'error');
          e.target.disabled = false;
        }
      },
    },
    t.sendAgain,
  );
  const status = s.email?.status;
  if (status === 'sent') return [h('span.badge.ok', t.emailed), h('span.doc-meta', { dir: 'ltr' }, (s.email.to || []).join(', ')), resend];
  if (status === 'failed') return [h('span.badge.bad', { title: s.email.error }, t.emailFailed), resend];
  return [h('span.badge', t.notEmailed), me.mailConfigured ? resend : null];
}

function submissionsView(form, refresh) {
  if (!form.submissions.length) {
    return h('main.container', h('p.muted', t.noSubmissions));
  }
  return h(
    'main.container',
    h(
      'div.doc-list',
      form.submissions.map((s) =>
        h(
          'div.doc-row.submission',
          h('span.doc-name', formatDate(s.createdAt, lang)),
          h(
            'span.doc-meta.summary',
            { dir: 'auto' },
            [s.fillerEmail, ...s.summary.filter((r) => r.type === 'text').map((r) => r.value)].filter(Boolean).slice(0, 3).join(' · ') || t.noText,
          ),
          h('span.row-actions', emailStatus(form, s, refresh)),
          h(
            'button.btn.small.primary',
            {
              type: 'button',
              onclick: async () => {
                try {
                  const bytes = await api('GET', `/admin/forms/${form.id}/submissions/${s.id}/pdf`);
                  downloadBytes(bytes, `${form.name} - ${t.signedSuffix}.pdf`);
                } catch (err) {
                  toast(err.message, 'error');
                }
              },
            },
            t.downloadPdf,
          ),
        ),
      ),
    ),
  );
}

async function shareDialog(form, onChange) {
  const url = signUrl(form.id);
  const link = h('input.input', { type: 'text', readOnly: true, value: url, dir: 'ltr', 'aria-label': t.signingLink, onfocus: (e) => e.target.select() });
  const copy = h(
    'button.btn.primary',
    {
      type: 'button',
      onclick: async () => {
        try {
          await navigator.clipboard.writeText(url);
          toast(t.linkCopied);
        } catch {
          link.select();
          toast(t.pressCopy);
        }
      },
    },
    t.copyLink,
  );
  const to = h('input.input', { type: 'email', id: 'share-email', dir: 'ltr', placeholder: 'name@example.com', spellcheck: false, autocomplete: 'off' });
  const mailLang = h(
    'select.input',
    { 'aria-label': t.emailLanguage },
    h('option', { value: 'he', selected: lang === 'he' }, 'עברית'),
    h('option', { value: 'en', selected: lang !== 'he' }, 'English'),
  );
  const send = h(
    'button.btn',
    {
      type: 'button',
      disabled: !me.mailConfigured,
      onclick: async () => {
        if (!to.value.trim() || !to.reportValidity()) return to.focus();
        send.disabled = true;
        try {
          await api('POST', `/admin/forms/${form.id}/send-link`, { json: { email: to.value.trim(), url, lang: mailLang.value } });
          toast(t.linkSent(to.value.trim()));
          to.value = '';
        } catch (err) {
          toast(err.message, 'error');
        }
        send.disabled = false;
      },
    },
    t.send,
  );
  const notify = h('input.input', { type: 'text', inputMode: 'email', id: 'notify-email', dir: 'ltr', placeholder: 'name@example.com, other@example.com', spellcheck: false, autocomplete: 'off' });
  notify.value = form.notifyEmail || '';
  const active = h('input', { type: 'checkbox', checked: form.active });

  const ok = await openDialog({
    title: t.shareTitle,
    className: 'dialog-wide',
    content: [
      form.fields.length ? null : h('p.banner', t.shareNoFields),
      h('div.inline', link, copy),
      h('a.btn.link', { href: url, target: '_blank', rel: 'noopener' }, t.openSigning),
      h('label.label', { htmlFor: 'share-email' }, t.emailLink),
      h('div.inline', to, mailLang, send),
      me.mailConfigured ? null : h('p.hint', t.mailHint),
      h('hr'),
      h('label.label', { htmlFor: 'notify-email' }, t.notifyLabel),
      notify,
      h('p.hint', t.notifyHint(me.notifyTo, me.mailFrom)),
      h('label.check', active, ` ${t.linkActive}`),
    ],
    primary: t.save,
    cancel: t.close,
  });
  if (!ok) return;
  if (notify.value.trim() === (form.notifyEmail || '') && active.checked === form.active) return;
  try {
    await api('PATCH', `/admin/forms/${form.id}`, { json: { notifyEmail: notify.value.trim(), active: active.checked } });
    toast(t.saved);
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
    return show(header(), h('main.container', h('p.form-error', err.message), h('a.btn', { href: '#/' }, t.backToDocuments)));
  }
  if (nav !== navigation) return;
  const refresh = () => showForm(id, tab);
  const saveState = h('span.save-state', { role: 'status' });
  const name = h('input.input.name-input', {
    type: 'text',
    value: form.name,
    maxLength: 120,
    dir: 'auto',
    'aria-label': t.documentName,
    onchange: async () => {
      const value = name.value.trim();
      if (!value) return (name.value = form.name);
      try {
        await api('PATCH', `/admin/forms/${id}`, { json: { name: value } });
        form.name = value;
        toast(t.renamed);
      } catch (err) {
        toast(err.message, 'error');
      }
    },
  });
  const bar = h(
    'div.subbar',
    h('a.btn.small', { href: '#/' }, t.back),
    name,
    h(
      'nav.tabs',
      h(`a${tab === 'submissions' ? '' : '.is-active'}`, { href: `#/form/${id}` }, t.fieldsTab),
      h(`a${tab === 'submissions' ? '.is-active' : ''}`, { href: `#/form/${id}/submissions` }, t.signedTab(form.submissions.length)),
    ),
    saveState,
    h(
      'button.btn.small.danger-outline',
      {
        type: 'button',
        onclick: async () => {
          const yes = await confirmDialog({
            title: t.deleteTitle,
            message: t.deleteMessage(form.name, form.submissions.length),
            primary: t.delete,
            cancel: t.cancel,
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
      t.delete,
    ),
    h('button.btn.primary', { type: 'button', onclick: () => shareDialog(form, refresh) }, t.share),
  );

  if (tab === 'submissions') return show(header(), bar, submissionsView(form, refresh));

  const workspace = h('main.editor');
  show(header(), bar, workspace);
  const editor = await openEditor(workspace, {
    pdf,
    fields: form.fields,
    t,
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
    return show(h('main.card.login', h('h1', t.wrong), h('p', err.message), h('button.btn.primary', { type: 'button', onclick: start }, t.tryAgain)));
  }
  route();
}

window.addEventListener('hashchange', route);

if (!isConfigured) {
  show(
    h(
      'main.card.login',
      h('h1', t.setupTitle),
      h('p', t.setupText),
    ),
  );
} else {
  auth.onUser((user) => (user ? start() : ((me = null), showLogin())));
}
