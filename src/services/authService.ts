import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithCredential,
  GoogleAuthProvider,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from '../firebase/config';
import { tasteStore } from './tasteStore';
import { clearVisitDataOnDevice, flushVisitQueue } from './visitService';
import { cancelScheduledReminders } from './pushService';
import { updateProfile } from './profileService';
import { clearFriendshipPushTokens } from './friendService';
import { clearSquadPushTokens } from './squadService';
import { googleSignin } from './googleSignin';

export async function registerWithEmail(email: string, password: string): Promise<User> {
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  await ensureConsumerUserDoc(cred.user);
  return cred.user;
}

export async function loginWithEmail(email: string, password: string): Promise<User> {
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  await ensureConsumerUserDoc(cred.user);
  return cred.user;
}

export async function signInWithGoogleIdToken(idToken: string): Promise<User> {
  const credential = GoogleAuthProvider.credential(idToken);
  const cred = await signInWithCredential(auth, credential);
  await ensureConsumerUserDoc(cred.user);
  return cred.user;
}

/** Emails a reset link. An unknown address resolves too, so this never reveals who has an account. */
export async function sendPasswordReset(email: string): Promise<void> {
  try {
    await sendPasswordResetEmail(auth, email.trim());
  } catch (error) {
    if ((error as { code?: string }).code !== 'auth/user-not-found') throw error;
  }
}

/** Forgets the chosen Google account, so the next sign-in shows the account picker. */
async function forgetGoogleAccount(): Promise<void> {
  await googleSignin?.GoogleSignin.signOut().catch(() => undefined);
}

/** Removes this phone's push token everywhere it was copied. Never rejects. */
async function dropPushToken(uid: string): Promise<void> {
  // The profile goes first: FriendsContext copies the profile's token back onto friendships.
  await updateProfile(uid, { expoPushToken: null }).catch(() => undefined);
  await Promise.all([
    clearFriendshipPushTokens(uid).catch(() => undefined),
    clearSquadPushTokens(uid).catch(() => undefined),
  ]);
}

export async function signOutUser(): Promise<void> {
  // Pending taste changes go up while the user can still write them (at most 2 s).
  await Promise.race([tasteStore.flush(), new Promise<void>((r) => setTimeout(r, 2000))]);
  // Unsent visits go up while the user can still write them (at most 2 s). Any
  // that can't stay queued under their owner's uid and send at their next sign-in.
  await Promise.race([flushVisitQueue(), new Promise<void>((r) => setTimeout(r, 2000))]);
  // The next account on this phone must inherit no tracking or pushes.
  const uid = auth.currentUser?.uid;
  await Promise.all([clearVisitDataOnDevice(), cancelScheduledReminders()]);
  // A Firestore write only settles once the server confirms it, so offline it would hang Log Out.
  if (uid) {
    // shortcut: on a slow or dead connection the copies stay until the next sign-out; a server trigger on the profile would clear them for sure.
    await Promise.race([dropPushToken(uid), new Promise<void>((r) => setTimeout(r, 4000))]);
  }
  await forgetGoogleAccount();
  return signOut(auth);
}

/**
 * Profile > Delete account. The server deletes the data and the login; this
 * phone then forgets the account. Throws with a user-facing message.
 */
export async function deleteMyAccount(): Promise<void> {
  const uid = auth.currentUser?.uid;
  try {
    await httpsCallable(functions, 'deleteMyAccount', { timeout: 120_000 })();
  } catch (error) {
    const { code, message } = error as { code?: string; message?: string };
    throw new Error(code === 'functions/failed-precondition' && message
      ? message
      : "Couldn't delete your account. Check your connection and try again.");
  }
  // The account is gone, so a failure here must not read as "not deleted" or stop the sign-out.
  await Promise.all(
    [clearVisitDataOnDevice(uid), cancelScheduledReminders(), tasteStore.forget(), forgetGoogleAccount()]
      .map((p) => p.catch((e) => console.warn('[authService] device cleanup failed:', e)))
  );
  await signOut(auth);
}

/**
 * Creates a minimal consumer profile at users/{uid} on first sign-in.
 *
 * The `users` collection is shared with the B2B Creator webapp, where venue
 * owners have a much richer document (businessProfile, Paystack fields, …).
 * A venue owner may well log into the consumer app with the same account, so
 * this never touches an existing document — swipe history lives in the
 * users/{uid}/swipedVenues subcollection either way.
 */
export async function ensureConsumerUserDoc(user: User): Promise<void> {
  try {
    const ref = doc(db, 'users', user.uid);
    const snapshot = await getDoc(ref);
    if (snapshot.exists()) return;

    await setDoc(ref, {
      uid: user.uid,
      email: user.email ?? '',
      displayName: user.displayName ?? '',
      photoURL: user.photoURL,
      provider: user.providerData[0]?.providerId ?? 'email',
      emailVerified: user.emailVerified,
      accountType: 'consumer',
      // Routes brand-new users into the onboarding wizard exactly once.
      profileCompleted: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    // Profile creation must never block sign-in — swiping only needs the
    // subcollection, which is created lazily on first swipe.
    console.warn('[authService] Could not create consumer user doc:', error);
  }
}

/** Maps Firebase Auth error codes to copy fit for the auth screen. */
export function authErrorMessage(error: unknown): string {
  const code = (error as { code?: string })?.code ?? '';
  switch (code) {
    case 'auth/invalid-email':
      return 'That email address looks invalid.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Incorrect email or password.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    case 'auth/network-request-failed':
      return 'Network error. Check your connection and try again.';
    default:
      return 'Something went wrong. Please try again.';
  }
}
