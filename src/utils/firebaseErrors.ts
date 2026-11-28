/**
 * Turns a Firebase error into something that names the ACTUAL failure.
 *
 * Written after a real incident: every catch block in the friends and avatar
 * flows said "check your connection", so an unpublished security rule looked
 * exactly like a dead network and cost an afternoon of debugging the wrong
 * layer. A wrong diagnosis is worse than a vague one — if we can't identify
 * the error, say so plainly rather than blaming the network.
 */
export function describeFirebaseError(error: unknown, fallback: string): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';

  switch (code) {
    // ── Firestore ──────────────────────────────────────────────────────────
    case 'permission-denied':
      return __DEV__
        ? 'Permission denied by Firestore rules. The friendCodes / friendships / userLikes rules are probably not published yet.'
        : "You don't have access to do that right now. Please try again later.";
    case 'failed-precondition':
      return __DEV__
        ? 'Firestore needs an index for this query — check the console log for the creation link.'
        : 'Something needs setting up on our side. Please try again later.';
    case 'unauthenticated':
      return 'Your session expired. Sign out and back in, then try again.';
    case 'unavailable':
    case 'deadline-exceeded':
      return 'Could not reach BarHop. Check your connection and try again.';
    case 'not-found':
      return 'That could not be found.';
    case 'already-exists':
      return 'That already exists.';

    // ── Storage ────────────────────────────────────────────────────────────
    case 'storage/unauthorized':
      // By far the most common avatar failure, and the only one the user can't
      // cause: it means storage.rules.example was never published to the
      // bucket, so the default locked-mode ruleset is rejecting every write.
      return __DEV__
        ? 'Storage rules rejected the upload. Publish storage.rules to the bucket.'
        : "You don't have permission to upload that. (storage/unauthorized)";
    case 'storage/unauthenticated':
      return 'Your session expired. Sign out and back in, then try again.';
    case 'storage/bucket-not-found':
    case 'storage/project-not-found':
    case 'storage/no-default-bucket':
      // no-default-bucket means the build shipped without
      // EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET — an EAS environment gap, not a
      // console one, and it looks identical to a dead network without this.
      return __DEV__
        ? 'No Storage bucket. Either Storage is off in the Firebase console (Storage → Get started) or EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET is missing from this build.'
        : `Uploads are unavailable right now. Please try again later. (${code})`;
    case 'storage/quota-exceeded':
      return 'Storage is full. Please try again later.';
    case 'storage/retry-limit-exceeded':
      return 'The upload kept failing. Check your connection and try again.';
    case 'storage/canceled':
      return 'Upload cancelled.';

    // ── Avatar pipeline (pre-Firebase steps — see avatarService) ───────────
    case 'avatar/resize-failed':
      return 'That image could not be processed. Try a different photo.';
    case 'avatar/read-failed':
      return 'That image could not be read off your device. Try picking it again.';
    case 'avatar/empty-file':
      return 'That image came back empty. Try a different photo.';

    default:
      // Surface the raw code — in RELEASE as well as dev.
      //
      // This used to be dev-only, which meant every unmapped failure reached a
      // real user as "check your connection". That is a diagnosis, and a wrong
      // one: it sent people to reset their wifi over a server-side rules
      // problem, and left us with bug reports that named no cause at all. The
      // code in parentheses is mildly ugly and completely decisive.
      return code ? `${fallback} (${code})` : fallback;
  }
}
