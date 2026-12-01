# Memory Map + Wrapped + road routes (one release)

## Context
- Memory Map and Wrapped ship together in the next app update (`BRIEF.md`, `WRAPPED_BRIEF.md`, decided 2026-11-28). The user base is small, so the first rollout is low-risk.
  - **Memory Map:** BeReal-style photos taken at venues. They are pinned on the map that replaces the Itinerary map, liked, ranked and shared to WhatsApp and IG stories, which makes them free advertising.
  - **Wrapped:** a morning-after card, a monthly recap and an annual recap, built only from real visits.
  - **Road routes:** itinerary lines follow real streets and show real travel times (your request, 2026-11-29).
- Both depend on one new signal, the **visit**, and nothing records one today. `useLiveLocationTracking` overwrites the location, and swipes and itineraries only record intent.
- In practice the app is Android-only: there is no iOS `bundleIdentifier`, and `eas.json` only submits Android. iOS limits still shape the design wherever following them costs nothing.
- Research facts this plan rests on:
  - expo-location 19.0.8 geofencing only reports Enter and Exit. There is no dwell event, and every registration fires initial events.
  - Fences smaller than about 100–150 m (Android) or 200 m (iOS) are unreliable, and bars on 7th Street are 10–30 m apart.
  - `startLocationUpdatesAsync` throws unless the manifest has `FOREGROUND_SERVICE` (plus `FOREGROUND_SERVICE_LOCATION` on Android 14+), even when no service is started. `Accuracy.High` defaults to a 50 m distance filter.
  - Android 12+ lets the user grant only approximate location, which expo-location reports as `granted` with `android.accuracy: 'coarse'`. Geofencing needs fine location.
  - A background task gets about 10 s (iOS) or 15 s (Android). `getFirestore` uses a memory cache, so a write that hasn't been confirmed dies with the process.
  - Without a foreground service, Android only delivers background fixes a few times an hour.
  - `Sharing.shareAsync` shares a file only, with no caption or link. IG Stories can only be reached through the system share sheet.
  - `nightKeyOf()` (05:00 SAST) already exists in `src/deck/time.ts`, with a copy in `cloud-functions/publishVenuePopularity.js`.
  - No server code sends push today. Android has no FCM config (`google-services.json` is absent and gitignored), so no Android user gets a push token (`RELEASE-NOTES.md`, deploy note 4). Today's match and chat pushes therefore do nothing on Android; step 1's FCM setup fixes them too.
  - The v54 doc URLs in `AGENTS.md` now redirect to `latest`. The API shapes below come from the installed packages and the `sdk-54` docs source instead.

## Decisions

### Kept from the Memory Map plan
- **Posting:** you must be within 50 m of a known venue for 15 minutes.
- **Capture:** in-app only, the back shot then the front shot. **No gallery, no retake.**
- **Visibility:** public, friends, squad or private. The Storage path encodes the visibility.
- **Public photos:** you can like them. You can send a friend request from one only when **both** people are Didit-verified (ID + liveness).
- **Leaderboard:** ranked by likes, with **Venues** and **Users** tabs.
- **The memory map replaces the Itinerary map.** A venue sheet has the tabs Public / Friends / Squad / Mine / Linked.
- **Link my night:** a QR code swaps photos with a stranger for one night.
- **Report and block** on every public photo, because both app stores require it.
- **Sharing:** your own single photos and venue bundles (a 2x2 collage) to WhatsApp and IG stories.

### Overrides from the Wrapped brief
1. **A visit is written automatically when a 15-minute dwell completes, with or without a photo.** It is no longer written when the camera opens; the camera only reads visits.
2. **A manual Check in button** for users who decline background location. It is checked against a foreground GPS fix.
3. **One release.** The four phases become one build order, and none of them ships alone. This overrides "no new features before week 6" in `BRIEF.md`. Road routes (F) join the same release; `BRIEF.md`'s exception still names only Memory Map + Wrapped.
4. **Background location is requested by selling Wrapped** ("so we can build your year in nightlife").
5. **Wrapped moves from the Roadmap into scope.** Loyalty stays on the Roadmap.

### Changes the research forces
6. **Fences are 150 m, and the 50 m rule is checked on GPS fixes.** The plan's "re-register after moving 2 km" becomes a ring fence that reaches the farthest registered venue.
7. **One night clock: the existing `nightKeyOf()` at 05:00 SAST.** The briefs' `nightKeyFor()` is this function; its server copy is in `publishVenuePopularity.js`. No existing code changes, and `WRAPPED_BRIEF.md` now says 05:00. The key format stays `YYYY-MM-DD` instead of `yyyymmdd`.
8. **Venue key = `placeId || id`, stored as `venueKey`.** This is the rule already used in `publishVenuePopularity.js` L417-445. It is needed because a stub's `stub:{placeId}` id changes when its owner claims the venue.
9. **Every share is a captured card with the BarHop logo and "Get BarHop on Google Play" inside the image.** There is no `/venue/{id}` caption link this release, so `expo-file-system` isn't needed.
10. **IG Stories goes through the system share sheet** as a 9:16 PNG. Sharing straight to Stories needs native code and a Facebook App ID.
11. **A friend request needs a friend code or two verified users, `friendCodes` becomes get-only, and nobody can request someone who blocked them.** Public photos show `ownerId`, and `friendCodes` can be listed today, so the plan's verified-only rule could be bypassed.
12. **Rules tests extend `scripts/admin/check-rules.js`**, so `@firebase/rules-unit-testing` isn't added.
13. **Likes use a `writeBatch` with `increment(±1)` instead of a transaction.** The rules check the matching likes doc.
14. **Automatic visits skip LGBTQ+ and adult venues** (`featuresOf(v).sensitive`), which get visits only from the user's own Check in. Data safety declares inferred LGBTQ+ interest is collected only with consent, and that consent covers deck learning, not location history.

### Your decisions (2026-11-29)
- **LGBTQ+ and adult venues: Check in only, for everyone**, including users who gave the LGBTQ+ consent (change 14).
- **Reports: any 3 accounts hide a photo, and you review hides by hand** in the Firebase console (step 11, `countReports`).
- **Didit: the session is deleted once the result arrives.** Nothing biometric is kept, so one person could verify two accounts; that is accepted.
- **Road routes: today's walk/drive rule, plus a Show driving routes toggle** that turns every leg into a car route (F).
- **The night clock stays at 05:00** (change 7). No existing code changes.
- **Share card footer: the BarHop logo and "Get BarHop on Google Play"** (change 9). `barhop.netlify.app` is somebody else's site, and the Creator site is for venue owners.

### Settled questions
- **(a) Dwell: fences wake the app, and GPS fixes prove the stay.**
  - Register up to 19 venue fences of 150 m (Enter only) on eligible venues (not hidden, not sensitive), plus 1 ring fence (Exit only) centred on the last fix and reaching the 19th venue, at least 300 m.
  - A venue Enter starts background location updates unless they are running: `{accuracy: High, timeInterval: 300_000, distanceInterval: 0}`, no foreground service. Without `distanceInterval: 0`, High's 50 m filter withholds every fix from someone who stays put.
  - The fix task stops the updates when an accurate fix is more than 150 m from every eligible venue, or when no fix has been within 50 m of an eligible venue for 2 h (`lastNearAt`), so people living near a bar don't run GPS all evening.
  - `nextDwell` only ever sees eligible (`auto`) venues, so a neighbour's fence can't produce a visit at a sensitive or hidden bar.
  - A ring Exit re-centres the fences once the last fix is outside the old ring. The app also re-registers at launch and on every foreground, because Play services drops every fence when Location is switched off and `hasStartedGeofencingAsync` still says true.
  - `nextDwell()` records a visit after **two fixes at least 15 min apart, both within 50 m of the same venue, with no fix in between more than 50 m from it.** Fixes with accuracy worse than 50 m are ignored.
  - A fix within 50 m of the current candidate keeps that candidate, even when a neighbouring bar 10–30 m away is closer. So GPS jitter on 7th Street doesn't reset the clock.
  - Overlapping fences do no harm, because fences only switch fix collection on.
  - Why: there is no dwell event, and a 50 m fence is below both platforms' guidance. GPS can check 50 m; a fence can't.
- **(b) The background task queues the visit locally first, then writes it.**
  - It awaits an AsyncStorage queue append, then `auth.authStateReady()` and `setDoc`, raced against an 8 s timeout.
  - Every read-modify-write of the `barhop.visit*` keys (both tasks, `recordVisit`, `checkIn`, the flush) runs through one module-level promise chain. The flush holds it only to read and to remove, and re-reads the queue before removing the ids it wrote, so an append made during its network wait survives.
  - The queue is flushed at launch and every time the app comes to the foreground. Doc ids are deterministic, so a retry can't create a duplicate.
  - Why: the window is 10–15 s, and a pending Firestore write dies with the process.
- **(c) Check in, and one camera rule for both paths.**
  - Check in needs precise permission and a foreground fix with accuracy of 50 m or better; a worse fix shows "Can't get a precise fix here. Turn on Wi-Fi and try again" with Retry. It offers every listed venue within 50 m, hidden and sensitive ones included, with a picker when there are several, which solves dense strips.
  - It writes `source: 'checkin'` with `arrivedAt = now`.
  - **The camera unlocks at venue V when tonight's visit at V has `arrivedAt` at least 15 min ago and a fresh fix is within 50 m of V.** A dwell visit meets this at once; a check-in meets it after 15 minutes. The fresh fix is one High fix taken when the map button is tapped (step 10), so the map polls no location.
  - Why: the same code also covers a killed app or throttled fixes.
- **(d) "Who you were with" on the morning-after card is computed on the phone.**
  - It shows accepted friends who were in the squad stored on that night's visits, plus accepted friends whose readable photos are at your venues that night. Names and avatars come from the friendship's `profiles` snapshot.
  - Why: a client can't read other users' visits, so this uses only what the rules already allow, and everyone shown is an accepted friend.
  - The monthly and annual crew is computed on the server from real co-presence after the friendship began. The viewer drops anyone who is no longer an accepted friend.
  - shortcut: squad membership doesn't prove you were together, and the phone can't see a friend's hidden nights. Move this to a server check if users report wrong names.
- **(e) Notifications.**
  - The morning-after notification is **local**, with the identifier `morning-after`, at 11:00 SAST after the night. It is scheduled when a visit is recorded, and again on the next foreground.
  - The monthly push, the December teaser and the annual push are **server pushes** from `publishWrapped`. They only go to users whose doc was written in a push run.
  - The morning-after opt-out is stored on the device, so the background task can read it offline. The monthly and annual opt-outs are `users/{uid}.notify`, which the function reads. Whether a recap has been viewed is stored on the device.
  - Why: the phone knows about the visit first, and a local notification works without FCM. Only the server knows a recap exists for someone who hasn't opened the app. Clients are denied writes to `wrapped`.
- **(f) One scheduled function, `publishWrapped`,** with cron `0 10 1,9 * *` in Africa/Johannesburg.
  - On the 1st it builds last month (`YYYY-MM`) and pushes. On 1 December its push also teases the annual.
  - On the 9th it rebuilds last month with push off, which picks up visits written late and hides made since. On 9 December it also builds the year (`YYYY`, nights from 1 Jan to 8 Dec), skipped while the year is before 2027.
  - The persona rules and the percentile maths exist only in its `_pure` builder. Hidden venues and nights are dropped before anything is counted.
  - Why: cents per month at today's scale, and one place for the maths.
- **(g) Cards.** One 9:16 `ShareCard` renders the single photo, the bundle collage, the morning-after card and every Wrapped slide.
  - It is always shown on screen, then captured at 1080x1920.
  - Every shared image carries the BarHop + QR footer, whatever the tier; in the app the footer shows only for free accounts (decided 2026-12-01). Pro adds a theme picker and the deep-stats slide, both gated on `isPro`. No new `TierLimits` keys: those hold caps and rule mirrors.
  - Why: one renderer and one share path. Capturing an off-screen view is unverified.
- **(h) Hide** is stored as `users/{uid}.recapHidden {venues[], nights[]}`, written by the owner. It is honoured in:
  - the fence candidates: a hidden venue gets no fence and no automatic visits, but stays listed, so Check in and posting still work there;
  - the morning-after card and its notification;
  - `publishWrapped`: your own stats, crews on both sides, percentiles and the top photo;
  - the Wrapped viewer and its shares.
  - Why: one field the owner controls covers past and future data, and the function reads the user doc anyway.
- **(i) Tests use the existing harnesses**, with no new package or script: `scripts/deck-sim` (already checks `nightKeyOf()`), `scripts/admin/check-functions.js` (server builders, offline) and `scripts/admin/check-rules.js` (rules, on the emulator).
- **(j) Every client query pins the fields its rule checks** (owner, visibility, friend uid, squad id). Firestore rules don't filter results, so a query that doesn't pin them is denied. See Rules and indexes.

## Data model
- **`visits/{uid}_{venueKey}_{nightKey}`:** `ownerId`, `venueKey`, `venueName`, `nightKey`, `arrivedAt`, `verifiedAt`, `source` (`dwell` or `checkin`), `squadId?`. The doc is immutable, and the user's coordinates are never stored.
- **`memories/{id}`:** `ownerId`, `ownerName`, `ownerPhoto`, `venueKey`, `venueName`, `backUrl`, `frontUrl`, `visibility`, `squadId?`, `nightKey`, `likeCount`, `hidden`, `createdAt`, `people` (`solo` or `crew`, the "Just me / With my crew" answer from capture; absent on photos posted before it). Sub-collection `likes/{uid}`.
  - `hidden` is false at create, and only the server changes it after that.
  - `ownerName` and `ownerPhoto` are copied in because strangers can't read `users/{uid}`. The rules limit `ownerPhoto` to the app's own avatar URLs.
  - No coordinates: pins come from the local venue list by `venueKey`, so a client can't put a pin anywhere.
- **Storage:** `memories/{uid}/{visibility}/{id}_{back|front}.jpg`.
- **`nightInvites/{token}`:** `ownerId`, `nightKey` (the creator's tonight), `expiresAt` (10 minutes at most, cleaned up by TTL). The QR code holds it, and the scan deletes it, so a token links once.
- **`nightLinks/{pairId}_{nightKey}`:** `users[2]`, `nightKey`, `token`, `createdAt`. Either participant can delete it.
- **`verifiedUsers/{uid}`:** `{verifiedAt}`. Only the server writes it.
- **`reports/{memoryId}_{uid}`:** `memoryId`, `reason`, `createdAt`.
- **`leaderboard/venues`** and **`leaderboard/users`:** `{weekKey, rows}`, the top 50, overwritten each run. Venue rows are `{key, likes}` and take their names from the app's venue list; user rows are `{key, name, photo?, likes}`. `weekKey` is the night key of that week's Monday.
- **`wrapped/{uid}_{period}`**, where the period is `YYYY-MM` or `YYYY`:
  - Fields: `ownerId`, `period`, `nights`, `topVenues[≤5] {venueKey, name, nights}`, `topPhoto {memoryId} | null` (the viewer reads `memories/{memoryId}` for its current URLs, venue and likes, and shows the empty state when it is gone, private or hidden), `crew[≤5] {uid, name, photo}`, `deep {distinctVenues, busiestWeekday, latestArrival, squadNights}`, `createdAt`.
  - The annual doc adds `persona` and `percentiles {nights, venues} | null`.
- **`routeLegs/{sha1(mode, from, to)}`** `{path, durationSec, fetchedAt}`: written only by `getItineraryRoute` (F). Clients have no access.
- **New client fields on `users/{uid}`:** `recapHidden`, `notify {monthly?, annual?}`, `blockedUids[]`. Nothing written only by the server goes here (verification lives in `verifiedUsers`), so `tierUnchanged()` needs no new entries.
- **Device storage (AsyncStorage):**
  - `barhop.visitFences.v1`: up to 600 venues `{venueKey, name, lat, lng, auto, sensitive}`, where `auto` is false for hidden and sensitive venues;
  - `barhop.visitState.v1`: the ring's centre and radius, the dwell candidate, `lastNearAt`, and tonight's recorded visits as `{id, source, arrivedAt}` (the FAB's countdown and camera rule need `arrivedAt`);
  - `barhop.visitQueue.v1` (visits waiting to be written), `barhop.recapSeen.v1`, `barhop.notify.morningAfter`, `barhop.wrappedAsked`, `barhop.routeDriveAll`.

## Two-developer slices
The build splits into two slices that share almost no files, so two developers can work at the same time. The step numbers refer to the Build order below.

**Slice 0: foundation PR (developer 1, about 1 day; both start once it is merged)**
- Step 1: every dependency, the `app.json` plugins, FCM (`google-services.json`) and the new dev-client build. That way `package.json` and `app.json` are only touched once.
- Stub routes for `Capture`, `Story`, `Leaderboard` and `NightLink` in `AppNavigator.tsx` (`RootStackParamList`), each pointing at a placeholder screen. After this, neither slice edits the navigator again.
- The two contracts below, as typed signatures that throw "not implemented". Each slice codes against the other's signature.
- Empty, labelled sections in `firestore.rules`, `firestore.indexes.json`, `storage.rules.example`, `scripts/admin/check-rules.js` and `scripts/admin/check-functions.js`: one section per slice, so later edits land in different hunks.

**Slice A: visits, Wrapped, cards and sharing (developer 1)**
- Steps 3, 5–7 (visits, geofences, the permission sheet), 15–16 (`ShareCard`, `StoryScreen`, every `kind`), 17–20 (morning-after card, `publishWrapped`, the Profile section, Hide), and the Notifications section.
- Owns: `src/utils/visits.ts`, `visitService.ts`, `visitGeofence.ts`, `index.ts`, `WrappedLocationSheet.tsx`, `ShareCard.tsx`, `StoryScreen.tsx`, `recapService.ts`, `useRecaps.ts`, `ProfileScreen.tsx`, `MainTabs.tsx`, `pushService.ts`, `LocationScreen.tsx`, `useLiveLocationTracking.ts`, `cloud-functions/publishWrapped.js` and `scripts/deck-sim`.
- Rules and indexes: `visits` and `wrapped`, plus the `users` fields `recapHidden` and `notify`.
- Release: the Play background-location declaration, its video and the Data safety form. **Start these first**, because review takes 7+ days.

**Slice B: Memory Map, social and road routes (developer 2)**
- Steps 8–14 (`memoryService`, `CaptureScreen`, the map layer and FAB in `ItineraryScreen`, likes, report, block, the leaderboard, Didit, night links) and F (step 21).
- Owns: `memoryService.ts`, `CaptureScreen.tsx`, `ItineraryScreen.tsx` (step 10 and F are in the same file, which is why both are here), `VenueMemoriesSheet.tsx`, `LeaderboardScreen.tsx`, `NightLinkScreen.tsx`, `routeService.ts`, `src/utils/geo.ts`, `friendService.ts`, `FriendsContext.tsx`, `avatarService.ts` (the exported helpers), and the functions `countReports`, `publishLeaderboard`, `diditSession`, `diditWebhook` and `getItineraryRoute`.
- Rules and indexes: `memories` and its likes, `nightInvites`, `nightLinks`, `verifiedUsers`, `reports`, `leaderboard`, `friendCodes`, friendships part 2 (including `acceptedAt`), `users.blockedUids`, and the Storage `memories` block.
- Release: the Didit and ORS secrets and account setup, and the ORS spot-check, which comes before any route code.

**Contracts (agreed in slice 0, changed only by agreement)**
1. Slice A exports from `visitService.ts`: `visitsTonight(): Promise<VisitTonight[]>` (`{id, venueKey, venueName, source, arrivedAt}`), `checkInOptions(): Promise<VisitVenue[]>` (throws `CheckInError` with a user-facing message), `checkIn(venue): Promise<void>`, `flushVisitQueue(): Promise<void>`, and `isVisitVerified` from `src/utils/visits.ts`. Slice B's FAB (step 10) shows its own picker over `checkInOptions()`, because an Android alert holds only 3 buttons; `postMemory` (step 8) calls `flushVisitQueue`. Slice B also shows `WrappedLocationSheet` the first time the map opens, when `shouldAskForAutomaticNights()` (`WrappedProfileSection.tsx`) is true. (Changed 2026-11-30 while building slice A.)
2. Slice A's `StoryScreen` takes `{kind: 'photo' | 'bundle' | 'night' | 'month' | 'year', id}`. Slice B only navigates to it, with `photo` (a memory id) and `bundle` (`{venueKey}_{nightKey}`), and never renders cards itself.
3. Both slices read the memory doc shape in the Data model. Slice B owns its writes; Slice A's Wrapped builder and morning-after card only read it, and need exactly these fields: `ownerId`, `venueKey`, `venueName`, `nightKey`, `visibility`, `hidden`, `likeCount`, `backUrl`, `frontUrl`, `people`. (`people` added 2026-12-01 for the Wrapped solo, crew and collage pages.) The `MemoryDoc` type in `src/services/recapService.ts` is that contract; slice B imports it for its writes, so a renamed field fails typecheck instead of leaving the photo slides empty.
4. Friendships carry `acceptedAt`, set on accept (done in slice A, 2026-12-01). Wrapped's crew counts shared nights from it.

**Merge points**
- Rules: each slice adds checks to `check-rules.js` in its own section. Rules part 1 is deployed once, when both slices' blocks are in (developer 2 deploys from the webapp), and before either slice's device tests. Part 2 stays as in the Release checklist.
- Functions: each developer copies their own functions into the webapp and deploys each one with `--only functions:<name>`. Set the secrets before each copy lands there.
- End: one integration pass on a `preview` APK runs the whole Verification list together (the map FAB uses real visits, and a posted photo appears on the morning-after card and in Wrapped).

## Build order (one release)

### A. Foundations
1. **Dependencies and config.**
   - Run `npx expo install expo-task-manager expo-camera expo-sharing react-native-view-shot`, and `npm i react-native-qrcode-svg@6.3.54` (pure JS; 6.3.55 and later are under a week old).
   - `expo-location` plugin in `app.json`: `locationAlwaysAndWhenInUsePermission`, `isAndroidBackgroundLocationEnabled: true`, `isIosBackgroundLocationEnabled: true`, and **no `isAndroidForegroundServiceEnabled` key**. The plugin then adds `FOREGROUND_SERVICE` and `FOREGROUND_SERVICE_LOCATION`, which `startLocationUpdatesAsync` checks on every call. No call passes `foregroundService`, so no service or notification ever runs.
   - Add the `expo-camera` plugin with `cameraPermission` and `recordAudioAndroid: false`, so the app never asks for the microphone.
   - **FCM:** add the Android app `com.barhop.mobile` to the Firebase project, take `google-services.json` out of `.gitignore` (it is client config, not a service-account key), commit it and set `android.googleServicesFile`.
   - Build a new dev client with `eas build --profile development --platform android`. None of this runs in Expo Go.
2. **Night clock: no change.** All new app code calls `nightKeyOf()` from `src/deck/time.ts` (05:00 SAST), and new functions use the copy exported from `publishVenuePopularity.js` `_pure`. Nothing computes a night inline.
3. **`src/utils/visits.ts`** (pure; it imports only `haversineKm` from `src/utils/geo.ts`, which deck-sim already compiles).
   - Constants: `DWELL_MS = 15 min`, `VISIT_RADIUS_M = 50`, `FENCE_RADIUS_M = 150`, `VISIT_MAX_AGE_MS = 7 days`.
   - `isVisitVerified(arrivedAt, now, distanceM)`.
   - `nextDwell(state, fix {lat, lng, accuracy, at}, venues)`, following (a). It drops inaccurate fixes and measures to the stored candidate and to the nearest venue itself.
   - `venuesWithin(fix, venues, m)` for Check in and the map button, and `needsRecentre(centre, ringM, fix)`.
4. **Rules part 1, before any device test.** The app has one Firebase project, so device tests hit the live rules. Deploy the new collections, the helpers, `friendCodes` get-only, the indexes and the Storage rules, with their check-rules checks. The friendships-create clause and its checks wait for part 2 (Release checklist 4).

### B. Visits
5. **`src/services/visitService.ts`**
   - **`refreshFenceCandidates(fix)`:** calls `loadReach` and `fetchReachVenues` (`src/services/venueService.ts`, which returns only venues with coordinates) and saves up to 600 entries, with `auto: false` for hidden venues and for `featuresOf(v).sensitive` ones. It runs on foreground when the list is older than 24 h or more than 2 km away, then calls `registerFences`.
   - **`recordVisit(payload)`:** appends to the queue, flushes it, then schedules the morning-after notification (on the `recaps` channel from Notifications). Its `squadId` comes from `barhop.activeSquadId` (the key used by `SquadContext`), which the background task can read.
   - **`flushVisitQueue()`:**
     - Calls `setDoc` for queued entries owned by `auth.currentUser`, and removes each one that succeeds.
     - On `permission-denied`, calls `getDoc`: an existing doc means done; otherwise the entry is kept, because the rules may not be live yet.
     - Entries older than `VISIT_MAX_AGE_MS`, the rule's window, are dropped with a log line.
     - It is called from the existing uid effect in `MainTabs` and on AppState `active`.
   - **`checkIn()`:**
     - On Android, treats `perm.android.accuracy !== 'fine'` as not granted: it asks again (Android 12+ offers the switch to precise), then shows the Open Settings alert from `ProfileScreen.tsx` L117-123.
     - Calls `getCurrentPositionAsync({accuracy: High})` and applies (c). It lists `venuesWithin(fix, every listed venue, 50)` and calls `recordVisit({source: 'checkin', arrivedAt: now, verifiedAt: now})`.
   - **`visitsTonight()`:** reads the local record and queue, so the camera rule also works offline.
6. **`src/services/visitGeofence.ts`**, imported on the **first line of `index.ts`**, before `./App`. `TaskManager.defineTask` must run in the bundle's global scope.
   - **`registerFences(fix)`:** `startGeofencingAsync(VISIT_FENCE_TASK, regions)` with the 19 nearest `auto` venues (`notifyOnExit: false`) and a `ring` (`notifyOnEnter: false`) centred on `fix` (the last known fix, or the stored centre if there is none), whose radius is the distance to the 19th venue, at least 300 m. A second call replaces the set.
     - It runs at launch when background permission is granted, in `MainTabs`' uid effect, on AppState `active`, on a ring Exit and after a Hide. There is no `hasStartedGeofencingAsync` guard, because that flag stays true after Play services drops the fences.
     - A throw means background permission was revoked, so Profile shows Automatic nights as off.
   - **`VISIT_FENCE_TASK`:** a venue Enter starts `VISIT_FIX_TASK` (options in (a)) unless `hasStartedLocationUpdatesAsync`. A ring Exit reads `getLastKnownPositionAsync({maxAge: 300_000})` and, if `needsRecentre`, calls `registerFences` around it; that fix is inside the new ring, so no initial Exit loops. An error event waits for the next foreground re-registration.
   - **`VISIT_FIX_TASK`:** feeds each fix into `nextDwell`. When a dwell is due and its id isn't recorded yet, it calls `recordVisit({source: 'dwell', arrivedAt: firstAt, verifiedAt: lastAt, nightKey: nightKeyOf(firstAt)})`. **It passes only `auto` venues to `nextDwell`.** It stops the updates and clears the candidate when an accurate fix is more than `FENCE_RADIUS_M` from every `auto` venue, or when `now − lastNearAt > 2 h` (`lastNearAt` is set when updates start and on every fix within 50 m of an `auto` venue).
   - Both tasks use the promise chain from (b), await their own work, and await `authStateReady()` before using Firestore. If no user is signed in, both tasks stop.
   - `signOutUser()` (`src/services/authService.ts`) calls `TaskManager.unregisterAllTasksAsync()` and `cancelScheduledNotificationAsync('morning-after')`, removes the `barhop.visit*` keys, and sets `users/{uid}.expoPushToken` to null before `signOut`, so the next account on the phone inherits none of it.
   - shortcut: the dwell is asserted by the client, so spoofed GPS can fake it. Add server plausibility checks if rankings get gamed.
   - shortcut: Android throttles background fixes, so a short stay can be missed, and a visit lands 15–60 min after arrival. A foreground service can only start while the app is open, so it can't help from the fence task; Check in covers this.
7. **Ask by selling Wrapped.** `src/components/WrappedLocationSheet.tsx` is shown once (`barhop.wrappedAsked`): the first time the map opens, and from Profile → Your Wrapped.
   - The copy is the Play prominent disclosure. It contains "location" and "when the app is closed", names both uses (automatic nights for Wrapped and unlocking photo posts), and appears before the system prompt.
   - **Turn on:** precise foreground permission (as in `checkIn`), then `requestBackgroundPermissionsAsync` (Android 11+ opens Settings). When the user returns, `registerFences`. Automatic nights shows as on only with precise and background permission.
   - **Not now:** the user uses Check in.
   - `getBackgroundPermissionsAsync` throws when the manifest lacks `ACCESS_BACKGROUND_LOCATION` (the fallback build). One try/catch around it hides this sheet and the Profile row and skips tracking.
   - Correct the "never in the background" promises: the copy in `LocationScreen.tsx` L17, and the comments in `useLiveLocationTracking.ts` L24-29 and `types.ts` L514-517.

### C. Memory Map
8. **`src/services/memoryService.ts`**
   - **`postMemory`:**
     - Export `readAsBlob` (with its zero-byte guard) and a width-parameterised `prepareAvatar` from `src/services/avatarService.ts`, and reuse them: resize to 1080, JPEG 0.8.
     - Flushes the visit queue first, because the create rule needs the visit to exist.
     - `uploadBytes` for both images, then `setDoc` with `ownerName` and `ownerPhoto` from `snapshotOf(profile)` (`friendService.ts`).
   - **Listeners** (query shapes under Rules): public with `orderBy createdAt` and `limit`; friends with one query per friend, never `in`; squad, mine and linked (one query per visibility). Owners in `blockedUids` are filtered out on the client.
     - shortcut: one query per friend each time the map opens. Move to a feed built on the server if friend lists grow.
   - **`setVisibility`:** copies the file to the new path, updates the doc, then deletes the old file, in that order.
9. **`src/screens/CaptureScreen.tsx`** (root stack in `AppNavigator.tsx`).
   - `CameraView` takes the back shot, flips `facing`, and waits for `onCameraReady` before the front shot. Android fires it again after a flip; iOS needs a short delay.
   - Uses `useCameraPermissions()`. When `canAskAgain` is false it shows the Open Settings alert (so does Scan in step 14). It unmounts the camera when the screen loses focus, since only one preview can be active at a time.
   - After the front shot, ask "Just me" or "With my crew" (`ChipSelect`) and store it as `people: 'solo' | 'crew'`. Wrapped's solo and crew photo pages are built from it (decided 2026-12-01).
   - The visibility picker is `ChipSelect` (`src/components/form/`). Squad visibility uses the active squad from `SquadContext`.
   - No retake: Cancel discards both shots. A failed upload keeps both shots and offers Retry, so poor signal in a bar never loses a photo.
10. **Memory map in `src/screens/ItineraryScreen.tsx`.**
    - Memory markers go after the polyline (L269-279): one pin per venue at its coordinates from `barhop.visitFences.v1`, showing the newest photo's thumbnail. A memory whose venue isn't listed gets no pin.
    - The itinerary stops and polyline become a toggle in `mapHeader`, next to the plan pill.
    - One FAB at the bottom right of the map reads only local visits (`visitsTonight()`): **Check in** when there is no visit tonight, **a countdown** while the newest check-in is younger than 15 min, **Camera** otherwise. A tap takes one High fix: a venue within 50 m whose visit passes `isVisitVerified` opens the camera; otherwise the check-in picker opens.
    - `src/components/VenueMemoriesSheet.tsx`, styled like `VenueDetailsSheet`, has the tabs Public / Friends / Squad / Mine / Linked. Mine shows **Share bundle** when you have two or more non-private photos there tonight (StoryScreen `{kind: 'bundle', id: '{venueKey}_{nightKey}'}`).
    - Tapping a photo opens a full-screen viewer: Report and Block on other people's photos; the heart and Add friend only on other people's **public** photos (the only ones that can be liked or friended); Share only on your own non-private photos.
11. **Likes, report and block.**
    - **Like:** a `writeBatch` that creates `likes/{uid}` and sets `likeCount: increment(1)`. Unlike does the reverse. Only public, non-hidden photos can be liked, and never your own.
    - **Report:** writes `reports/{memoryId}_{uid}`. `countReports` (see Cloud functions) hides the photo once 3 different users have reported it, and public queries filter `hidden == false`.
    - **Your review:** a couple of times a week, open `memories` where `hidden == true` in the Firebase console. To reverse a wrong hide, delete that photo's `reports/{memoryId}_*` docs and set `hidden: false`, so the count starts again. **To remove a bad photo for good, delete its `{id}_back.jpg` and `{id}_front.jpg` in Console → Storage → `memories/{uid}/{visibility}/`, then the doc:** deleting only the doc leaves the image online at its link.
    - **Block:** an `arrayUnion` into `blockedUids`, plus `removeFriendship` (`src/services/friendService.ts`) when you are friends, which revokes their friend-level reads at once. It hides that owner's photos and leaderboard rows from you, `FriendsContext` drops their pending requests, and the friendships rule refuses new ones.
12. **Leaderboard.** `src/screens/LeaderboardScreen.tsx` (root stack, opened from the map header) has the tabs Venues and Users. It reads `leaderboard/venues` and `leaderboard/users`, written by `publishLeaderboard`. Venue names come from the local venue list, and a row whose venue isn't listed is skipped.
13. **Didit and add friend.**
    - `diditSession` and `diditWebhook` (see Cloud functions). The callable is called through `httpsCallable(functions, …)`, the same way as `voucherService.ts`, and the app opens the returned URL with `expo-web-browser`.
    - **Add friend** shows only when both people have a `verifiedUsers` doc. "Verify to connect" shows only when **you** are unverified; when only the owner is, there is no button. `diditSession` returns early if `verifiedUsers/{uid}` already exists.
    - Move the transaction out of `sendFriendRequest` (`friendService.ts`) so it can also be called with a uid. The code path sends `viaCode`. The photo path sends no code, so the rule requires both users to be verified.
    - `FriendsContext`'s snapshot effect (L161-173) writes my snapshot, push token included, only to friendships that are accepted or that I requested (`f.status === 'accepted' || f.requestedBy === user.uid`). Today it also fills requests from strangers, which the photo path would open to any verified user.
14. **Link my night.** `src/screens/NightLinkScreen.tsx`:
    - "Show my QR" creates `nightInvites/{Crypto.randomUUID()}` with `nightKey: nightKeyOf(now)` and shows `barhop://night/{token}` with `react-native-qrcode-svg`.
    - "Scan" uses `CameraView` `onBarcodeScanned` with `barcodeTypes: ['qr']` and refuses an invite whose `nightKey` isn't `nightKeyOf(now)`. One `writeBatch` creates `nightLinks/{pairId}_{nightKey}` and deletes the invite, so a photographed or forwarded QR can't link a third person.
    - Either person can Unlink, which deletes the link and ends access at once.
    - `barhop://night/` links are parsed next to `inviteCodeFrom()` in `src/context/FriendsContext.tsx`.

### D. Cards and sharing
15. **`src/components/ShareCard.tsx`**, the single 9:16 frame.
    - It has a themed background, the content, and a footer with `BarHopLogo` and "Get BarHop on Google Play". `BarHopLogo` gets an optional `onDark` prop, because the card's theme picks the logo, not the app's.
    - It sets `collapsable={false}`. Slides use the RN `Image` (as `Avatar` does), and Share is enabled once every image has fired `onLoad` **or `onError`**; a failed image shows the slide's empty state, so one dead link can't block sharing.
    - A card never contains a `MapView`, because view-shot can't capture maps on Android.
16. **`src/screens/StoryScreen.tsx`** (root stack, full screen).
    - Params: `{kind: 'photo' | 'bundle' | 'night' | 'month' | 'year', id}`. The user taps to advance, and each slide has a Share button.
    - Share calls `captureRef(ref, {format: 'png', width: 1080, height: 1920, result: 'tmpfile'})`, then `Sharing.shareAsync(uri, {mimeType: 'image/png'})`.
    - What each kind shows:
      - a photo is one slide, and only your own non-private memory opens;
      - a bundle is a 2x2 collage of **your own** non-private photos at that venue that night;
      - the morning-after card is one slide;
      - month and year, in order: nights, top venues, top photo (an empty state when null), crew, deep stats (free users see a locked slide that opens `ProUpsellModal`), then for the year the persona and percentiles (percentiles hidden when null), and a summary.
    - **Private photos, and other people's photos, never appear on a card.**
    - Pro controls on this screen: the theme picker, gated on `isPro`. Free users who tap it get `ProUpsellModal`. Pro also sees the cards without the footer in the app; a share puts it back for the capture. `PRO_FEATURES` (`PaywallScreen`) gets one line: "Wrapped deep stats and card themes".

### E. Wrapped
17. **Morning-after card** (`src/services/recapService.ts`, opened by `StoryScreen` kind `night`):
    - first `await flushVisitQueue()`, capped at 8 s, as `postMemory` does, so a visit queued offline last night shows;
    - your visits for the night (equality on `ownerId` and `nightKey`), ordered by `arrivedAt`, and your non-private photos from that night;
    - the crew, following (d), up to 5 people, names and avatars only. **A card that lists a sensitive venue (the `sensitive` flag in `barhop.visitFences.v1`) shows no crew at all**, so sharing it can never place a friend at an LGBTQ+ or adult venue;
    - items in `recapHidden` removed. A night that is fully hidden has no card, no badge and no notification.
18. **`cloud-functions/publishWrapped.js`.** See Cloud functions.
19. **Profile.** A new "Your Wrapped" section goes between the identity block (`ProfileScreen.tsx` L313) and Subscription (L315).
    - **Rows:** last night; the latest month; the year (from 1 to 8 December, from 2027 on, this row says "drops 9 Dec"); Automatic nights on/off, which opens the sheet from step 7; "Hidden from recaps", which lists hidden items so they can be unhidden.
    - **Empty state:** "Check in or turn on automatic nights to start your Wrapped".
    - **Settings toggles** reuse the switch at L414-430: Morning-after recap (stored on the device), and Monthly Wrapped and Annual Wrapped (`users/{uid}.notify`, saved with `updateProfile`).
    - **`src/hooks/useRecaps.ts`:**
      - Flushes the visit queue, then reads `wrapped/{uid}_{lastMonth}`, `wrapped/{uid}_{year}` and your recent visits once per foreground. The module-level cache is keyed by uid and cleared when the uid changes, as `MainTabs` does with `tasteStore.start(uid)`.
      - Compares them with `barhop.recapSeen.v1`. `MainTabs` sets `tabBarBadge` on ProfileTab (L151-155), and the section's rows show a dot. Opening a recap saves its id as seen.
    - The DEV-only section (L519-540) gets "Preview sample Wrapped", which shows a sample monthly and annual doc.
20. **Hide.** "Hide this venue" and "Hide this night" appear on the morning-after card and on the Wrapped venue slides. They `arrayUnion` into `recapHidden`, then refresh the fence candidates and re-register the fences.
    - The viewer drops hidden items from a Wrapped that was already built, including a top photo from a hidden venue or night, and drops crew members who are no longer in `useFriends().friends`.
    - shortcut: a built doc keeps its old counts, and crew from a night hidden later, until the next rebuild (the 9th covers the first week). Add a rebuild callable for the owner if users ask for it.

### F. Road routes on the itinerary (step 21, added 2026-11-29)

Goal: plan lines follow streets and leg labels show real travel times. Today's dashed straight line and estimate become the fallback.

**Provider and where it runs**
- **OpenRouteService** (HeiGIT Standard plan, €0, 2,000 directions per rolling 24 h counted from the first request, 40/min; HeiGIT sells no paid tier). Why: of the researched options, it is the only one that is free, allows commercial use, allows caching (re-use is encouraged) and has no clause about which map shows its routes.
- **Not Google.** Why:
  - react-native-maps-directions calls the legacy Directions API (legacy since Mar 2025, last release 2022) and puts the key in the app.
  - The Routes API terms bar caching durations, cap cached polylines at 30 days and ban Google routes on non-Google maps.
- **Not Mapbox, the OSRM demo or GraphHopper free.** Why: Mapbox bans caching Directions results, GraphHopper Free is non-commercial, and the OSRM demo has no SLA, can be withdrawn at any time and must not sit behind a paywall (Pro).
- **Map provider today.** No iOS build ships: `app.json` has no iOS bundle ID or keys, and `eas.json` submits Android only. `MapView` sets no `provider`, so Android draws Google Maps and any future iOS build would draw Apple Maps. Why it matters: ORS lines are allowed on both, so no `PROVIDER_GOOGLE` work is needed.
- **Firebase callable plus a shared Firestore cache; the app never calls ORS directly.** Why: ORS forbids client-side keys. The cache makes ORS calls scale with distinct venue pairs, not users × squad members × renders.
- **Check route quality before building.** Route 3–4 real Rosebank/Parkhurst/Melville venue pairs through ORS (free) and compare them with Google Maps. If walks look wrong, swap to Google Routes Essentials inside the same function:
  - first restrict **every** API key in Console → APIs & Services → Credentials (the `app.json` Maps key, the Firebase web key and the `google-services.json` key all ship in the APK), because enabling Routes opens it to any key without API restrictions;
  - a server-only key limited to the Routes API, with a ~320/day quota;
  - a 30-day `fetchedAt` expiry;
  - estimate minutes instead of cached durations;
  - the WALK beta notice;
  - `PROVIDER_GOOGLE` before any iOS build.

**Data flow**
1. Legs are the consecutive pairs of `stops`, the same pairs `TransitRow` already uses (`ItineraryScreen.tsx:350-352`). Why: today's Polyline joins `mappedStops`, so a stop without coords makes the map and the list disagree.
2. Request a leg only when both stops have `coords.source === 'venue'`. Why: a road route to a made-up `dummy` point is meaningless, and the planned `places` source would be Google Places lat/lng, which Google lets you keep for 30 days only (Service Specific Terms §15.3), while this cache never expires.
3. Mode is `drive` for every leg while the **Show driving routes** toggle is on (your decision, 2026-11-29). Otherwise it is `estimateTravel(from, to).mode` (walk if straight line × 1.3 ≤ 1.4 km, else drive). It maps to ORS `foot-walking` / `driving-car`. Why: it reuses the existing rule, and because the cache key includes the mode, switching the toggle fetches each leg's other mode only once.
4. The app calls `getItineraryRoute({legs: [{from, to, mode}]})` (≤ 4 legs) and gets back `{legs: [{path, durationSec} | null]}` in the same order. Why coords and not venue IDs: the stop already carries its coords, and stub venues have no `venues/{id}` doc (`districtService.ts:36`).
5. The function reads the `routeLegs/{sha1(mode, fromLat, fromLng, toLat, toLng)}` docs (coords rounded to 5 dp) in one `getAll` call. Why this key:
   - it is directional, because of one-way streets;
   - it is derived from the coords themselves, so bad client coords can only fill their own key, never another pair's;
   - it is hashed, so the shared cache keeps no Foursquare coordinates (Foursquare's acceptable-use policy bars storing its data to build a location database or mixing it with share-alike data, and ORS results are CC-BY-SA);
   - no uid is stored.
6. On a miss:
   - call `POST https://api.heigit.org/openrouteservice/v2/directions/{profile}/geojson` (the old `api.openrouteservice.org` host now answers 410) with header `Authorization: ORS_API_KEY`, body `{coordinates: [[fromLng, fromLat], [toLng, toLat]], instructions: false}` and an 8 s timeout;
   - run that fetch through a module-level map of in-flight keys, so simultaneous misses on one instance share one ORS call;
   - read `features[0].geometry.coordinates` (swap each pair to `{latitude, longitude}`) and `features[0].properties.summary.duration ?? 0` (ORS can drop zero values, and Firestore rejects `undefined`);
   - store `{path, durationSec, fetchedAt}`.
7. Cache lifetime: indefinite. Why: ORS encourages re-use and sets no expiry, and a stop's coords never change after it is added.
8. What the map draws for each leg:
   - with a road route: a solid `Polyline` along `path`;
   - without one (offline, error, 403/429, non-`venue` coords): today's dashed straight line;
   - with missing coords: no line.

**Files**
- `src/utils/geo.ts`:
  - replace the out-of-date header, which still recommends react-native-maps-directions;
  - `estimateTravel(a, b, opts?: {mode?, routedSec?})`:
    - `opts.mode` overrides the distance rule (the toggle);
    - when `routedSec` is given, walk minutes = `max(1, round(routedSec / 60))` and drive minutes = `round(routedSec / 60) + 3`, the estimate's own +3 pad, so routed and fallback labels for one leg stay close;
    - the label text stays the same, and `slate.ts:135` passes no options and doesn't change.
- `src/services/routeService.ts` (new, ~25 lines):
  - `legKey(a, b, mode)`, a local lookup key;
  - `fetchRoadLegs(legs)` over `httpsCallable(functions, 'getItineraryRoute')`. It never throws and returns nulls on any error, like `voucherService.ts:55-78`.
- `src/screens/ItineraryScreen.tsx`:
  - A **Show driving routes** switch in `mapHeader`, next to the plan-layer toggle, remembered on the device (`barhop.routeDriveAll`). When it is on, every leg requests `drive` and shows a drive label. When it is off, today's rule applies.
  - `roads` state, keyed by `legKey` and merged as results arrive. The fetch effect depends only on the joined leg-key string (never on `roads`, or a failed leg re-requests in a loop) and is skipped when that string is empty.
  - One `Polyline` per leg replaces lines 269-279, keyed `${index}:${legKey}`; road lines add `:road` so they remount. Why: in react-native-maps 1.20.1 on Android, `MapPolyline.applyPattern` returns early on a null pattern, so clearing `lineDashPattern` in place leaves the dashes.
  - `TransitRow` gets `road` and `driveAll` props and calls `estimateTravel(from.coords, to.coords, {mode: driveAll ? 'drive' : undefined, routedSec: road?.durationSec})` (line 438).
  - While any leg has a road result, show HeiGIT's credit "© openrouteservice by HeiGIT | Data from OpenStreetMap" (OpenStreetMap linked to openstreetmap.org/copyright) as one caption at the top of the stop list, which stays visible when the plan layer is hidden and the `TransitRow` labels still show ORS times. Why: ORS results are CC-BY-SA 4.0 and HeiGIT allows the credit "elsewhere"; in the map's bottom-left it would sit on Google's logo, which must not be obscured or mixed with other sources.
- `cloud-functions/getItineraryRoute.js` (new, ~100 lines):
  - Pattern: `onCall({secrets: [ORS_API_KEY]})` with `defineSecret` (as in `refreshDistrictVenues.js:80`), `HttpsError("unauthenticated")` (as in `redeemVoucher.js:39-45`), the global `fetch`, Node's `crypto` for the key hash, and `exports._pure = {cacheKey, parseLegs, parseRoute}`.
  - Input validation (the client is untrusted):
    - 1–4 legs;
    - mode `walk|drive`;
    - finite lat/lng inside South Africa (lat −35..−22, lng 16..33);
    - each leg ≤ 0.3° apart on each axis.
  - Only venue coords are sent to ORS; its terms ban personal data.
- Webapp `functions/getItineraryRoute.js` (a copy) plus one export line in the "CONSUMER APP (mobile) FUNCTIONS" block of `functions/index.js`. Deploy only this function, per the repo's deploy rule: `firebase deploy --only functions:getItineraryRoute`.
- **Secret:** a free HeiGIT key, set with `firebase functions:secrets:set ORS_API_KEY` in `C:/Users/humai/BarHop-Creator-WebApp/barhop-creator-webapp/` **before** the copy lands there. Otherwise every deploy from that codebase fails (`functions/index.js:36-42`).
- **Rules: none.** Why:
  - Clients never touch `routeLegs`: Firestore denies by default, and the Admin SDK bypasses rules.
- **Docs:** the routing note at `README.md:152-154`, `DEPLOYMENT-READINESS.md:47`, and `DEPLOYMENT-READINESS.md` rows in §6.1 (`routeLegs`) and §6.2 (the new function file).
- **No new packages:** GeoJSON returns plain coordinate pairs, so no decoder and no react-native-maps-directions; `crypto` is built in. No `app.json` or native change, so the current dev client works.
- **Reused:** `estimateTravel` (mode rule and fallback labels), `functions` from `src/firebase/config.ts`, and the stubs in `check-functions.js`.
- **Untouched:**
  - `src/deck/slate.ts:135` (the deck chip stays a quick synchronous estimate);
  - every `haversineKm` caller;
  - `useDeckSession`;
  - the Uber/Maps buttons, since those apps already route on roads.

**Labels, squads, cost guard**
- **Labels:** real ORS minutes (drives keep the +3) when the leg has a road route, otherwise the estimate. The `🚶/🚗 N min` text stays the same.
- **Squads:**
  - Live-location writes (~every 15 s per member) and snapshot re-renders don't change the leg-key string, so they trigger no calls.
  - Each member's device makes one callable per plan change. The snapshot reaches every member within a second, so their calls miss the cache together; the in-flight map folds them into one ORS call on a warm instance, so ORS calls track new venue pairs, not squad size.
- **No cap of our own:** ORS refuses requests past its free quota (403, or 429 past 40/min); the function treats that as a miss (dashed line, estimate) and logs a `logger.warn`. At launch load the cache keeps ORS to tens of calls a day.
- **Expected spend: $0.** The research estimated ~2.6k–26k leg lookups a month; with the cache that becomes about one ORS call per distinct venue pair, and Firebase stays in its free tier.
- **Memory Map:** the leg Polylines sit in the plan layer with the stop pins, so the layer toggle hides them; the credit stays with the stop list.

**Test (same style as the repo: plain Node, Firebase stubbed)**
- Extend `scripts/admin/check-functions.js`. Stub `firebase-functions/v2/https` (`onCall: (o, fn) => fn`, `HttpsError: Error`) and assert on `_pure`:
  - `cacheKey` is a hex hash with no coordinates in it, equal for coords that round to the same 5 dp, and different for A→B vs B→A and walk vs drive;
  - `parseLegs` rejects 0 and 5 legs, a string coord, a London point, a leg over 0.3° and mode `bike`, and accepts a Rosebank→Parkhurst leg;
  - `parseRoute` turns coordinates `[[28.041, -26.145]]` into path `[{latitude: -26.145, longitude: 28.041}]` (a lng/lat mix-up would draw the route in the Atlantic) and an empty `summary` into `durationSec: 0`.
- In the deck-sim run, which already compiles `src/utils/geo.ts`: `estimateTravel` on a 300 m leg with `{mode: 'drive'}` returns a drive, and with `routedSec: 300` it gives a 5 min walk or an 8 min drive.
- Run `node scripts/admin/check-functions.js`. It exits non-zero on any failed assert.

**Manual check (Android dev client)**
1. Before the function is deployed, open the tab. Every leg stays dashed with estimate labels and nothing crashes; the `not-found` error takes the same null path as offline and 429.
2. After deploying, build a squad plan with 3 real-coord venues in Rosebank, Parkhurst and Melville. Solid lines follow the streets, the labels change, and `routeLegs` docs appear.
3. Open the plan on a second member's phone and relaunch the first. The lines are the same and no `ors fetch` log line appears. Then add a stop while both phones show the tab: at most one ORS call per function instance.
4. Keep the tab focused for 2 min with location on: no new `getItineraryRoute` invocations appear in the logs. Add a venue without lat/lng: its leg stays dashed and writes no `routeLegs` doc.
5. Turn on Show driving routes. Every leg redraws as a car route with a drive label, and ORS is called only for legs that haven't been fetched as drives before. Turn it off: the walks come back from the cache with no new calls.

**Shortcuts and known limits**
- shortcut: walk or drive is picked from straight-line distance, so a walk the roads make much longer stays a walk (the Show driving routes toggle is the user's way out), re-request as drive when a walk leg's `durationSec` > 1,080 if users notice.
- shortcut: cached legs never refresh, add a `fetchedAt` age check if OpenStreetMap fixes need to show (30 days is mandatory if we move to Google).
- shortcut: failed or unroutable legs aren't cached, so they ask ORS again on each plan change, cache failures if the `ors fetch` logs show repeats.
- shortcut: simultaneous misses are shared only inside one warm instance, so a cold start can still cost one ORS call per member, add a Firestore lease if the logs show one call per squad member.
- shortcut: a leg whose call failed (offline, cold error) stays dashed until the plan changes or the app restarts, retry on tab focus if users report stuck dashes.
- shortcut: a 4-leg limit (Pro allows 5 stops), so a longer plan falls back to all-dashed lines, raise it when Elite (unlimited) ships.
- shortcut: the map still fits to the pins only, add road paths to `fitToCoordinates` if a detour runs off-screen.
- Unverified: ORS route quality in Johannesburg. The host is settled: HeiGIT shut `api.openrouteservice.org` down in early Nov 2026 (it answers 410) and maps `/v2/directions` to `api.heigit.org/openrouteservice/v2/directions`, which openrouteservice-py now uses; openrouteservice-js still defaults to the dead host.

## Rules and indexes
- Edit `firestore.rules`, the one live ruleset. Each time, copy it to the webapp, run `check-rules.js`, then `firebase deploy --only firestore:rules`. It ships in two parts: part 1 (step 4) is everything except the new friendships-create clause; part 2 adds that clause (Release checklist 4).
- A missing block fails silently, so every new collection gets one.
- Helpers: `inSquad(squadId)` at the top level replaces the nested `isSquadMember()`, and the messages block calls it too (the existing chat checks cover the swap); `linked(ownerId, nightKey)`: `exists(nightLinks/{friendshipId(me, owner)}_{nightKey})`.

| Collection | Read | Write |
|---|---|---|
| `visits` | get: `id.split('_')[0] == uid` (also works on a missing doc); list: `ownerId == uid` | create: id = `uid_venueKey_nightKey`; `hasOnly` the 8 fields; `source` is `dwell` or `checkin`; a dwell needs `verifiedAt ≥ arrivedAt + 15 min`; `verifiedAt` in (now − 7 d, now + 5 min]; `nightKey` format; strings ≤ 128. update, delete: never |
| `memories` | the owner; public with `hidden == false`; friends with `isAcceptedFriend`; squad with `inSquad`; non-private with `linked` | create: the owner; valid fields; URLs in this bucket under `memories%2F{uid}%2F`; `ownerPhoto` null, this bucket's `avatars%2F{uid}.jpg` URL or a `https://lh3.googleusercontent.com/` URL; squad visibility needs `inSquad(squadId)`; `likeCount == 0`; `hidden == false`; `people` absent or `solo`/`crew`; `createdAt == request.time`; `visits/{uid}_{venueKey}_{nightKey}` exists with `arrivedAt ≤ now − 15 min`. update: the owner changes only `visibility`, the URLs or `squadId`, with the create checks rerun on them; or `likeCount` +1 when `likes/{me}` is absent before and present after (`existsAfter`), −1 the reverse. Clients never change `hidden`. delete: the owner |
| `memories/*/likes/{uid}` | your own | create or delete your own, together with the ±1; public, non-hidden photos only; never your own photo |
| `nightInvites` | get: signed in | create: the owner, with `expiresAt ≤ now + 10 min`; delete: the owner, or the scanner in the batch that creates the link (`getAfter` of that link carries this token); list, update: never |
| `nightLinks` | the two participants | create: the invite named by `token` (read with `get`) hasn't expired, its owner is the other user, its `nightKey` matches, the id matches, and the same batch deletes it (`!existsAfter`); delete: either participant; update: never |
| `verifiedUsers` | get: signed in | never |
| `reports` | never | create: the id matches, `hasOnly`, `reason` ≤ 200 |
| `leaderboard` | signed in | never |
| `wrapped` | get: `id.split('_')[0] == uid` | never |
| `friendCodes` | **get only** (listing closed) | unchanged |
| `friendships` create (part 2) | unchanged | also requires `viaCode` to map to the other user in `friendCodes`, **or** both users in `verifiedUsers`; and the caller isn't in the other user's `blockedUids` |

- **Queries the rules can prove:** public `visibility == 'public' && hidden == false`, optionally with `venueKey`; friends `ownerId == f && visibility == 'friends'` (an `in` over friends is denied by design); squad `squadId == s && visibility == 'squad'`; mine `ownerId == me`; linked `ownerId == o && nightKey == n && visibility == 'friends'`, plus the same for `'squad'`; visits `ownerId == me && nightKey == n`; links `users array-contains me`.
- **Storage** (`storage.rules.example`, keeping the `avatars` block). For `memories/{uid}/{visibility}/{file}`:
  - create and delete, never update (a posted image can't be swapped behind its link; a failed upload leaves no file, so Retry still works): only by `uid`; `visibility` must be one of the four values; under 5 MB; `image/jpeg`;
  - `allow get`, never `read`: in rules v2 `read` also grants `list`, and listing `memories/{uid}/friends/` would hand out every friends photo. `private` files: the owner only; other files: any signed-in user. Switch the `avatars` block to `allow get` too. The app never lists Storage.
  - Download URLs carry a token and bypass Storage rules. Privacy therefore depends on who can read the memory doc, and `setVisibility` deletes the old file so the old URL stops working.
  - shortcut: friend and squad files can be fetched by any signed-in user who has their path. Move to signed URLs if that matters.
- **Indexes** (`firestore.indexes.json`; keep every existing entry, because an index deploy replaces the whole set):
  - `memories`: `(visibility, hidden, venueKey, createdAt ↓)`, `(visibility, hidden, createdAt ↓)`, `(ownerId, visibility, createdAt ↓)`, `(squadId, visibility, createdAt ↓)`, `(ownerId, createdAt ↓)`, `(ownerId, nightKey)` (Wrapped's own photos for a period, `ownPeriodPhotos`; already in the file).
  - A TTL override on `nightInvites.expiresAt` (`ttl: true`, `indexes: []`).
  - Equality-only visit queries, and the functions' range queries on `nightKey` and `createdAt`, use the automatic single-field indexes.

## Cloud functions
- **Where they live and how they deploy:** write them in `cloud-functions/` and copy them to the webapp's `functions/` with the `/* eslint-disable max-len, valid-jsdoc, require-jsdoc */` header. Export them from `index.js` and deploy each one with `--only functions:<name>`. All use the v2 API in the default region, `us-central1`.
- **`publishWrapped`:** `onSchedule({schedule: '0 10 1,9 * *', timeZone: 'Africa/Johannesburg', timeoutSeconds: 540, memory: '512MiB', retryCount: 0})`.
  - **Which periods (`_pure.periodsFor(now)`):** on the 1st, last month with push; on the 9th, last month again with push off, plus on 9 December from 2027 the year (nights from 1 Jan to 8 Dec). The 9th because a visit can wait up to 7 days in a phone's offline queue with push. On any other date it exits before reading anything.
  - **What it reads:** `visits` and `memories` with `nightKey` in the period (a single-field range); the `users` docs of everyone with visits, through `getAll` in chunks of 100, for `recapHidden`, `notify` and `expoPushToken`; the `friendships` docs of pairs who were at the same venue on the same night, through `getAll`. It **never reads `swipedVenues` or `itineraries`.**
  - **`_pure.buildWrapped()`:**
    - **Dropped first:** visits where `nightKey !== nightKeyOf(arrivedAt)`, and hidden venues and nights, both from the owner's stats and from other people's crews.
    - nights = the number of distinct nightKeys; top venues = ranked by nights; top photo = **the owner's** most-liked public, non-hidden photo;
    - crew = accepted friends with a visit at the same venue on the same night, counting only nights that start after the friendship's `acceptedAt` (`nightStartMs`; a missing `acceptedAt`, on friendships accepted before this release, counts as 0). Both accept paths in `friendService.ts` set `acceptedAt: serverTimestamp()`, and the friendships update rule pins it to `request.time` on accept and freezes it afterwards; `createdAt` is the request time and either side can rewrite it, ordered by shared nights, with names and avatars from the friendship's `profiles`;
    - the `deep` stats. Arrival times are measured from the night's start (`arrivedAt − nightStartMs(nightKey)`), so 01:30 is later than 23:30, and the weekday comes from the `nightKey`.
  - **Persona** (annual only; the first matching rule wins):
    1. Regular: the top venue has 50% or more of the nights, with at least 4 nights.
    2. Explorer: 6 or more venues, and distinct venues make up at least 60% of visits.
    3. Night Owl: 50% or more of arrivals at 23:00 or later on the night clock (18 h or more after the 05:00 night start).
    4. Squad Captain: 50% or more of nights with a squad.
    5. Otherwise, Good-Timer.
  - **Percentile:** one `percentileRank()`, the share of the year's active users with strictly fewer nights (and the same for distinct venues). It is `null` when there are fewer than 30 active users, so small groups never reveal each other's counts.
  - **Writes and pushes:** it writes `wrapped/{uid}_{period}` with `set()`, then, in a push run, sends the pushes (see Notifications). On 1 December from 2027, the monthly push text adds the annual teaser.
    - `nightKeyOf` and `nightStartMs` come from `require('./publishVenuePopularity')._pure`, so the server also has just one night function.
    - It exports `runWrapped(db, period, {push})` for `functions/scripts/forceWrapped.js <period>`, which copies the `forceDistrictRefresh.js` pattern with push off by default. The 2027 guard sits in `periodsFor`, so the force script can still build a test annual.
  - **Cost:** reads grow with the number of visits: two monthly runs of a few thousand reads and an annual run of tens of thousands, which costs cents. It is the fourth Cloud Scheduler job, one more than the 3 free ones (about $0.10 a month).
- **`publishLeaderboard`:** `onSchedule('every 60 minutes', Africa/Johannesburg)`. It reads the `memories` created since the start of the week, keeps public non-hidden ones, sums `likeCount` by `venueKey` and by `ownerId`, and overwrites `leaderboard/venues` (`{key, likes}` rows) and `leaderboard/users` (names and photos from the memory's copied fields, which the rules restrict), each with `weekKey` from `_pure.weekKeyOf(nightKey)`.
- **`countReports`:** `onDocumentCreated('reports/{id}')`. It reads the report's `memoryId` field (the trigger's `{id}` is the report id, `{memoryId}_{uid}`), counts that memory's reports with `count()`, and sets `memories/{memoryId}.hidden = true` once there are 3. It logs each hide.
- **`diditSession`** (`onCall`) and **`diditWebhook`** (`onRequest`):
  - The keys are `defineSecret('DIDIT_API_KEY')` and `defineSecret('DIDIT_WEBHOOK_SECRET')`. The session carries the caller's uid.
  - The webhook follows `paystackWebhookHandler` (`index.js` L638): POST only; an HMAC over `req.rawBody`, compared with `crypto.timingSafeEqual`, and 401 if it doesn't match. Didit's webhook reference (read 2026-11-29): `X-Signature` is HMAC-SHA256 of the raw body, and `X-Timestamp` must be within 300 s. Confirm both on the sandbox.
  - Didit posts `status.updated` on every status change. Only `Approved` writes, setting `verifiedUsers/{uid}` to `{verifiedAt}`; every other status gets a 200 and no write, so a later failed session can't remove a valid approval. The status map lives in `_pure`.
  - After `Approved` or `Declined`, it deletes the Didit session (`DELETE /v3/session/{id}/delete/`, path per Didit's API reference), so ID images and face scans don't stay at Didit. Didit's retention is also set to its 1-month minimum. It logs the status, never the body. Nothing biometric is kept (decided 2026-11-29).
- **`getItineraryRoute`** (`onCall`): see F (step 21).

## Notifications
- **Channel:** add `recaps` next to `matches` and `chat` in `registerForPushNotifications` (`src/services/pushService.ts` L43-54).
- **Morning-after (local):** `scheduleNotificationAsync` with `identifier: 'morning-after'`, `data: {type: 'night', nightKey}` and `trigger: {type: DATE, date: 11:00 SAST on the day after the night, channelId: 'recaps'}`.
  - It is scheduled from `recordVisit`. Scheduling inside the background task is unverified, so it is scheduled again on the next foreground. The same identifier replaces any pending one, and Android silently drops a date that is already past.
  - It is skipped when the device opt-out is set or the night is hidden. Turning the toggle off, or signing out, cancels it.
  - Delivery is inexact (the app has no `SCHEDULE_EXACT_ALARM`), which is fine for "around 11:00".
- **Monthly, teaser and annual (server):** `publishWrapped` POSTs to `https://exp.host/--/api/v2/push/send` using Node's `fetch`, in chunks of 100.
  - Each push goes to the owner of a doc written in a push run, only if they have a token and `notify.<kind> !== false`. Tickets that return `DeviceNotRegistered` are logged.
  - shortcut: receipts aren't polled. Add polling if delivery looks unreliable.
  - Expo's enhanced push security must stay **off**, because the existing senders in the app rely on that.
- **Taps:** `Notifications.useLastNotificationResponse()` in `MainTabs` opens `StoryScreen` for the right kind (`night`, `month` or `year`). Each response is handled once, on both cold and warm starts.
- **Badge:** see step 19. It never writes to `wrapped`.

## Tests
- **`scripts/deck-sim`** (`TZ=Africa/Johannesburg npx tsc -p scripts/deck-sim && node .deck-sim/scripts/deck-sim/run.js`): add `../../src/utils/visits.ts` to `scripts/deck-sim/tsconfig.json` and a `visits` section. `nightKeyOf` stays covered by the existing `scenarios.ts` checks. The `estimateTravel` checks from F go in the same run.
  - `isVisitVerified`: 14:59 min, or 51 m away, gives false; 15:00 min at 50 m gives true.
  - `nextDwell`: a 15-min dwell 20 m from an `auto: false` venue and 120 m from an `auto` one records nothing; jitter between bars 10–30 m apart keeps the candidate; two fixes 15 min apart make the visit due; a fix 60 m away resets the dwell; a fix with 80 m accuracy is ignored.
  - `needsRecentre`: a fix 400 m from the centre of a 300 m ring needs one.
- **`scripts/admin/check-functions.js`** (offline). It requires `publishWrapped.js`, `publishLeaderboard.js` and the Didit status map, with the existing stubs. Using a fake user and a friend, it checks:
  - the monthly doc's nights, top venue and crew (only a friend at the same venue and night, and only after the friendship began);
  - the top photo is the owner's own and never private (a friend's more-liked photo never becomes yours);
  - a hidden night and a hidden venue are left out of your own stats and out of the friend's crew;
  - the persona order, with arrivals at 00:30 and 01:30 counting as Night Owl and as later than 23:30;
  - percentiles are `null` below 30 users; with 30 users holding 1 to 30 nights, the top user gets 29/30 and tied users get the same value;
  - `periodsFor`: the 1st pushes last month, the 9th rebuilds it with push off, and 9 December 2026 builds no annual;
  - only Didit `Approved` writes `verifiedUsers`; `weekKeyOf`; `publishLeaderboard`'s `_pure` row builder, given a public photo with 5 likes, a private one with 20 and a hidden one with 30, ranks only the public one;
  - the road-route pure helpers (F, Test).
- **`scripts/admin/check-rules.js`** (emulator). It seeds the server-only docs through the existing owner REST path. A denial passes even when a block is missing, so every new collection also gets an allowed check.
  - **Denied:** another user gets `wrapped/{uid}_*`, or gets or lists your visits; any client write to `wrapped`, `verifiedUsers` or `hidden`; another user reads a private memory; a stranger gets a friends memory or runs the friends query on you; a non-member gets a squad memory, runs the squad query or posts a squad photo; a stranger gets a hidden public memory; a report whose id isn't `{its memoryId}_{uid}`; a public query without `hidden == false`; a friends query using `in`; a `nightLinks` doc without a valid invite, or a second link from the same token; a visit for another uid, with a mismatched id, a dwell under 15 min, or backdated more than 7 days; a memory with no visit at least 15 min old, or with an outside `ownerPhoto`; a `likeCount` +2, a second +1 while `likes/{uid}` exists, or liking your own photo; a friendship created by uid when the two users aren't both verified, or by someone the target blocked; listing `friendCodes`.
  - **Allowed:** the owner gets `wrapped/{uid}_2027-11`; the visits, public, per-friend, squad and linked queries; getting your own visit before it exists; a friend request by code with `viaCode`, and by uid when both are verified; a valid visit, memory, like and unlike, invite-and-link batch, link delete and report.
- `tsc --noEmit -p .` still passes with no errors.

## Verification (real Android device)
- **The background checks run on a `preview` APK** (`eas.json`), not the dev client, whose headless start depends on the dev launcher.
- **Dwell to morning-after card:** set a mock location inside a venue and lock the phone (lower `DWELL_MS` to test quickly, then restore it). The visit doc appears, `getAllScheduledNotificationsAsync` shows the 11:00 notification, and Profile shows the card with that venue.
- **Dense strip:** with mock venues 20 m apart, jitter doesn't reset the dwell.
- **Kill, reboot, and Location off then on:** after each, a fence Enter still fires (not just `hasStartedGeofencingAsync`), and a queued visit is written on the next open. Swipe the app from recents on a Samsung and on a Xiaomi or Oppo, and record the result under Risks.
- **Field accuracy:** log `coords.accuracy` inside the 3 pilot venues, with Wi-Fi on and off.
- **Approximate location:** Check in asks for precise, and Automatic nights shows as off.
- **Check in,** with background permission denied: it works within 50 m, the button counts down for 15 min, then the camera opens and the back and front shots post.
- **Visibility, with two accounts:** a stranger sees public photos only; a friend also sees friends photos; a squad member also sees squad photos; `getDownloadURL` on another user's private path and `listAll` on their `friends` folder are refused.
- **Likes:** the count goes up, and a forced `publishLeaderboard` run ranks the venue and the user.
- **Reports:** three test accounts report one public photo. It leaves the Public tab and shows under `hidden == true` in the console.
- **Didit sandbox:** a declined session writes nothing; an approved one writes `verifiedUsers` and is gone from Didit; Add friend only appears when both people are verified.
- **QR:** two devices link and see each other's non-private photos from that night; a second scan of the same QR fails; Unlink ends access.
- **Push:** the Android test phone gets an `expoPushToken`, and a forced `publishWrapped` push arrives.
- **Wrapped:** the seeded offline checks pass; the DEV preview renders every monthly and annual slide, and each one shares; after deploy, `forceWrapped.js` for the month of the device tests (push off) renders on the test account.
- **Shares:** a photo, a collage, the morning-after card and a Wrapped slide each reach WhatsApp and an Instagram Story through the share sheet. The free version shows the logo and "Get BarHop on Google Play", and Pro shares keep it too, while the Pro in-app view hides it.
- **Road routes:** see F, Manual check, including the Show driving routes toggle.
- **Rules:** after each deploy, check the live ruleset in the Firebase console.

## Release checklist
1. **Builds:** `eas build --profile development --platform android` to develop, `--profile preview` for the background checks, then `--profile production`.
2. **Google Play (start this first):** review can take seven days or more, and a rejection blocks the whole update.
   - Submit the background-location Permissions Declaration and the foreground-service declaration (type location; the permission is declared, no service is started), with one video of 30 s or less. It must show the disclosure, the system prompt and a visit recorded while the app is closed.
   - **Data safety** form: location, now also collected in the background; photos, as user content that can be public; visits, as app activity; ID verification through Didit, as personal info.
   - **Privacy policy:** background location, visits and how long they are kept, public photos and likes, names on the leaderboard, Didit (sessions deleted once the result arrives) and Wrapped.
   - Keep a fallback build ready with `isAndroidBackgroundLocationEnabled: false`, which also drops both foreground-service permissions. It ships with Check in only (step 7 detects it) and nothing else changed.
3. **Firebase** (project `barhop-creator-webapp-ee9a8`, deployed from the webapp repo):
   - Run `firebase functions:secrets:set` for `DIDIT_API_KEY`, `DIDIT_WEBHOOK_SECRET` and `ORS_API_KEY` (a free HeiGIT key) **before any deploy**. One unset secret blocks every scoped deploy.
   - Rules part 1 went out at step 4: copy `firestore.rules` and `firestore.indexes.json` to the webapp, run `check-rules.js`, deploy the indexes, wait until they show READY, then deploy the rules. Part 2 follows item 4.
   - Paste `storage.rules.example` into Console → Storage → Rules. There is no storage deploy target.
   - Deploy the 6 new functions (`publishWrapped`, `publishLeaderboard`, `countReports`, `diditSession`, `diditWebhook`, `getItineraryRoute`), each with `--only functions:<name>`. Never run `npm run deploy`, which is unscoped.
   - In Didit, register the `diditWebhook` URL and set retention to 1 month.
   - Upload the FCM V1 key with `eas credentials`. Without it and the `google-services.json` from step 1, the monthly and annual pushes do nothing.
4. **Order:**
   - Rules part 1, the indexes and the Storage rules go live before any device test (step 4).
   - **Rules part 1 must be live before the app update reaches anyone.** Until then every visit write is refused, and visits still queued after 7 days are dropped for good (the rule's own window).
   - Functions must be live before the next 1st of the month.
   - The ORS spot-check (F) happens before any road-route code is written.
   - Rules part 2 (friendships create) goes live only once the new version is live on Play. Deployed earlier, it denies every 1.3.0 add-by-code request (1.3.0 sends no `viaCode`) for the whole review. After it, Play's immediate-update gate moves 1.3.0 users to the new version.
5. **Docs:** update `DEPLOYMENT-READINESS.md`:
   - §6.4: the location row, and the account-deletion list. Add `visits`, `memories` with their likes and the Storage folder `memories/{uid}/`, `nightInvites`, `nightLinks`, `reports`, `wrapped/{uid}_*` and `verifiedUsers/{uid}`;
   - §6.5: the policy text.

## Risks
- **Play could reject background location or the foreground-service declaration.** Reviewers class convenience features as "minimal user benefit", and a rejection blocks the release. Start the declarations first and keep the Check-in-only fallback build ready.
- **Visits can be missed or late,** because Android throttles background fixes and some vendors kill swiped-away apps. Check in, re-registering on foreground and the queue flush on foreground are the fallbacks.
- **The wrong bar on a dense strip.** The first fix within 50 m picks the venue. shortcut: add a "Wrong bar?" picker, limited to venues within 50 m, if users report it.
- **Living next to a bar** means an automatic visit there every evening, until the user hides that venue (which removes its fence; Check in still works there).
- **Road-route quality in Johannesburg is unverified.** Do the ORS spot-check in F first; the Google Routes fallback is listed there.
- **Foursquare's terms** may not allow sending venue coordinates to ORS. Stops and the district cache already store them, so this is the same risk you carry today. Confirm with Foursquare, or accept it.
- **ORS has no paid tier.** Past about 2,000 new legs a day, self-host ORS or move to Google Routes.
- **Unrelated finding:** the Creator webapp's `websiteUrl` (`barhop-creator-webapp/src/data/platform.js:36`) points at `barhop.netlify.app`, which is somebody else's site ("Bar Hop · NOLA"). Fix it separately.
- **Not checked** (each needs a device, a console or a sandbox): scheduling a notification from inside a background task; view-shot capturing remote images; which Instagram targets the share sheet shows; iOS relaunch after a force-quit; Didit's signature headers; whether Play accepts a location foreground-service declaration from an app that never starts one; that a second `startGeofencingAsync` replaces the set (expo-task-manager isn't installed yet); GPS accuracy inside the pilot venues; the live Firestore and Storage rules.

## Roadmap (later)
- Loyalty built from `visits`.
- Server-side checks that visits are plausible, if rankings get gamed.
- A public `/venue/{id}` page with link previews (a Netlify or Hosting function).
- Sharing directly to IG Stories (a native module plus a Facebook App ID).
- Send events to squad chat (a `venue` message kind), a timed squad swipe game, a prediction model, and future planning with an event mode.

## Brief traceability
| Wrapped brief item | Plan step |
|---|---|
| 1 Auto visit after a 15-min dwell within 50 m, no photo needed | Override 1, (a), steps 3, 6 |
| 1 Manual Check in with foreground GPS | Override 2, (c), steps 5, 10 |
| 1 `visits/{uid}_{venueId}_{nightKey}` with the one night clock (`nightKeyOf()`, 05:00) | Change 7, Data model, steps 2, 4, Rules |
| 1 Ask for background location by selling Wrapped | Override 4, step 7 |
| 1 Replaces "write the visit when the camera opens" | Override 1, step 10 (FAB) |
| 2 Morning-after card computed on the phone | (d), step 17 |
| 3 Monthly 9:16 slides: top venue, nights, most-liked photo, crew | (f), steps 16, 18 |
| 4 Annual with persona and percentiles; function writes `wrapped/{uid}_{period}` | (f), step 16, Cloud functions |
| 5 Morning-after push about 11:00, only after a visit | (e), Notifications |
| 5 Monthly push on the 1st; annual plus early-December teaser | (e), (f), Notifications |
| 5 Profile badge until viewed; each push can be turned off | (e), step 19 |
| 6 Free and shareable; Pro deep stats, themes, no footer in the app (shares always keep it) | (g), step 16 |
| 7 Private until shared; friends can't browse it | `wrapped` rule, step 16 |
| 7 Crew = mutual friends, name and avatar only | (d), `buildWrapped`, step 20 |
| 7 Hide any venue or night | (h), step 20 |
| 7 Private photos never on a shared card | steps 10, 16 |
| Not doing: one release, overriding BRIEF.md week 6 | Override 3 |
| Not doing: no 2026 annual; code ships tested | (f), Tests |
| Not doing: nothing from swipes or itineraries | Cloud functions ("never reads") |
| Never guess: the night boundary | Change 7, step 2 |
| Never guess: a visit is real; rankings from the server only | (a), (c), `visits` rules, `publishWrapped`, `publishLeaderboard` |
| Never guess: whose data appears on a shared card | (d), steps 10, 16, 20, `buildWrapped` |
| Depends on: Memory Map; a dev-client build | Section C; step 1, Release 1 |
| Check: seeded function run, docs and slides render | Tests (check-functions), Verification (Wrapped) |
| Check: morning-after after a mocked dwell | Verification (dwell) |
| Check: shares reach WhatsApp and an IG story | Verification (shares) |
| Check: rules for reading and writing `wrapped` | Tests (check-rules) |
| Your request (2026-11-29): itinerary lines follow the road | F (step 21) |
| Your decision (2026-11-29): Show driving routes toggle | F (step 21) |
