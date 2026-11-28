# BarHop Mobile — Deployment Readiness & Firestore Contract

**Date:** 2026-07-29
**Mobile repo:** `BarHop-MobileApp` @ working tree (uncommitted)
**Webapp repo:** `BarHop-Creator-WebApp/barhop-creator-webapp` @ `72c48a7` (2026-07-27)

Every claim below was verified by reading **both** repos, not from either side's
documentation. Where I could not verify something it says so explicitly.

---

## Part 1 — This session's work

`npx tsc --noEmit` passes clean. Changes, all production-ready:

| Change | Files | Status |
|---|---|---|
| Canonical 11-value category vocabulary + `ONBOARDING_CATEGORY_CHIPS` split | `types.ts`, `PreferencesScreen`, `EditProfileScreen` | ✅ **Unblocks the webapp** — see §4.1 |
| `Venue.category` / `StubVenue.category` made optional | `types.ts` | ✅ Matches webapp's shipped `toStubVenue` |
| Type-predicate filters (`.filter(Boolean)` didn't narrow) | `venueFilters.ts`, `VenueCard.tsx` | ✅ Was a latent crash once category went optional |
| Verified badge on the card front | `VenueCard.tsx` | ✅ See §4.6 for a semantics caveat |
| Trial length/eligibility derived from Play, not hardcoded | `purchasesModule.ts`, `PaywallScreen.tsx` | ✅ |
| Google button themed in dark mode | `AuthScreen.tsx` | ✅ |
| Logo lockup on auth + discovery | `BarHopLogo.tsx`, `assets/logo-on-*.png` | ✅ Derived assets — see note |
| Service-account key patterns gitignored | `.gitignore` | ✅ |

**Note on the logo assets:** `logo-on-light.png` / `logo-on-dark.png` are derived
from `icon.png` by script, not exported from a design source. They're correct,
but a real vector export would have cleaner edges. Swapping the files needs no
code change. Both were then recoloured to the Sodium Light palette by
`scripts/recolor-logo.py` (the Neon Sunset originals are kept as
`assets/*.neon-sunset.png`). `icon.png` and the launcher icons still use the old
colours, so re-deriving the logos from `icon.png` would undo the recolour.

---

## Part 2 — Mobile feature inventory

| Area | Features | Tier gating |
|---|---|---|
| **Auth** | Email/password, Google Sign-In, 18+ DOB enforcement | — |
| **Onboarding** | About You, Preferences (categories + dietary), Location permission | — |
| **Discovery** | Swipe deck, stories-style media, open/closed status, verified badge, unclaimed/claim CTA, ad injection between cards | Ads free-tier only |
| **Venue details** | Full sheet, hours, socials, website/phone deep links, claim funnel | — |
| **Filters** | Distance (free), dietary (free), genre / dress code / cover charge (Pro) | Pro |
| **Squads** | Create/join by 6-char PIN, live member lobby, consensus matching, host-set shared filters, match modal | Size + count by tier |
| **Itinerary** | Solo or squad, stop ordering, map view, haversine travel estimates | Stop count by tier |
| **Monetisation** | RevenueCat paywall (monthly/annual), free trial, restore, voucher redemption | — |
| **Pro gates** | Unlimited swipes, rewind, Vibe Check, advanced filters, larger squads/itineraries, no ads | Pro |
| **Platform** | Light/dark theme, Sentry, AdMob native + rewarded |  — |

---

## Part 3 — Firestore write contract (mobile side)

Mobile touches six collections. **It writes to four**; `districtVenues` and
`districtIndex` are server-written and read-only to the app.

### 3.1 `users/{uid}` — client-owned except six pinned fields

| Field | Type | Writer |
|---|---|---|
| `uid` | `string` | mobile (`authService`) |
| `email` | `string` | mobile |
| `displayName` | `string` | mobile |
| `photoURL` | `string \| null` | mobile |
| `provider` | `string` | mobile |
| `emailVerified` | `boolean` | mobile |
| `accountType` | `'consumer'` | mobile |
| `dateOfBirth` | `string` ISO `YYYY-MM-DD` | mobile |
| `gender` | `'male' \| 'female' \| 'non-binary' \| 'prefer-not-to-say'` | mobile |
| `favoriteCategories` | `string[]` | mobile |
| `dietaryPreferences` | `string[]` lowercase | mobile |
| `location` | `{ latitude: number; longitude: number; … }` | mobile |
| `locationPermission` | `LocationPermissionState` | mobile |
| `profileCompleted` | `boolean` | mobile |
| `createdAt` / `updatedAt` | `Timestamp` | mobile |
| 🔒 `consumerTier` | `'free' \| 'pro' \| 'elite'` | **`revenueCatWebhook` only** |
| 🔒 `consumerTierUpdatedAt` | `Timestamp` | webhook |
| 🔒 `consumerTierSource` | `string` e.g. `revenuecat:RENEWAL` | webhook |
| 🔒 `proGrantExpiresAt` | `Timestamp` | **`redeemVoucher` only** |
| 🔒 `proGrantCode` | `string` | `redeemVoucher` |
| 🔒 `subscriptionTier` | B2B namespace — never written by mobile | Paystack webhook |

🔒 = pinned by `tierUnchanged()` in `firestore.rules`; no client can write them.

### 3.2 `users/{uid}/swipedVenues/{venueId}`

| Field | Type |
|---|---|
| `venueId` | `string` |
| `direction` | `'left' \| 'right'` |
| `swipedAt` | `serverTimestamp()` |

Deleted by Pro Rewind (`undoSwipeRecord`).

> Night Engine: the record becomes v2 (written with `set(merge)`), and a Pro
> Rewind writes the prior record back, deleting only when there was none. See §6.1.

### 3.3 `venues/{venueId}/analytics/{YYYY-MM-DD}` — the B2B feed

Upsert with `increment()`, doc ID is a **device-local** day key (SAST).
Stub venues are skipped (`skipAnalytics`).

| Field | Type | Writer | Status |
|---|---|---|---|
| `date` | `Timestamp` (local midnight) | mobile | ✅ |
| `swipedRight` | `int` increment | mobile | ✅ |
| `swipedLeft` | `int` increment | mobile | ✅ |
| `clickThroughs` | `int` increment | mobile | ❌ **rules allow it, no writer exists** |
| `groupMatches` | `int` increment | **`onSquadMatch` (server)** | ✅ correctly excluded from client rules |

### 3.4 `squads/{squadId}`

| Field | Type | Notes |
|---|---|---|
| `pin` | `string` 6-char | invite mechanism |
| `hostId` | `string` uid | |
| `members` | `string[]` uids | consensus denominator |
| `memberNames` | `Record<uid, string>` | denormalised; rules block reading others' profiles |
| `isActive` | `boolean` | host leaving sets false |
| `likes` | `Record<venueId, uid[]>` | drives matching |
| `tier` | `'free' \| 'pro' \| 'elite'` | host's tier at creation; server caps on this |
| `filters` | `VenueFilters` | host-set, inherited live |
| `createdAt` | `serverTimestamp()` | |

`VenueFilters` = `{ maxDistanceKm: number \| null; genres: string[]; dressCode: string \| null; maxCover: number \| null; dietary: string[] }`

### 3.5 `itineraries/{uid | squadId}`

| Field | Type |
|---|---|
| `type` | `'solo' \| 'squad'` |
| `stops` | `ItineraryStop[]` |
| `createdAt` / `updatedAt` | `serverTimestamp()` |

`ItineraryStop` = `{ venueId, name, address, category, imageUrl: string\|null, coords: { latitude, longitude, source: 'venue'\|'places'\|'dummy' } \| null, addedBy, addedAt }`

> `addedAt` is a client `Date`, **not** `serverTimestamp()` — that's required, not
> a bug: `serverTimestamp()` is invalid inside an array element.

### 3.6 `venues/{venueId}` — read-only to mobile

Mobile reads `published == true`. Fields consumed, with the verified webapp writer:

| Field | Type | Webapp writes it? |
|---|---|---|
| `placeId`, `ownerId`, `name`, `address`, `description` | `string` | ✅ |
| `category` | `string?` **optional** | ✅ omitted when unmapped |
| `categories` | `string[]?` | ✅ |
| `images` | `string[]` | ✅ |
| `video` | `string \| null` | ⚠️ no uploader exists |
| `hours` | `OperatingHours` | ✅ |
| `socialLinks` | `{instagram,facebook,tiktok}` | ✅ |
| `latitude` / `longitude` | `number?` | ✅ **now written** |
| `dressCode` | `'casual'\|'smart-casual'\|'formal'` | ✅ |
| `coverCharge` | `number?` ZAR, `0` = free | ✅ omitted when unset |
| `musicGenres` | `string[]` | ✅ |
| `dietaryOptions` | `string[]` | ✅ |
| `offers` | `Offer[]` | ✅ |
| `currentBusyness` | `'quiet'\|'lively'\|'at-capacity'` | ✅ Dashboard control |
| `busynessUpdatedAt` | `Timestamp` | ✅ **mobile doesn't read it yet** |
| `verified` | `boolean` | ✅ hardcoded `true` at creation |
| `published`, `subscriptionTier`, `cardBorderStyle` | | ✅ |

---

## Part 4 — Cross-repo sync status

### 4.1 🔴 `sports bar` — webapp is waiting on a flag mobile just shipped

`functions/refreshDistrictVenues.js:322` has:

```js
// ⚠️ BLOCKED ON MOBILE — do NOT change to "sports bar" yet.
"sports bar": "bar",
```

The comment says to flip it "in the same release as the mobile 11-value list."
**That list shipped this session.** Mobile's `VENUE_CATEGORIES` now carries all
11 values, so the block is lifted.

**Action (webapp):** change to `"sports bar": "sports bar"` and redeploy
`refreshDistrictVenues` scoped. Do it in the same release as the mobile build,
not before — the ordering hazard runs in the other direction now.

### 4.2 🔴 `clickThroughs` — mobile owes the writer

Rules permit it, the Dashboard's Profile Expansions card reads it, and **nothing
writes it**. This was a webapp blocker in the reconciliation; the webapp side is
now done and it's mobile's.

Needs an increment when `VenueDetailsSheet` opens, mirroring `recordSwipe`'s
upsert shape and reusing `skipAnalytics()`. Debounce per venue per session or
reopening a sheet inflates it.

### 4.3 🟡 Squad tier caps — mobile is stricter than the server

| | free | pro | elite |
|---|---|---|---|
| Mobile `TIER_LIMITS` | 3 | 7 | ∞ |
| Live `firestore.rules` | 3 | **uncapped** | uncapped |

Server is *more permissive*, so no writes fail — but the Pro 7-member cap is
advisory only and a modified client could exceed it. Mobile's
`firestore.rules.example` carries the stricter version; the webapp's rules
header explicitly flags it as "NOT yet live" and a separate decision.

Not a launch blocker. Worth deciding before Pro has real subscribers.

### 4.4 🟡 `elite` still unreachable

`revenueCatWebhook` writes only `'pro'` or `'free'`; `redeemVoucher` writes
neither. Nothing can produce `elite`, yet `TIER_LIMITS.elite` grants unlimited
everything. Unreachable privilege path — spec it or delete it.

### 4.5 🟢 Distance label — now unblocked

`latitude`/`longitude` are written for new owner venues, so
`resolveVenueCoords` tier 1 resolves for real. `VenueCard.tsx:133` still renders
the `— km away` placeholder.

**Caveat:** venues created *before* that change still have no coordinates and
fall through to the JHB-CBD dummy. Confirm the backfill has run before shipping
the label, or early venues will display confident wrong distances.

### 4.6 🟡 `verified` means "owner-created", not "vetted"

`createVenue` hardcodes `verified: true` for every venue. So the badge I added
distinguishes claimed venues from auto-created stubs — which is useful and
matches the claim-funnel intent, but it is **not** a trust signal about the
venue itself. Fine as-is; just don't build copy that implies vetting.

### 4.7 ✅ Resolved since the reconciliation

- Category vocabulary — 11 values on both sides
- `restaurant` alias added (no stub could carry it before)
- `?? "bar"` fallback removed; unmapped places now genuinely untagged
- X18 places excluded from the stub cache (`isAdultVenue`) — compliance gate
- Coordinates, `dressCode`, `coverCharge`, `musicGenres`, `dietaryOptions`, `offers` all written
- `currentBusyness` + `busynessUpdatedAt` with staleness handling
- `groupMatches` written server-side by `onSquadMatch`, correctly kept out of client rules
- `normalizeCode` parity for vouchers

---

## Part 5 — Deployment blockers

**Hard blockers:**

1. **`revenueCatWebhook` undeployed** — `REVENUECAT_WEBHOOK_SECRET` unset. Paid
   Pro never persists past a reinstall, and no other function can deploy.
2. **`EXPO_PUBLIC_REVENUECAT_ANDROID_KEY` unset** — `purchasesSupported` is
   false, so nobody can purchase at all. Vouchers are currently the only working
   route to Pro.
3. **Play Console subscription not created** — payments profile, `barhop_pro`,
   two base plans, `trial-7d` offers.

**Should fix before release:**

4. `clickThroughs` writer (§4.2) — half the owner dashboard reads zero
5. `sports bar` alias flip (§4.1) — coordinate the two deploys
6. Distance label + backfill verification (§4.5)
7. `elite` decision (§4.4)

**Known-accepted:**

8. Squad Pro cap advisory only (§4.3)
9. `video` in the card checklist with no uploader (webapp §8)
10. Stub demand telemetry not built — decide before seeding remaining districts

---

## Deploy order

1. Set `REVENUECAT_WEBHOOK_SECRET`; deploy `revenueCatWebhook` scoped
2. Mobile: `clickThroughs` writer + distance label
3. Webapp: flip `sports bar`; deploy `refreshDistrictVenues` scoped
4. Coordinate backfill; verify before the distance label reaches users
5. Play Console + RevenueCat; rebuild with the SDK key; test on the closed track

Every functions deploy must be scoped — both repos share one project.

---

## Part 6 — Night Engine (personalised deck): data, rules and deploy order

Spec: the Night Engine plan (Phase 0a, Phase 2, Deploy order). The app half
degrades gracefully: on today's live rules every new read is denied or missing
and the deck falls back to defaults (no popularity, bundled `deckConfig`,
local-only taste, legacy squad PIN paths).

### 6.1 New and changed Firestore paths

| Path | Shape | Writer | Rules (deploy A) | Retention |
|---|---|---|---|---|
| `users/{uid}/swipedVenues/{venueId}` | v2: `venueId, direction, swipedAt, v:2, updatedAt, placeId?, cats?(≤3), genres?, creator, imgKeys(≤6), firstDirection, passCount, friendLikesAtPass?, secondLook?, expiresAt?` written with `set(merge)` | mobile | unchanged (owner only) | left swipes with `passCount < 3`: TTL `expiresAt` = latest verdict + 18 months. Likes and 3-pass records: until account deletion |
| `users/{uid}/tasteProfile/current` | taste profile, vibe, `learning`, `resetAt`, `deletedAt`, `lgbtq` (only with consent), `expiresAt` | mobile (`tasteStore`, in a transaction) | owner only, **no admin read** | TTL `expiresAt` = `updatedAt` + 12 months; the delete-state doc has none |
| `users/{uid}/squadSeen/{squadId}` | `{venueIds (≤3 000), updatedAt, expiresAt}` | mobile | owner only, ≤3 000 ids | TTL + 30 days |
| `squadPins/{pin}` | `{squadId, hostId, createdAt}`, exactly these keys | mobile (host) | get when signed in; never list or update; create only for an active squad you host with that pin (`getAfter`); delete by the host | deleted when the host ends the squad |
| `squads/{id}` | unchanged fields | mobile | create: `members == [uid]`, `isActive == true`; update: `hostId` fixed, `pin` host-only, member maps own-key only, joining needs an active squad, host end/remove paths | — |
| `deckConfig/current` | any JSON, read through `normalizeDeckConfig` (`enabled`, weights, `modes.lgbtq`, …) | admin (console) | signed-in read, admin write | — |
| `venuePopularity/current` | `{scores: {[placeId‖id]: 5..100 step 5}, trending: string[≤20], publishedAt}` | `publishVenuePopularity` | signed-in read, no client writes | overwritten every run |
| `popularityState/*` | `meta` (lease, cursors), `{nightKey}` (nightly HMAC secret), `{nightKey}_{0..15}` (venue → hashed swipers) | `publishVenuePopularity` | admin read, no client access | TTL 48 h after the night starts, removed within ~24 h of that (`meta` has none) |
| `venues/{id}` | + `ratingSource?: 'owner'`, `lgbtqFriendly?: boolean`, `publishedAt?: Timestamp` | webapp | `publishedAt` absent on create, set once to `request.time` on the publish write, then locked | — |
| `districtVenues/{id}.venues[]` | + `hours?, rating?, ratingSource?:'foursquare', fsqPopularity?, priceTier?, lgbtqFriendly?` | `refreshDistrictVenues` | unchanged | 108 h snapshot TTL |
| `userLikes/{uid}` | + `nameInChips?: boolean` (friend-naming notice acknowledged) | mobile | unchanged | — |

Indexes (`firestore.indexes.json`): collection-group ascending on
`swipedVenues.updatedAt` and `swipedVenues.swipedAt` (plus both collection
orders, since a field override replaces the automatic ones); TTL on
`expiresAt` for `swipedVenues`, `tasteProfile`, `squadSeen` and
`popularityState`; indexing exemptions for `tasteProfile.profile`,
`tasteProfile.lgbtq`, `squadSeen.venueIds`, `venuePopularity.scores` and
`popularityState.venues`. The squads `(pin, isActive)` composite stays until
deploy B.

### 6.2 Files in this repo (staged; the deploys happen from the webapp repo)

| File | What |
|---|---|
| `firestore.rules` | **Rules deploy A**: the full live ruleset plus the squad hardening, `squadPins` and the Phase 2 blocks. Safe for the 1.2.0 build |
| `firestore.rules.deploy-b` | **Rules deploy B**: deploy A with members-only squad reads and the non-member self-join limits. Copy any later change to `firestore.rules` into it before deploying |
| `firestore.indexes.json` | Indexes, TTL and exemptions above. Carries the webapp's own index too |
| `cloud-functions/publishVenuePopularity.js` | New scheduled function (every 20 min, Africa/Johannesburg). Param `POPULARITY_MIN_DISTINCT_SWIPERS` (default 5, never below 3) |
| `cloud-functions/refreshDistrictVenues.js` | Enrichment behind `FSQ_ENRICH_STUBS`, `FSQ_ENRICH_VERIFIED_FOR` (must equal the file's `PLACES_API_VERSION`) and the `FSQ_ENRICH_CANARY` district list; LGBTQ+ markers set `lgbtqFriendly`; `gay bar → bar`, `gay club → club` |
| `scripts/admin/backfillSquadPins.js` | Creates missing `squadPins` docs; re-PINs a squad whose PIN another active squad holds. Dry run by default, `--confirm` writes |
| `scripts/admin/backfillSwipeExpiresAt.js` | `expiresAt` = swipe time + 18 months on existing left-swipe records. Dry run by default |
| `scripts/admin/reportVenuesWithoutCoords.js` | Read-only list of published venues with no coordinates (and which ones borrow a stub's) |
| `scripts/admin/check-rules.js` | Real-query rules checks with the installed JS SDK against the local emulators (`node scripts/admin/check-rules.js` for A, `… b` for B). Needs Java 11+ for the emulator |
| `scripts/admin/check-functions.js` | Offline self-check of both functions' pure parts (`node scripts/admin/check-functions.js`) |

The Admin scripts use `firebase-admin` and `GOOGLE_APPLICATION_CREDENTIALS`
like `scripts/freshStartVenues.js`: run them from the webapp repo, dry run
first.

### 6.3 Night Engine deploy order

0. **Prep**
   - Commit the current working tree (both repos).
   - Diff the live rules and indexes against `firestore.rules` /
     `firestore.indexes.json`; fold any live-only change into both rules files.
   - Check Foursquare's live LGBTQ+ category names against
     `LGBTQ_CATEGORY_MARKERS` in `refreshDistrictVenues.js`.
   - Check the webapp's venue save payloads: the publish write must send
     `publishedAt: serverTimestamp()` exactly once, and later saves must
     leave it unchanged (CONTRACT-RECONCILIATION Change 5).
   - Legal sign-off on the consent prompt, the two one-time notices and the
     privacy policy text (§6.5).
   - Play Console **Data safety** form and the account-deletion URL (§6.4).
1. **Old-rules check.** Run the release candidate against the live, old rules.
   Everything must work; `createSquad` and `joinSquad` take their legacy paths.
2. **Rules deploy A + indexes**, deployed whole from the webapp repo and
   committed there. Wait until every index shows READY. Then run, dry run first:
   `backfillSquadPins.js --confirm` and `backfillSwipeExpiresAt.js --confirm`.
   Run `reportVenuesWithoutCoords.js` and hand the list to the webapp back-fill.
3. **App release** (Phase 0 + Phase 1). Test against deploy A, including a
   1.2.0 phone in a mixed squad (create, join, leave, end, location, photo).
4. **Webapp**: the LGBTQ+ checkbox, `ratingSource:'owner'`, `publishedAt`, and
   `refreshDistrictVenues` with enrichment **off**
   (`firebase deploy --only functions:refreshDistrictVenues`). After the first
   refresh, if tagged venues exist, set `deckConfig/current.modes.lgbtq = true`.
5. **`publishVenuePopularity`**: `firebase deploy --only functions:publishVenuePopularity`.
   Check the first run's log line and that `venuePopularity/current` appears.
6. **Enrichment**: set `FSQ_ENRICH_VERIFIED_FOR` to the API version once the
   per-call price is confirmed unchanged, `FSQ_ENRICH_CANARY` to one district,
   `FSQ_ENRICH_STUBS=true`; redeploy, compare the billed price after a run,
   then clear the canary list.
7. **Rules deploy B**: rerun `backfillSquadPins.js --confirm`, wait until old
   builds are near 0% in Play Console (prompt updates through
   `appUpdates.ts`), deploy `firestore.rules.deploy-b` as the ruleset, then
   drop the squads `(pin, isActive)` index and the legacy PIN query in
   `squadService.ts`. Squad chat push stores Expo tokens in
   `squads/{id}.memberPushTokens`, which deploy A lets any signed-in user
   read: release chat push only with deploy B, or turn on Expo enhanced push
   security first. `firestore.rules.deploy-b` does not yet have the chat
   (`messages`, `memberPushTokens`) changes; copy them in before deploying.

Every functions deploy stays scoped (`--only functions:<name>`).

### 6.4 Play Console: Data safety and account deletion

Update the **Data safety** form before the app release:

| Data type | Collected | Shared | Purpose | Optional |
|---|---|---|---|---|
| App activity → App interactions (swipes, dwell, detail opens, link taps, itinerary adds) | Yes | No | Personalisation | Required for the deck; "Delete my taste data" stops learning |
| Personal info → Sexual orientation (inferred LGBTQ+ venue interest) | Yes, only with consent | No | Personalisation | Optional: synced only after the consent prompt; declining keeps it on the phone |
| Location (approximate and precise) | unchanged | unchanged | now also deck reach | unchanged |

Account deletion: Play requires a web URL where users can request deletion of
their account and data. Until a `deleteMyData` callable exists, a web request
form handled by hand is enough. Proposed URL (to be built in the webapp, next
to the privacy page): `https://barhopcreator.netlify.app/delete-account`. Enter
the final URL in Play Console → App content → Data deletion. A manual deletion
must cover `users/{uid}` and its `swipedVenues`, `tasteProfile` and
`squadSeen` subcollections, `userLikes/{uid}`, `itineraries/{uid}`, the user's
`friendCodes/{code}`, the user's friend docs, removal from every squad they are
in (their `members` entry and their `memberNames`, `memberPhotos`,
`memberLocations` and `memberPushTokens` keys), and the Auth account.
`popularityState` holds only nightly HMACs and is deleted 48–72 h after the
night starts (TTL runs up to ~24 h late).

### 6.5 Policy text the release depends on

The privacy policy must disclose, before the app release: profiling from swipe
behaviour; retention (left swipes 18 months; likes and 3-pass records until
account deletion; taste profile 12 months after the last update; squad "seen"
lists 30 days; popularity state 48–72 h after the night starts, hashed); the LGBTQ+ consent; friend
naming in chips (only after the notice is acknowledged); and the anonymous,
banded popularity scores. LGBTQ+ data never goes to Sentry, logs or swipe
records.

### 6.6 Not verified here

- The rules were not compiled or run: the Firestore emulator needs Java 11+
  (this machine has Java 8). Run `scripts/admin/check-rules.js` for A and B
  before step 2 and step 7.
- No Admin script or function was run against a real project.
- Foursquare enrichment pricing (the canary gates it) and the LGBTQ+
  category names.
- The webapp's venue save payloads against the `publishedAt` lock.
