// Runs the whole app on this computer: called by `npm run local`, inside the
// Firebase emulators. Creates a local admin account, then starts the site.
// Nothing here touches a real Firebase project.

import { spawn } from 'node:child_process';

const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const ADMIN = { email: 'admin@visa-kal.co.il', password: 'local-admin-1234' };

async function post(path, body, headers = {}) {
  const res = await fetch(`${AUTH}/${path}?key=demo-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return res.json();
}

const created = await post('accounts:signUp', { ...ADMIN, returnSecureToken: true });
if (created.localId) {
  await post('accounts:update', { localId: created.localId, emailVerified: true }, { Authorization: 'Bearer owner' });
}

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const vite = spawn(npx, ['vite', '--host', 'localhost'], {
  cwd: new URL('../web/', import.meta.url),
  stdio: ['ignore', 'ignore', 'inherit'],
  shell: process.platform === 'win32',
});

console.log(`
  Digital Signer is running on this computer.

    Admin site:  http://localhost:5173
    Email:       ${ADMIN.email}
    Password:    ${ADMIN.password}

  Signed documents are kept only while this is running, and no email is sent.
  Press Ctrl+C to stop.
`);

const stop = () => {
  vite.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
vite.on('exit', (code) => process.exit(code ?? 0));
