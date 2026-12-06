// Firebase project settings.
//
// Copy the values from the Firebase console:
//   Project settings -> General -> Your apps -> Web app -> SDK setup -> Config
// These values identify the project; they are not secrets and are safe to
// commit. Access is enforced by the backend, not by hiding them.
export const firebaseConfig = {
  apiKey: 'AIzaSyA_PzIuLY6KO5ZMTjLc-s-WHht6u_nxpj0',
  authDomain: 'digital-signer-1593a.firebaseapp.com',
  projectId: 'digital-signer-1593a',
};

// Region of the `api` Cloud Function. Keep in sync with functions/index.js.
export const region = 'europe-west1';

// ---------------------------------------------------------------------------

// `npm run dev` talks to the local Firebase emulators instead of a real project.
export const useEmulators = import.meta.env.DEV || import.meta.env.VITE_EMULATORS === '1';
const EMULATOR_PROJECT = 'demo-digital-signer';

export const isConfigured = useEmulators || firebaseConfig.projectId !== 'REPLACE_ME';

export const activeFirebaseConfig = useEmulators
  ? { apiKey: 'demo-key', authDomain: `${EMULATOR_PROJECT}.firebaseapp.com`, projectId: EMULATOR_PROJECT }
  : firebaseConfig;

export const authEmulatorUrl = 'http://127.0.0.1:9099';

export const apiBase = useEmulators
  ? `http://127.0.0.1:5001/${EMULATOR_PROJECT}/${region}/api`
  : `https://${region}-${firebaseConfig.projectId}.cloudfunctions.net/api`;

/** Link a filler opens to fill in and sign a document. */
export function signUrl(formId) {
  return new URL(`sign.html?f=${formId}`, window.location.href.split(/[?#]/)[0]).href;
}
