import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  connectAuthEmulator,
  getAuth,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { activeFirebaseConfig, authEmulatorUrl, useEmulators } from './config.js';

const auth = getAuth(initializeApp(activeFirebaseConfig));
if (useEmulators) connectAuthEmulator(auth, authEmulatorUrl, { disableWarnings: true });

export const onUser = (callback) => onAuthStateChanged(auth, callback);
export const currentUser = () => auth.currentUser;
export const getToken = (force = false) => auth.currentUser.getIdToken(force);
export const signInWithPassword = (email, password) => signInWithEmailAndPassword(auth, email, password);
export const signInWithGoogle = () => signInWithPopup(auth, new GoogleAuthProvider());
export const sendVerification = () => sendEmailVerification(auth.currentUser);
export const sendReset = (email) => sendPasswordResetEmail(auth, email);
export const logOut = () => signOut(auth);

/** Reload the account (e.g. after clicking the verification link). */
export async function refreshUser() {
  await auth.currentUser.reload();
  await auth.currentUser.getIdToken(true);
}

export function authErrorMessage(err) {
  const code = err?.code || '';
  if (/invalid-credential|wrong-password|user-not-found|invalid-email/.test(code)) return 'The email or password is not correct.';
  if (/too-many-requests/.test(code)) return 'Too many attempts. Wait a few minutes and try again.';
  if (/popup-closed|cancelled-popup/.test(code)) return '';
  if (/popup-blocked/.test(code)) return 'The sign-in window was blocked. Allow pop-ups for this site.';
  if (/unauthorized-domain/.test(code)) return 'This site address is not authorised in Firebase Authentication settings.';
  if (/network-request-failed/.test(code)) return 'Could not reach the sign-in service. Check your connection.';
  return 'Sign-in failed. Please try again.';
}
