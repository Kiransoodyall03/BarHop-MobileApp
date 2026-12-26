/* eslint-disable max-len */
// ─────────────────────────────────────────────────────────────────────────────
// refreshDistrictVenues — the ONLY thing in this project that calls Foursquare.
//
// Scheduled once per curated district every OTHER day; the result is fanned out
// through Firestore so every consumer-app user in a district reads ONE shared
// document instead of calling Foursquare themselves. Spend scales with DISTRICT
// COUNT × CADENCE, never user count — 22 districts × ~16 runs ≈ 350 calls/month
// whether 10 or 100 000 people swipe. That property is the whole point of the
// cache, and it is what keeps a 22-district registry affordable at all.
//
// Deploy SCOPED — both this repo and the consumer-app repo deploy functions to
// the same Firebase project, and an unscoped `--only functions` DELETES every
// function this repo doesn't locally define:
//     firebase deploy --only functions:refreshDistrictVenues
//
// ── Pricing (confirmed by the account owner, 2026-07-29) ────────────────────
//
//   Free tier:  500 Pro calls / month. NOT 10 000 — a passing edit claimed that
//               and it was wrong; the original 500 was right.
//   Credits:    $10 per 10 000 credits. Premium has no free allowance and is
//               billed from credits.
//
// ⚠️  THE BUDGET IS DISTRICT COUNT × CADENCE — but establish WHICH POOL PAYS
// before reasoning about headroom, because the answer changed and it inverts the
// arithmetic. Getting this backwards is the trap this block exists to prevent.
//
// As of 2026-08-10 the org holds ~20 000 credits, so this function's calls
// request `photos`, bill PREMIUM FROM CREDITS, and draw ZERO of the 500 free Pro
// calls. The free tier is therefore NOT the binding constraint on the refresh.
// It constrains owner lookups (searchFoursquarePlaces), which are still Pro.
//
// Current spend, 22 active districts on the every-other-day cron:
//
//     15.5 runs/month average → ~341 calls/month, 352 in a 31-day month
//
// Halving the cadence from daily remains right, but for a DIFFERENT reason than
// free-tier headroom: it halves credit burn, and costs nothing in data quality
// because venue EXISTENCE — the only thing this function reads — changes over
// weeks, not days. The Pro-tier sums below apply only on the fallback path:
//
//   * If credits run dry, searchDistrict degrades to Pro and the old arithmetic
//     returns — 22 daily = 660/month, 32% over 500; daily fits only at ≤16
//     districts; every-other-day fits at ≤31 (31 × 16 = 496).
//
// ⚠️  RUNWAY IS UNQUANTIFIED AND THE RANGE IS DECISION-CHANGING. Credits per
// Premium call is not stated in anything this repo can read, so 20 000 credits
// buys somewhere between one month and five years:
//
//     credits/call     1      5     10     25     50
//     runway         59mo   12mo  5.9mo  2.3mo  1.2mo    (at 341 calls/month)
//
// Establish the real figure from the FIRST RUN: compare the admin console's
// Premium count against the credit balance on the Foursquare dashboard. If it
// lands at the right-hand end of that table, this is weeks away, not solved.
//
// Requesting `photos` inline via `fields` makes each call PREMIUM. Note what
// this does and does not change: it stays ONE call per district per RUN, so the
// call COUNT is unchanged — only the rate and the pool it bills from. What you
// must never do is a SEPARATE Place Photos call per venue: that is ~350 × 50
// venues of calls instead of ~350, and it is the approach behind the scary
// "~$560/month" figure this header used to quote.
//
// Other premium fields (hours/rating/popularity/price) are requested only when
// the FSQ_ENRICH_* gate allows it, and only on the Premium photos call. The rate
// is the same once photos are in, but each extra field is more payload.
//
// searchDistrict's 429 fallback stays regardless: it is what keeps the deck
// alive if credits run dry, degrading to placeholders rather than an empty deck.
// ─────────────────────────────────────────────────────────────────────────────

const {onSchedule} = require("firebase-functions/v2/scheduler");
const {defineBoolean, defineSecret, defineString} = require("firebase-functions/params");
const {logger} = require("firebase-functions/v2");
const admin = require("firebase-admin");
const {recordFoursquareUsage} = require("./foursquareUsage");

// Same secret name the owner-side Foursquare proxy uses — one key, one
// namespace, so owner venues and stubs carry matching fsq_place_ids.
const FOURSQUARE_API_KEY = defineSecret("FOURSQUARE_API_KEY");

// Night Engine enrichment switches (hours, rating, popularity, price). OFF by
// default; requested only when ALL hold: FSQ_ENRICH_STUBS=true;
// FSQ_ENRICH_VERIFIED_FOR equals PLACES_API_VERSION (someone checked on the
// billing dashboard that naming these fields leaves the per-call price
// unchanged — a version bump switches enrichment off until rechecked); and
// FSQ_ENRICH_CANARY (comma-separated district ids) is empty or names the
// district. Set them in functions/.env and redeploy. Enrichment rides only on
// a Premium (photos) call; the 429 fallback drops it along with photos.
const FSQ_ENRICH_STUBS = defineBoolean("FSQ_ENRICH_STUBS", {default: false});
const FSQ_ENRICH_VERIFIED_FOR = defineString("FSQ_ENRICH_VERIFIED_FOR", {default: ""});
const FSQ_ENRICH_CANARY = defineString("FSQ_ENRICH_CANARY", {default: ""});

const PLACES_SEARCH_URL = "https://places-api.foursquare.com/places/search";
const PLACES_API_VERSION = "2025-06-17";

// Default Foursquare category filter used when a district doc does not set its
// own `categoryIds`. These are the Places Pro/Premium taxonomy IDs (hex — from
// Foursquare's official category reference), paired with the `fsq_category_ids`
// search param. Curated to cover the app's genre vocabulary [bar, club, lounge,
// pub, cocktail bar, wine bar, rooftop, live music]. Override per district via
// districts/{id}.categoryIds. Confirm with the live test in the deploy notes;
// the first-run log below prints sample venue names as a backstop.
const NIGHTLIFE_CATEGORY_IDS = [
  "4bf58dd8d48988d116941735", // Bar
  "4bf58dd8d48988d11f941735", // Night Club
  "4bf58dd8d48988d121941735", // Lounge
  "4bf58dd8d48988d11b941735", // Pub
  "4bf58dd8d48988d11e941735", // Cocktail Bar
  "4bf58dd8d48988d123941735", // Wine Bar
  "4bf58dd8d48988d11d941735", // Sports Bar
  "5f2c224bb6d05514c70440a3", // Rooftop Bar
  "4bf58dd8d48988d1d4941735", // Speakeasy
  "56aa371ce4b08b9a8d57356c", // Beer Bar
  "4bf58dd8d48988d155941735", // Gastropub
  "4bf58dd8d48988d1e5931735", // Music Venue
  "4bf58dd8d48988d1e7931735", // Jazz and Blues Venue
  "4bf58dd8d48988d1e9931735", // Rock Club
];

// Hard ceiling on calls per run: a district registry that grows by accident
// must not silently escalate the bill — skip the tail and log loudly.
//
// 31, not an arbitrary round number: 31 × 16 runs = 496 calls/month, the largest
// registry that still fits the 500 free Pro tier on the credits-exhausted
// fallback path. That makes the guard enforce the ceiling the seed script
// documents, instead of permitting 40 (640/month) while the docs claim 31.
// Tied to the CADENCE — go back to daily and the equivalent figure is 16.
const MAX_DISTRICTS_PER_RUN = 31;

// Keep each snapshot comfortably inside Firestore's 1 MiB document limit.
const MAX_VENUES_PER_DISTRICT = 60;

// 🔴 Passing `fields` AT ALL turns the defaults OFF, so every field a stub needs
// must be named here. Omit `name` and every venue comes back nameless; omit
// `latitude`/`longitude` and toStubVenue returns null for all of them and the
// district lands EMPTY. That failure is silent — the request still returns 200.
// Verified against the live API 2026-07-29: all seven names below resolve.
const PLACE_FIELDS = [
  "fsq_place_id",
  "name",
  "location",
  "categories",
  "latitude",
  "longitude",
  "photos",
].join(",");

// The same set minus `photos`. `photos` is the ONLY premium field here, so
// dropping it is what turns a Premium call back into a Pro one — see
// searchDistrict's fallback and the header's pricing note.
const PLACE_FIELDS_NO_PHOTOS = PLACE_FIELDS
    .split(",")
    .filter((f) => f !== "photos")
    .join(",");

// Premium fields the Night Engine enrichment adds — only when enrichmentGate()
// allows it, and never on the no-photos Pro fallback.
const ENRICH_FIELDS = ["hours", "rating", "popularity", "price"].join(",");

// Foursquare photo URLs assemble as `${prefix}${size}${suffix}`. Bounded rather
// than `original`: South African mobile data is among the most expensive on the
// continent, and a swipe deck pulling 2000px originals is a real uninstall
// driver. 800px covers a full-bleed card on a 3x phone.
const PHOTO_SIZE = "800x800";

// ⚠️  NOTHING ENFORCES THIS. It is advisory metadata, not a mechanism.
//
// Verified in the sibling consumer repo (BarHop-MobileApp) 2026-08-10:
// `fetchSnapshot` (src/services/districtService.ts) goes L1 → L2 → getDoc and
// never reads `expiresAt`. The app's ONLY staleness bound is its own
// `L2_TTL_MS` (6h), keyed on when the CLIENT stored the doc, not on this field.
// The mobile file says as much in its own comment. So changing this number has
// no runtime effect on either side today.
//
// It is kept, and sized coherently, so the field does not lie about intent: at a
// 48h cadence the worst gap between runs is 48h, and 108h clears two full cycles
// plus 12h. A value below the run gap would advertise the snapshot as expired
// for part of every normal cycle, which would mislead the first consumer that
// ever does honour it.
//
// ⚠️  THE REAL RISK RUNS THE OTHER WAY, and no value here addresses it. Because
// nothing checks expiry, a dead refresh job (revoked key, exhausted credits,
// deleted by an unscoped deploy) leaves the deck serving the last snapshot
// INDEFINITELY, with no signal to users or to us. That is consistent with this
// file's "a stale snapshot beats no snapshot" stance, but it is a deliberate
// trade, not protection. Detecting it needs monitoring on `fetchedAt`, which
// does not exist yet.
const SNAPSHOT_TTL_HOURS = 108;

exports.refreshDistrictVenues = onSchedule(
    {
      // Every OTHER day at 04:00 — unix-cron, not "every 48 hours", on purpose.
      // The App Engine form drifts relative to the previous run's completion and
      // would eventually refresh during peak swiping hours; pinning 04:00 keeps
      // the writes in the quietest window. `*/2` on day-of-month means the 31st
      // is followed by the 1st, so one gap per long month is 24h rather than 48h
      // — an early refresh, never a late one, so the TTL is unaffected.
      //
      // Not hourly, and not daily. Venue EXISTENCE changes over weeks, and every
      // fast-moving field (hours/rating/popularity/price) is premium and is
      // requested only when the FSQ_ENRICH_* gate allows it, on the Premium
      // photos call — a faster cadence multiplies cost while changing nothing.
      // See the budget note in the header before changing this.
      // onSchedule auto-creates the Cloud Scheduler job on deploy.
      schedule: "0 4 */2 * *",
      timeZone: "Africa/Johannesburg",
      secrets: [FOURSQUARE_API_KEY],
      retryCount: 1,
    },
    async () => {
      const {succeeded, attempted} =
        await runDistrictRefresh(admin.firestore(), FOURSQUARE_API_KEY.value());
      // Without this the run shows as fine and retryCount never fires.
      if (attempted > 0 && succeeded === 0) {
        throw new Error(`All ${attempted} districts failed to refresh.`);
      }
    });

/**
 * The refresh itself, separated from the schedule so it can also be run on
 * demand. CATEGORY_ALIASES changes only reach users on the next run, and
 * waiting until 04:00 leaves a filter looking broken in the meantime — so
 * `scripts/forceDistrictRefresh.js` calls this directly rather than anyone
 * duplicating the logic or hand-editing snapshots.
 *
 * Exported from the MODULE but never re-exported by index.js, so the Functions
 * runtime never sees it as a deployable trigger.
 *
 * @param {Object} db Firestore instance (Admin SDK).
 * @param {string} apiKey Foursquare API key.
 * @return {Promise<{succeeded: number, attempted: number}>} Run outcome.
 */
async function runDistrictRefresh(db, apiKey) {
  const districtsSnap = await db
      .collection("districts")
      .where("active", "==", true)
      .get();

  if (districtsSnap.empty) {
    logger.warn(
        "refreshDistrictVenues: no active districts configured; nothing to do");
    return {succeeded: 0, attempted: 0};
  }

  const districts = districtsSnap.docs.map((d) => ({id: d.id, ...d.data()}));
  if (districts.length > MAX_DISTRICTS_PER_RUN) {
    logger.error(
        `refreshDistrictVenues: ${districts.length} active districts exceeds ` +
            `the ${MAX_DISTRICTS_PER_RUN} ceiling — truncating. Raise the ceiling ` +
            "deliberately if this growth is intended.");
  }
  const batch = districts.slice(0, MAX_DISTRICTS_PER_RUN);

  const now = admin.firestore.Timestamp.now();
  const expiresAt = admin.firestore.Timestamp.fromMillis(
      now.toMillis() + SNAPSHOT_TTL_HOURS * 60 * 60 * 1000);

  // Places already claimed by a PUBLISHED owner venue: the owner's real
  // card must win, so this function never also emits a bare Foursquare stub
  // for them. The consumer app dedupes on placeId too, but suppressing the
  // stub at the source is the authoritative guarantee (and keeps snapshots
  // smaller). Unpublished venues are intentionally NOT excluded — until an
  // owner publishes, their card isn't live, so the stub is the right
  // fallback. `.select` fetches only placeId, so this is one cheap read.
  const claimedSnap = await db
      .collection("venues")
      .where("published", "==", true)
      .select("placeId")
      .get();
  const claimedPlaceIds = new Set();
  claimedSnap.forEach((doc) => {
    const placeId = doc.get("placeId");
    if (placeId) claimedPlaceIds.add(placeId);
  });

  let succeeded = 0;
  let billedCalls = 0;
  let premiumCalls = 0;
  let refusedCalls = 0;
  let photoCount = 0;
  let venueCount = 0;
  // Once ONE district proves the account has no Premium credits, stop asking
  // for photos for the rest of the run. Without this the fallback would double
  // every district's call count (11 → 22) to learn the same thing 11 times.
  let photosAvailable = true;
  const enrichFor = enrichmentGate();

  // Sequential on purpose: a handful of districts a day needs no
  // concurrency, and serial calls stay well clear of Foursquare's limits.
  for (const district of batch) {
    try {
      const result = await searchDistrict(
          district, apiKey, photosAvailable, enrichFor(district.id));
      billedCalls += result.billed;
      refusedCalls += result.refused;
      if (result.photosIncluded) premiumCalls += result.billed;
      if (!result.photosIncluded) photosAvailable = false;

      // Drop stubs for venues an owner has already published (their card
      // replaces the auto-generated one).
      let venues = result.venues
          .filter((v) => !claimedPlaceIds.has(v.placeId));

      const snapshotRef = db.collection("districtVenues").doc(district.id);
      if (!result.photosIncluded) {
        // Out of credits: keep the photos the last run saved.
        const old = (await snapshotRef.get()).data()?.venues ?? [];
        const photos = new Map(old.map((v) => [v.placeId, v.photoUrl]));
        venues = venues.map((v) => photos.get(v.placeId) ?
          {...v, photoUrl: photos.get(v.placeId)} : v);
      }

      await snapshotRef.set({
        districtId: district.id,
        name: district.name,
        center: district.center,
        radiusM: district.radiusM,
        venues,
        source: "foursquare",
        fetchedAt: now,
        expiresAt,
      });

      succeeded += 1;
      venueCount += venues.length;
      const withPhoto = venues.filter((v) => v.photoUrl).length;
      photoCount += withPhoto;
      // First-run verification aid: printing a few venue NAMES makes a
      // wrong category filter (e.g. coffee shops instead of bars) obvious
      // in the logs without opening Firestore.
      const sampleNames = venues.slice(0, 5).map((v) => v.name).join(", ");
      logger.info(
          `refreshDistrictVenues: ${district.id} → ${venues.length} venues, ` +
              `${withPhoto} with photos` +
              (sampleNames ? ` (${sampleNames})` : ""));
    } catch (error) {
      // One bad district must not abort the rest — a stale snapshot for the
      // others beats no snapshot.
      logger.error(`refreshDistrictVenues: ${district.id} failed`, error);
    }
  }

  if (venueCount > 0 && photoCount === 0) {
    logger.warn(
        "refreshDistrictVenues: NO venue got a photo. Expected if the " +
        "Foursquare org has no credits (photos is a Premium field with no " +
        "free allowance) — add credits and the next run picks them up.");
  }

  // Record this run's Foursquare spend so the admin console can track it.
  // BILLED calls only, split by rate: a refused Premium attempt costs nothing
  // and is excluded, because the free Pro allowance is 500/month and this
  // function alone spends ~330 of it — there is no headroom for phantom calls.
  // Best-effort: a usage-write failure must never fail the refresh.
  await recordFoursquareUsage(db, "refresh", billedCalls, premiumCalls)
      .catch(() => {});

  // Rewrite the client-facing index LAST, from the districts that exist, so
  // locating a user costs a single read no matter how many districts there
  // are.
  await db.collection("districtIndex").doc("current").set({
    districts: batch.map((d) => ({
      id: d.id,
      name: d.name,
      center: d.center,
      radiusM: d.radiusM,
    })),
    updatedAt: now,
  });

  logger.info(
      `refreshDistrictVenues: ${succeeded}/${batch.length} districts ` +
          `refreshed, ${venueCount} venues, ${photoCount} with photos ` +
          `(${billedCalls} calls billed — ${premiumCalls} Premium, ` +
          `${billedCalls - premiumCalls} Pro` +
          (refusedCalls ? `; ${refusedCalls} Premium refused, unbilled` : "") +
          ")");

  return {
    succeeded,
    attempted: batch.length,
    calls: billedCalls,
    premiumCalls,
    refusedCalls,
    venues: venueCount,
    photos: photoCount,
    photosAvailable,
  };
}

exports.runDistrictRefresh = runDistrictRefresh;

/**
 * Whether a district gets the enrichment fields this run. Reads the params
 * once per run; see the FSQ_ENRICH_* note above for the three conditions.
 *
 * @return {function(string): boolean} Predicate on district id.
 */
function enrichmentGate() {
  const stubsOn = FSQ_ENRICH_STUBS.value() === true;
  const on = stubsOn &&
      FSQ_ENRICH_VERIFIED_FOR.value().trim() === PLACES_API_VERSION;
  const canary = FSQ_ENRICH_CANARY.value()
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);
  if (stubsOn && !on) {
    logger.warn(
        "refreshDistrictVenues: FSQ_ENRICH_STUBS is on but " +
        `FSQ_ENRICH_VERIFIED_FOR is not ${PLACES_API_VERSION}; enrichment stays off`);
  }
  return (districtId) =>
    on && (canary.length === 0 || canary.includes(districtId));
}

/**
 * Runs one Place Search for a district, requesting a photo per venue.
 *
 * Premium rate when photos are requested (see header). Falls back to a Pro call
 * without photos on a 429, so an org without credits still gets a working deck.
 *
 * @param {Object} district District config doc (center, radiusM, categoryIds?).
 * @param {string} apiKey Foursquare service key.
 * @param {boolean} [wantPhotos] False to skip the Premium attempt entirely —
 *   the caller sets this once one district has proven there are no credits, so
 *   the rest of the run doesn't pay a wasted call each to learn the same thing.
 * @param {boolean} [enrich] True to also request ENRICH_FIELDS. Honoured only
 *   on the Premium (photos) request; the no-photos Pro request never has them.
 * @return {Promise<{venues: Array<Object>, billed: number, refused: number,
 *   photosIncluded: boolean}>} Stubs found, billed request count (always 1),
 *   whether a Premium attempt was refused, and whether the answer had photos.
 */
async function searchDistrict(district, apiKey, wantPhotos = true, enrich = false) {
  const call = async (fields) => {
    const params = new URLSearchParams({
      ll: `${district.center.latitude},${district.center.longitude}`,
      radius: String(district.radiusM),
      // Foursquare caps `limit` at 50.
      limit: String(Math.min(MAX_VENUES_PER_DISTRICT, 50)),
      fsq_category_ids: (district.categoryIds ?? NIGHTLIFE_CATEGORY_IDS)
          .join(","),
      fields,
    });

    return fetch(`${PLACES_SEARCH_URL}?${params}`, {
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "X-Places-Api-Version": PLACES_API_VERSION,
        "accept": "application/json",
      },
    });
  };

  let refused = 0;
  let photosIncluded = wantPhotos;
  let response = await call(wantPhotos ?
    (enrich ? `${PLACE_FIELDS},${ENRICH_FIELDS}` : PLACE_FIELDS) :
    PLACE_FIELDS_NO_PHOTOS);

  // GRACEFUL DEGRADATION, and the reason this function still works on an
  // account with no Foursquare credits. `photos` is a PREMIUM field and Premium
  // has no free allowance, so an org without credits answers 429 with "no API
  // credits remaining". Without this fallback that would throw for every
  // district, no snapshot would be rewritten, and once the 36h expiresAt
  // lapsed the consumer deck would empty out — a photo upgrade taking the whole
  // deck down with it. Retrying without `photos` keeps the deck alive and
  // simply means cards fall back to their 🍸 placeholder until credits exist.
  if (response.status === 429 && photosIncluded) {
    logger.warn(
        `refreshDistrictVenues: ${district.id} premium (photos) call refused ` +
        "— retrying at Pro rate without photos. Add Foursquare credits to " +
        "enable photos; no redeploy needed.");
    photosIncluded = false;
    refused = 1;
    // ENRICH_FIELDS are Premium too, so they are dropped with photos.
    response = await call(PLACE_FIELDS_NO_PHOTOS);
  }
  const enrichIncluded = enrich && photosIncluded;

  if (!response.ok) {
    throw new Error(`Foursquare ${response.status}: ${await response.text()}`);
  }

  const body = await response.json();
  const venues = (body.results ?? [])
      .map((place) => toStubVenue(place, enrichIncluded))
      .filter((v) => v !== null)
      .slice(0, MAX_VENUES_PER_DISTRICT);

  // `billed` is always 1: exactly one request returned data. A refused Premium
  // attempt is reported separately and NOT billed — it costs nothing and must
  // not consume the free allowance.
  return {venues, billed: 1, refused, photosIncluded};
}

/**
 * Exactly ONE photo URL for a place, or null.
 *
 * Foursquare returns photos as `prefix` + `suffix` halves the caller joins
 * around a size. We take the first — Foursquare orders by its own quality
 * ranking — and store the assembled URL so the app never sees this format.
 *
 * NOTE: read from `place.photos` only. `place.categories[].icon` also carries
 * prefix/suffix pairs, and using one would put a generic category glyph on the
 * card instead of a photo of the venue.
 *
 * @param {Array<object>} photos Raw photos array from the place payload.
 * @return {?string} Ready-to-render URL, or null when there is no usable photo.
 */
function firstPhotoUrl(photos) {
  if (!Array.isArray(photos)) return null;
  for (const photo of photos) {
    if (photo?.prefix && photo?.suffix) {
      return `${photo.prefix}${PHOTO_SIZE}${photo.suffix}`;
    }
  }
  return null;
}

/**
 * Converts a Foursquare place into the mobile app's StubVenue shape.
 *
 * placeId is the Foursquare `fsq_place_id` — and ONLY that. The consumer app
 * dedupes stubs against owner-created venues on this exact key
 * (src/services/venueService.ts) and its type declares it as fsq_place_id
 * (src/types.ts). Falling back to the legacy v3 `fsq_id` would emit a
 * different-namespace ID that could never match an owner venue, so a place
 * missing fsq_place_id is dropped rather than mis-keyed.
 * @param {Object} place One Foursquare Place Search result.
 * @param {boolean} [enrich] True when the request named ENRICH_FIELDS.
 * @return {?Object} StubVenue, or null when it lacks an id or coordinates.
 */
function toStubVenue(place, enrich = false) {
  const placeId = place.fsq_place_id;
  const latitude = place.latitude ?? place.geocodes?.main?.latitude;
  const longitude = place.longitude ?? place.geocodes?.main?.longitude;

  // Coordinates are non-negotiable: without them the venue can't be distance
  // filtered or mapped, and the app's resolver falls back to a dummy pin.
  if (!placeId ||
      typeof latitude !== "number" ||
      typeof longitude !== "number") {
    return null;
  }

  // COMPLIANCE: X18 places never enter the shared deck. An owner reaches the
  // deck only by claiming a venue in the Creator webapp, which puts the FPB
  // distributor-licence terms in front of them (Settings → Legal & Compliance);
  // an auto-created stub bypasses that entirely. Distinct from the taxonomy
  // question below — this is a licensing gate, not a vocabulary gap.
  if (isAdultVenue(place.categories)) return null;

  const categories = normalizeCategories(place.categories);
  const photoUrl = firstPhotoUrl(place.photos);

  // `category`/`categories` are OMITTED, never defaulted, when nothing maps.
  // A `category: "bar"` fallback used to hide here, and it silently mislabelled
  // every unmapped nightlife place — comedy clubs, casinos, hookah bars — as a
  // bar, so all of them matched the `bar` chip. It also made normalizeCategories'
  // documented contract unreachable: returning [] is supposed to leave a venue
  // untagged so the app's lenient filter path keeps it, but the app unions the
  // singular `category` into its tag list, so a defaulted value meant no stub
  // was ever untagged. Omitting the keys is what actually delivers that path.
  return {
    placeId,
    name: place.name ?? "Unnamed venue",
    address: place.location?.formatted_address ??
      place.location?.address ?? "",
    ...(categories.length ?
      {category: categories[0], categories} :
      {}),
    // Absent when the place has no photo — the card falls back to 🍸 rather
    // than rendering a broken image. Never written as null: the app tests
    // presence, and inflateStub maps this straight into `images[]`.
    ...(photoUrl ? {photoUrl} : {}),
    latitude,
    longitude,
    // Omitted (never false) when no marker matches: absent means "unknown".
    // Categories are a default field, so this runs with or without enrichment.
    ...(isLgbtqVenue(place.categories) ? {lgbtqFriendly: true} : {}),
    ...(enrich ? enrichmentFields(place) : {}),
  };
}

/**
 * The Night Engine enrichment fields for one place. Every field is OMITTED
 * when Foursquare's value is missing or out of range — Firestore must never
 * receive undefined, and the app treats absence as "unknown".
 *
 * @param {Object} place One Foursquare Place Search result.
 * @return {Object} Subset of {hours, rating, ratingSource, fsqPopularity,
 *   priceTier}.
 */
function enrichmentFields(place) {
  const fields = {};
  const hours = toOperatingHours(place.hours);
  if (hours) fields.hours = hours;
  if (typeof place.rating === "number" && place.rating >= 0 && place.rating <= 10) {
    fields.rating = Math.round(place.rating * 5) / 10; // 0–10 → 0–5, one decimal
    fields.ratingSource = "foursquare";
  }
  if (typeof place.popularity === "number" && place.popularity >= 0 && place.popularity <= 1) {
    fields.fsqPopularity = place.popularity;
  }
  if (Number.isInteger(place.price) && place.price >= 1 && place.price <= 4) {
    fields.priceTier = place.price;
  }
  return fields;
}

// Foursquare `hours.regular[].day`: 1 = Monday … 7 = Sunday.
const FSQ_DAYS = [null, "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

/**
 * Foursquare hours → the app's OperatingHours (src/types.ts). Days missing
 * from `regular` are closed.
 *
 * @param {Object} hours Foursquare place.hours.
 * @return {?Object} Week keyed by day name, or null with no usable window.
 */
function toOperatingHours(hours) {
  const regular = hours?.regular;
  if (!Array.isArray(regular) || regular.length === 0) return null;

  const week = {};
  for (const name of FSQ_DAYS.slice(1)) week[name] = {open: "", close: "", closed: true};
  for (const slot of regular) {
    const name = FSQ_DAYS[slot?.day];
    const open = toClock(slot?.open);
    const close = toClock(slot?.close);
    if (!name || !open || !close) continue;
    // shortcut: split windows (lunch + night) collapse to first open → last
    // close, because the card shows one window; revisit if day-time ranking matters.
    if (week[name].closed) week[name] = {open, close, closed: false};
    else week[name].close = close;
  }
  return Object.values(week).some((day) => !day.closed) ? week : null;
}

/**
 * Foursquare clock string to the app's format.
 *
 * @param {string} value "HHMM", or "+HHMM" for past midnight.
 * @return {?string} "HH:MM", or null when malformed.
 */
function toClock(value) {
  const match = /^\+?(\d{2})(\d{2})$/.exec(String(value ?? ""));
  if (!match || Number(match[1]) > 24 || Number(match[2]) > 59) return null;
  return `${match[1] === "24" ? "00" : match[1]}:${match[2]}`;
}

// Foursquare labels for LGBTQ+ venues. Substring matches on the raw taxonomy,
// like ADULT_CATEGORY_MARKERS. ⚠️ Check the live category names before the
// first run: a name nobody matches just leaves the flag off.
const LGBTQ_CATEGORY_MARKERS = ["gay bar", "gay club", "lgbt", "queer"];

/**
 * True when any raw Foursquare label marks an LGBTQ+ venue.
 *
 * @param {Array<Object>} rawCategories Foursquare place.categories.
 * @return {boolean} True when any label matches an LGBTQ+ marker.
 */
function isLgbtqVenue(rawCategories) {
  return (rawCategories ?? []).some((entry) => {
    const name = entry?.name?.trim().toLowerCase();
    if (!name) return false;
    return LGBTQ_CATEGORY_MARKERS.some((marker) => name.includes(marker));
  });
}

// Foursquare labels that mean "adult entertainment". Matched as substrings
// against the raw taxonomy, before normalizeCategories drops anything it can't
// map — the point is to recognise these places, not to categorise them.
const ADULT_CATEGORY_MARKERS = [
  "adult",
  "strip club",
  "stripclub",
  "gentlemen's club",
  "gentlemens club",
  "sex shop",
  "brothel",
];

/**
 * True when a Foursquare place is adult entertainment and must be kept out of
 * the shared district cache.
 *
 * @param {Array<Object>} rawCategories Foursquare place.categories.
 * @return {boolean} True when any label matches an adult marker.
 */
function isAdultVenue(rawCategories) {
  return (rawCategories ?? []).some((entry) => {
    const name = entry?.name?.trim().toLowerCase();
    if (!name) return false;
    return ADULT_CATEGORY_MARKERS.some((marker) => name.includes(marker));
  });
}

// Foursquare's taxonomy → the app's VENUE_CATEGORIES vocabulary. Load-bearing
// for the deck's genre filter, not cosmetic: applyProFilters is lenient only
// toward venues with NO tags, so an unmapped "Nightclub" tag is judged against
// the user's "club" chip and silently dropped. Keep this in sync with the app.
const CATEGORY_ALIASES = {
  "bar": "bar",
  "beer bar": "bar",
  "beer garden": "bar",
  // Its own category, not a generic bar. ALIASES_BY_SPECIFICITY sorts
  // longest-first, so this beats the "bar" substring rather than being
  // swallowed by it.
  "sports bar": "sports bar",
  "dive bar": "bar",
  // LGBTQ+ venues keep their venue TYPE here; the LGBTQ+ signal travels only
  // as lgbtqFriendly (isLgbtqVenue), never as a category.
  "gay bar": "bar",
  "hotel bar": "bar",
  "karaoke bar": "bar",
  "nightclub": "club",
  "night club": "club",
  "discotheque": "club",
  "club": "club",
  "gay club": "club",
  "lounge": "lounge",
  "hookah lounge": "lounge",
  "pub": "pub",
  "gastropub": "pub",
  "irish pub": "pub",
  "cocktail bar": "cocktail bar",
  "speakeasy": "cocktail bar",
  "whisky bar": "cocktail bar",
  "wine bar": "wine bar",
  "winery": "wine bar",
  "rooftop bar": "rooftop",
  "rooftop": "rooftop",
  "music venue": "live music",
  "jazz club": "live music",
  "rock club": "live music",
  "live music venue": "live music",
  // `restaurant` is in BOTH vocabularies but had no alias at all, so no stub
  // could ever carry it — selecting the restaurant chip excluded every
  // auto-created venue.
  "restaurant": "restaurant",
  "gastro restaurant": "restaurant",
};

// Longest alias first: plain "bar" is a substring of "cocktail bar", so naive
// key order would bucket every cocktail bar as a generic bar.
const ALIASES_BY_SPECIFICITY = Object.entries(CATEGORY_ALIASES)
    .sort((a, b) => b[0].length - a[0].length);

/**
 * Folds Foursquare's category labels into the app's canonical vocabulary,
 * de-duped and capped at three. Returns [] when nothing maps — an untagged
 * venue then keeps applyProFilters' lenient path instead of being excluded by
 * a vocabulary mismatch it had no say in.
 * @param {Array<Object>} rawCategories Foursquare place.categories.
 * @return {Array<string>} Canonical app categories (at most 3).
 */
function normalizeCategories(rawCategories) {
  const mapped = new Set();
  for (const entry of rawCategories ?? []) {
    const name = entry?.name?.trim().toLowerCase();
    if (!name) continue;

    const exact = CATEGORY_ALIASES[name];
    if (exact) {
      mapped.add(exact);
      continue;
    }
    // Fall back to a substring hit so unseen labels ("Cocktail Bar & Grill")
    // still land in the right bucket.
    for (const [alias, canonical] of ALIASES_BY_SPECIFICITY) {
      if (name.includes(alias)) {
        mapped.add(canonical);
        break;
      }
    }
  }
  return [...mapped].slice(0, 3);
}

// Pure helper, exported for the offline self-check (check-functions.js).
exports._pure = {toStubVenue};
