import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { onRequest } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { createApp } from './lib/app.js';
import { createMailer } from './lib/mail.js';
import { createFirebaseStore } from './lib/store.js';

// Settings come from functions/.env (see functions/.env.example).
// The SMTP password is a secret: firebase functions:secrets:set SMTP_PASS
const SMTP_PASS = defineSecret('SMTP_PASS');
// Keep in sync with `region` in web/src/config.js.
const REGION = 'europe-west1';

initializeApp();

let app;
function getApp() {
  if (app) return app;
  const smtpPass = SMTP_PASS.value();
  app = createApp({
    store: createFirebaseStore({ db: getFirestore(), bucket: getStorage().bucket() }),
    // "unset" lets the backend be deployed before the mail password exists.
    mailer: createMailer({ ...process.env, SMTP_PASS: smtpPass && smtpPass !== 'unset' ? smtpPass : '' }),
    verifyToken: (token) => getAuth().verifyIdToken(token),
    config: {
      adminEmails: (process.env.ADMIN_EMAILS || 'admin@visa-kal.co.il').split(','),
      notifyTo: process.env.NOTIFY_TO || '',
      ownerLang: process.env.MAIL_LANG === 'en' ? 'en' : 'he',
    },
  });
  return app;
}

export const api = onRequest(
  {
    region: REGION,
    cors: true,
    secrets: [SMTP_PASS],
    memory: '512MiB',
    timeoutSeconds: 120,
    maxInstances: 5,
  },
  (req, res) => getApp()(req, res),
);
