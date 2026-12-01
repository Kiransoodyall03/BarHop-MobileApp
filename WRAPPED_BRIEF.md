# BRIEF: BarHop Wrapped
Confirmed in a grill on 2026-11-28. The full Q&A is in `261128_GRILL_barhop-wrapped.md`. The build plan is `MEMORY_MAP_WRAPPED_PLAN.md`.

## What we're building
Recaps of a user's nights out, delivered in three layers, to keep people using the app steadily and to get them shared on WhatsApp and IG stories.

**Who it's for:** BarHop app users. The user base is small right now, so the first rollout is low-risk.

## Scope: all of it ships complete in the next app update
1. **Visit recording.** This is the foundation.
   - A visit is written automatically after a **15-minute dwell within 50 m of a venue**, using background geofencing. A photo is **not** required.
   - Users who decline background location get a manual **Check in** button, checked against foreground GPS near the venue.
   - Visits are stored as `visits/{uid}_{venueId}_{nightKey}`, with the night key from `nightKeyOf()` in `src/deck/time.ts` (SAST, 05:00 cutoff, the clock the app already uses; decided 2026-11-29).
   - Ask for background location by selling Wrapped ("so we can build your year in nightlife").
   - This replaces the Memory Map plan's "write the visit when the camera opens".
2. **Morning-after card.** One shareable card: last night's venues, your photos, and who you were with.
   - Computed **on the phone** from the user's own data.
3. **Monthly Wrapped.** Full-screen 9:16 tap-through slides, each one shareable, ending on a summary card.
   - Shows top venue, nights out, most-liked photo and your crew.
4. **Annual Wrapped.** The same slide format, with everything from the monthly Wrapped plus a persona label and percentile rankings as the finale.
   - Monthly and annual are computed by a **scheduled cloud function** into `wrapped/{uid}_{period}`, following the `publishVenuePopularity.js` pattern.
5. **Notifications.**
   - Morning-after push around 11:00 the next day, only after a recorded visit.
   - Monthly push on the 1st.
   - Annual push plus an early-December teaser.
   - A profile badge until the recap is viewed.
   - Each push can be turned off.
6. **Pro.** Every layer is free and shareable. Pro adds deeper stats, custom card themes and a footer-free view in the app. Every share carries the BarHop brand and QR code, Pro included (changed 2026-12-01).
7. **Privacy.**
   - Wrapped is private until the owner shares it.
   - The crew slide names only mutual friends, showing name and avatar only, never their stats.
   - Users can hide any venue or night.
   - Private photos never appear on a shared card.

## What we're not doing
- Note: this overrides "no new features before week 6" in BRIEF.md (the R10k ad brief). On 2026-11-28 the user chose to ship Wrapped, Memory Map and the venue pilot together as one release.
- **No 2026 annual Wrapped.** The first annual Wrapped goes out in December 2027. The code ships now, ready and tested.
- No Wrapped built from swipes or itineraries. Wrapped only uses real visits.
- Friends can't browse each other's Wrapped.

## Must never be guessed
- The night boundary: always `nightKeyOf()`, never computed inline.
- Whether a visit is real: dwell or GPS-checked check-in only. Rankings come from server-side data only.
- Whose data appears: private items and non-mutual friends never show up on a shared card.

## Depends on
- The Memory Map plan (photos, likes, `nightKeyOf`). Photo slides can show an empty state until a user has photos.
- A new dev-client build (background location and geofencing don't work in Expo Go).

## How we'll check it
- Seed a test user with fake visits, run the function, and check that the monthly and annual docs and slides render correctly.
- A morning-after card appears after a mocked 15-minute dwell on a device.
- Shares reach WhatsApp and an IG story.
- Rules tests: another user can't read `wrapped/{uid}_*`, and a client write to `wrapped` is denied.
