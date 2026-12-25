import { api, ApiError } from './api.js';
import { isConfigured } from './config.js';
import { openDialog } from './dialog.js';
import { downloadBytes, h, setChildren, toast } from './dom.js';
import { fieldTypes } from './fieldTypes.js';
import { getStrings, pickLanguage } from './i18n.js';
import { renderPdf } from './pdfview.js';

const formId = new URLSearchParams(location.search).get('f') || '';
const $ = (id) => document.getElementById(id);

let lang = pickLanguage();
let t = getStrings(lang);
let form = null;
let fields = []; // sorted in reading order, with heightPt/aspect added
const values = {};
const boxes = new Map(); // field id -> element
let submitted = false;

function applyLanguage() {
  t = getStrings(lang);
  document.documentElement.lang = lang;
  document.documentElement.dir = t.dir;
  $('lang').textContent = t.language;
  if (form) {
    fields.forEach(paintField);
    updateProgress();
  }
}

$('lang').addEventListener('click', () => {
  lang = lang === 'he' ? 'en' : 'he';
  localStorage.setItem('lang', lang);
  applyLanguage();
});

function showStatus(message, { retry = false, spinner = false } = {}) {
  const el = $('status');
  setChildren(
    el,
    spinner ? h('div.spinner') : null,
    h('p', message),
    retry ? h('button.btn.primary', { type: 'button', onclick: load }, t.retry) : null,
  );
  el.hidden = false;
}

const labelOf = (field) => field.label || t.typeLabels[field.type] || field.type;
const isFilled = (field) => fieldTypes[field.type].isFilled(values[field.id]);
// Fields the filler has to fill before sending.
const isRequired = (field) => field.required && !fieldTypes[field.type].validWhenEmpty;
const requiredFields = () => fields.filter(isRequired);
const nextUnfilled = (after) => {
  const pending = requiredFields().filter((f) => !isFilled(f));
  if (!pending.length) return null;
  const idx = after ? fields.indexOf(after) : -1;
  return pending.find((f) => fields.indexOf(f) > idx) || pending[0];
};

function paintField(field) {
  const box = boxes.get(field.id);
  const type = fieldTypes[field.type];
  const filled = isFilled(field);
  box.replaceChildren();
  box.classList.toggle('is-filled', filled);
  box.classList.toggle('is-required', isRequired(field));
  if (filled) {
    type.renderValue(box, values[field.id]);
  } else if (field.type !== 'checkbox') {
    box.insertAdjacentHTML('beforeend', type.icon);
    box.append(h('span.placeholder', labelOf(field)));
  }
  const state = filled ? t.filled : `${t.empty}, ${isRequired(field) ? t.required : t.optional}`;
  box.setAttribute('aria-label', t.fieldAria(labelOf(field), state));
  if (field.type === 'checkbox') box.setAttribute('aria-pressed', String(filled));
}

function updateProgress() {
  const required = requiredFields();
  const done = required.filter(isFilled).length;
  const complete = done === required.length;
  $('progress-fill').style.width = `${required.length ? (done / required.length) * 100 : 100}%`;
  $('progress-text').textContent = complete ? t.allDone : t.progress(done, required.length);
  const anyFilled = fields.some(isFilled);
  $('next').textContent = complete ? t.finish : anyFilled ? t.next : t.start;
  $('next').classList.toggle('is-complete', complete);
}

function focusField(field) {
  const box = boxes.get(field.id);
  box.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  box.classList.remove('is-highlighted');
  void box.offsetWidth; // restart the highlight animation
  box.classList.add('is-highlighted');
  box.focus({ preventScroll: true });
}

async function editField(field) {
  if (submitted) return;
  const result = await fieldTypes[field.type].edit({ field, value: values[field.id], title: labelOf(field), t, values, fields });
  if (result === undefined) return;
  values[field.id] = result;
  paintField(field);
  updateProgress();
  // Guide the filler onward, except after ticking boxes or clearing a value.
  if (field.type !== 'checkbox' && isFilled(field)) {
    const next = nextUnfilled(field);
    if (next) focusField(next);
    else $('next').focus();
  }
}

async function finish() {
  const email = h('input.input', {
    type: 'email',
    id: 'copy-email',
    name: 'email',
    autocomplete: 'email',
    spellcheck: false,
    placeholder: t.emailPlaceholder,
    dir: 'ltr',
  });
  email.value = localStorage.getItem('copyEmail') || '';
  const ok = await openDialog({
    title: t.finishTitle,
    content: [h('p', t.finishIntro), h('label.label', { htmlFor: 'copy-email' }, t.emailLabel), email],
    primary: t.send,
    cancel: t.cancel,
  });
  if (!ok) return;
  const fillerEmail = email.value.trim();
  if (fillerEmail) localStorage.setItem('copyEmail', fillerEmail);

  const button = $('next');
  button.disabled = true;
  button.textContent = t.sending;
  try {
    const result = await api('POST', `/public/forms/${formId}/submissions`, {
      json: { values, fillerEmail, sendCopy: Boolean(fillerEmail), lang },
    });
    submitted = true;
    showSuccess(result);
  } catch (err) {
    button.disabled = false;
    updateProgress();
    const field = fields.find((f) => f.id === err.data?.fieldId);
    if (field) {
      toast(t.missing, 'error');
      focusField(field);
    } else {
      toast(err.message, 'error');
    }
  }
}

function showSuccess(result) {
  const bytes = Uint8Array.from(atob(result.pdfBase64), (c) => c.charCodeAt(0));
  $('doc').hidden = true;
  $('action-bar').hidden = true;
  document.querySelector('.progress').hidden = true;
  const el = $('status');
  el.classList.add('is-success');
  setChildren(
    el,
    h('div.success-mark', { 'aria-hidden': 'true' }),
    h('h2', t.successTitle),
    h('p', t.successText),
    result.copySent ? h('p', t.successCopy) : null,
    h('button.btn.primary.large', { type: 'button', onclick: () => downloadBytes(bytes, result.fileName) }, t.download),
  );
  el.hidden = false;
  window.scrollTo(0, 0);
}

$('next').addEventListener('click', () => {
  const next = nextUnfilled();
  if (!next) return finish();
  focusField(next);
  if (next.type !== 'checkbox') editField(next);
});

async function load() {
  if (!isConfigured) return showStatus('This site is not set up yet.');
  if (!formId) return showStatus(t.notFound);
  showStatus(t.loading, { spinner: true });
  let pdf;
  try {
    [form, pdf] = await Promise.all([api('GET', `/public/forms/${formId}`), api('GET', `/public/forms/${formId}/pdf`)]);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return showStatus(t.notFound);
    if (err instanceof ApiError && (err.status === 410 || err.status === 409)) return showStatus(t.closed);
    return showStatus(t.loadError, { retry: true });
  }
  document.title = form.name;
  $('doc-title').textContent = form.name;

  const view = await renderPdf($('doc'), pdf);
  fields = form.fields
    .filter((f) => fieldTypes[f.type] && view.pages[f.page])
    .map((f) => {
      const page = view.pages[f.page];
      const widthPt = f.w * page.widthPt;
      const heightPt = f.h * page.heightPt;
      return { ...f, heightPt, aspect: widthPt / heightPt };
    })
    .sort((a, b) => a.page - b.page || a.y + a.h / 2 - (b.y + b.h / 2) || a.x - b.x);

  for (const field of fields) {
    const page = view.pages[field.page];
    const box = h(`button.field.field-${field.type}`, {
      type: 'button',
      style: {
        left: `${field.x * 100}%`,
        top: `${field.y * 100}%`,
        width: `${field.w * 100}%`,
        height: `${field.h * 100}%`,
      },
      onclick: () => editField(field),
    });
    box.style.setProperty('--h-pt', String(field.heightPt));
    boxes.set(field.id, box);
    page.layer.append(box);
    paintField(field);
  }

  // --pt = CSS pixels per PDF point, so text on screen matches the PDF.
  const ro = new ResizeObserver(() => {
    for (const p of view.pages) p.el.style.setProperty('--pt', String(p.el.clientWidth / p.widthPt));
  });
  ro.observe($('doc'));

  $('status').hidden = true;
  $('action-bar').hidden = false;
  updateProgress();
}

window.addEventListener('beforeunload', (e) => {
  if (!submitted && fields.some(isFilled)) e.preventDefault();
});

applyLanguage();
load();
