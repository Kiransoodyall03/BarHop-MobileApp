// The native Google Sign-In library, or null in Expo Go. It must be
// require()d, not imported: a static import resolves the native module while
// the file loads and throws before any try/catch here can run, which takes the
// whole app down in Expo Go. Dev-client and store builds have it.
import { Platform } from 'react-native';

// Not on iPhone: Apple requires a login like Sign in with Apple beside any Google
// button, and BarHop has none yet. A Google user gets in with "Forgot password?".
export const GOOGLE_OFFERED = Platform.OS !== 'ios';

type GoogleSigninLibrary = typeof import('@react-native-google-signin/google-signin');

// The WEB / server OAuth client ID: Firebase validates the returned Google
// idToken against this, so it must be the "Web application" client, NOT the
// Android one. Native sign-in identifies the app itself by package name +
// SHA-1 registered on the Google Cloud OAuth Android client.
export const GOOGLE_WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;

export let googleSignin: GoogleSigninLibrary | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  if (GOOGLE_OFFERED) googleSignin = require('@react-native-google-signin/google-signin');
  if (GOOGLE_WEB_CLIENT_ID) {
    googleSignin?.GoogleSignin.configure({ webClientId: GOOGLE_WEB_CLIENT_ID });
  }
} catch {
  googleSignin = null; // Expo Go: native module unavailable.
}
