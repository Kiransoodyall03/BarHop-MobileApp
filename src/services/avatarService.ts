import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import * as ImageManipulator from 'expo-image-manipulator';
import { storage } from '../firebase/config';
import { updateProfile } from './profileService';

/**
 * An avatar step that failed before Firebase was reached. Carries a `code` so
 * describeFirebaseError can name it exactly like a Firebase error — otherwise
 * these arrive as anonymous TypeErrors ("Network request failed") and get
 * reported to the user as a connection problem, which is usually wrong.
 */
class AvatarError extends Error {
  readonly code: string;
  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'AvatarError';
    this.code = code;
  }
}

/** Resize/compress before spending upload bytes. Also drops EXIF. Memory photos pass a larger width. */
export async function prepareAvatar(localUri: string, width = 512): Promise<string> {
  try {
    const result = await ImageManipulator.manipulateAsync(
      localUri,
      // Width only — the picker already crops square (aspect [1, 1]), and
      // pinning both axes would squash anything that somehow isn't.
      [{ resize: { width } }],
      { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG }
    );
    return result.uri;
  } catch (error) {
    throw new AvatarError(
      'avatar/resize-failed',
      'Could not process that image.',
      { cause: error }
    );
  }
}

/**
 * Reads the prepared file into a Blob for upload.
 *
 * ⚠️ It MUST be a Blob. React Native's BlobManager.createFromParts explicitly
 * throws on ArrayBuffer and typed arrays, and firebase/storage builds its
 * multipart body by calling `new Blob([...parts])` — so passing a Uint8Array
 * (or using uploadString, which converts to one internally) fails inside RN
 * rather than uploading. `fetch(file://).blob()` is the supported path: RN's
 * BlobModule registers a URI handler for non-http schemes whenever the
 * response type is 'blob', which is exactly what the fetch polyfill asks for.
 */
export async function readAsBlob(uri: string): Promise<Blob> {
  let blob: Blob;
  try {
    const response = await fetch(uri);
    // fetch doesn't throw on a 403 or 503, and that error page would be uploaded as the photo.
    if (uri.startsWith('http') && !response.ok) throw new Error(`HTTP ${response.status}`);
    blob = await response.blob();
  } catch (error) {
    throw new AvatarError(
      'avatar/read-failed',
      'Could not read that image off the device.',
      { cause: error }
    );
  }
  // A zero-byte blob uploads "successfully" and leaves a permanently broken
  // avatar behind, so it is caught here rather than at the bucket.
  if (!blob.size) {
    throw new AvatarError('avatar/empty-file', 'That image came back empty.');
  }
  return blob;
}

/**
 * Uploads to a fixed avatars/{uid}.jpg path (overwritten on change, so no
 * orphaned files to clean up), then writes photoURL back to users/{uid} —
 * that write flows through the already-live profile listener, so callers
 * don't need to do anything else for the Profile tab to pick it up.
 */
export async function uploadAvatar(uid: string, localUri: string): Promise<string> {
  // Checked before doing any work: a build shipped without
  // EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET fails deep inside the SDK with an
  // error that reads like a network fault. This names it.
  if (!storage.app.options.storageBucket) {
    throw new AvatarError(
      'storage/no-default-bucket',
      'No Firebase Storage bucket is configured for this build.'
    );
  }

  const prepared = await prepareAvatar(localUri);
  const blob = await readAsBlob(prepared);
  const storageRef = ref(storage, `avatars/${uid}.jpg`);
  await uploadBytes(storageRef, blob, { contentType: 'image/jpeg' });
  const rawUrl = await getDownloadURL(storageRef);
  // Storage download URLs are stable across overwrites (same token), so
  // <Image> won't refetch on its own after a re-upload without this.
  const photoURL = `${rawUrl}&v=${Date.now()}`;
  await updateProfile(uid, { photoURL });
  return photoURL;
}
