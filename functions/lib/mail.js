import nodemailer from 'nodemailer';

/**
 * Build the mailer from environment settings.
 * Without SMTP_HOST the mailer reports `configured: false` and nothing is
 * sent; submissions are still stored and can be re-sent later.
 */
export function createMailer(env = process.env) {
  const from = env.MAIL_FROM || 'admin@visa-kal.co.il';
  const fromName = env.MAIL_FROM_NAME || 'Digital Signer';
  const host = env.SMTP_HOST;
  if (!host) {
    return { configured: false, from, async send() { throw new Error('Email is not configured'); } };
  }
  const port = Number(env.SMTP_PORT || 465);
  const secure = env.SMTP_SECURE ? env.SMTP_SECURE === 'true' : port === 465;
  const user = env.SMTP_USER || from;
  const pass = env.SMTP_PASS;
  const transport = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: pass ? { user, pass } : undefined,
    tls: env.SMTP_TLS_REJECT_UNAUTHORIZED === 'false' ? { rejectUnauthorized: false } : undefined,
    connectionTimeout: 15000,
    socketTimeout: 30000,
  });
  return {
    configured: true,
    from,
    async send(message) {
      return transport.sendMail({ from: { name: fromName, address: from }, ...message });
    },
  };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const isEmail = (s) => typeof s === 'string' && s.length <= 254 && /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(s);

export function safeFileName(name) {
  const base = String(name || 'document').replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').trim().slice(0, 80);
  return `${base || 'document'} - signed.pdf`;
}

const OWNER_TEXT = {
  en: {
    subject: (n) => `Signed: ${n}`,
    intro: (n) => `"${n}" was filled in and signed.`,
    when: 'When',
    filler: 'Filler email',
    ip: 'IP address',
    unknown: 'unknown',
    attached: 'The signed PDF is attached.',
  },
  he: {
    subject: (n) => `נחתם: ${n}`,
    intro: (n) => `המסמך "${n}" מולא ונחתם.`,
    when: 'מועד',
    filler: 'מייל הממלא',
    ip: 'כתובת IP',
    unknown: 'לא ידוע',
    attached: 'ה-PDF החתום מצורף.',
  },
};

/** Message for the document owner. */
export function ownerMessage({ form, submission, pdf, lang }) {
  const t = OWNER_TEXT[lang] || OWNER_TEXT.en;
  const dir = lang === 'he' ? 'rtl' : 'ltr';
  const when = new Intl.DateTimeFormat(lang === 'he' ? 'he-IL' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Jerusalem',
  }).format(new Date(submission.createdAt));
  const rows = [
    [t.when, when],
    submission.fillerEmail ? [t.filler, submission.fillerEmail] : null,
    [t.ip, submission.audit.ip || t.unknown],
    ...submission.summary.filter((r) => r.type !== 'signature').map((r) => [r.label, r.value]),
  ].filter(Boolean);
  const cell = 'padding:2px 0;padding-inline-end:12px;color:#667;vertical-align:top';
  return {
    subject: t.subject(form.name),
    text: [t.intro(form.name), '', ...rows.map(([k, v]) => `${k}: ${v}`), '', t.attached].join('\n'),
    html: `<div dir="${dir}" style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#1f2430">
<p>${esc(t.intro(form.name))}</p>
<table style="border-collapse:collapse;font-size:14px">
${rows.map(([k, v]) => `<tr><td style="${cell}">${esc(k)}</td><td dir="auto">${esc(v)}</td></tr>`).join('\n')}
</table>
<p>${esc(t.attached)}</p></div>`,
    replyTo: submission.fillerEmail || undefined,
    attachments: [{ filename: safeFileName(form.name), content: pdf, contentType: 'application/pdf' }],
  };
}

const COPY_TEXT = {
  en: { subject: (n) => `Your signed copy: ${n}`, body: (n) => `Thank you. Attached is your signed copy of "${n}".` },
  he: { subject: (n) => `העותק החתום שלך: ${n}`, body: (n) => `תודה. מצורף העותק החתום של "${n}".` },
};

/** Message for the person who filled the form, when they ask for a copy. */
export function fillerMessage({ form, pdf, lang }) {
  const t = COPY_TEXT[lang] || COPY_TEXT.en;
  const dir = lang === 'he' ? 'rtl' : 'ltr';
  return {
    subject: t.subject(form.name),
    text: t.body(form.name),
    html: `<div dir="${dir}" style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#1f2430"><p>${esc(t.body(form.name))}</p></div>`,
    attachments: [{ filename: safeFileName(form.name), content: pdf, contentType: 'application/pdf' }],
  };
}

const LINK_TEXT = {
  en: {
    subject: (n) => `Please fill in and sign: ${n}`,
    body: (n) => `You have been asked to fill in and sign "${n}".`,
    cta: 'Open the document',
  },
  he: {
    subject: (n) => `נא למלא ולחתום: ${n}`,
    body: (n) => `התבקשת למלא ולחתום על "${n}".`,
    cta: 'פתיחת המסמך',
  },
};

/** Invitation carrying the signing link. */
export function linkMessage({ form, url, lang, note }) {
  const t = LINK_TEXT[lang] || LINK_TEXT.en;
  const dir = lang === 'he' ? 'rtl' : 'ltr';
  const noteText = note ? String(note).slice(0, 1000) : '';
  return {
    subject: t.subject(form.name),
    text: [t.body(form.name), ...(noteText ? ['', noteText] : []), '', url].join('\n'),
    html: `<div dir="${dir}" style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#1f2430">
<p>${esc(t.body(form.name))}</p>
${noteText ? `<p dir="auto" style="white-space:pre-wrap">${esc(noteText)}</p>` : ''}
<p><a href="${esc(url)}" style="display:inline-block;background:#2f5bea;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px">${esc(t.cta)}</a></p>
<p style="font-size:12px;color:#667;word-break:break-all">${esc(url)}</p></div>`,
  };
}
