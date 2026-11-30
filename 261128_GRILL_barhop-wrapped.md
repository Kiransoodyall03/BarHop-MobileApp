# Grill: BarHop Wrapped
Date: 2026-11-28
Goal: decide how BarHop Wrapped should work, so that it keeps people using the app steadily.

## What we found before asking
- No code for Wrapped, visits, streaks or recaps exists yet. The only matches in the repo are unrelated.
- The Memory Map plan includes a `visits/{uid}_{venueId}_{nightKey}` collection, but a visit is only written when the user opens the camera. Wrapped would then miss nights with no photo.
- `nightKeyFor()` (SAST, 06:00 cutoff) is planned as the only place a night key is computed.

## Summary / key decisions
The brief is in WRAPPED_BRIEF.md. 10 questions, 7 took the recommendation (Q2 chose another option, Q3 was multi-select, Q10 was free text).

### Q10 Launch
- Captured: no 2026 annual Wrapped; that waits until next year. Every layer ships ready and working in the next update. The user base is small, so the risk is low.
- Recommended vs chosen: Other (free text).

## Q&A log
### Q1 Cadence
- Captured: layered. A recap card the morning after each night out, a monthly mini-Wrapped, and the annual Wrapped in December.
- Recommended vs chosen: took the recommendation.
### Q2 Visit data
- Captured: a visit is recorded automatically after the 15-minute dwell (background geofence), with or without a photo. Users who decline background location get a manual "Check in" button, checked against foreground GPS near the venue.
- Recommended vs chosen: picked another option (auto + manual check-in).
- Flag: this changes the Memory Map plan's step 2. Write the visit on dwell, not when the camera opens.
### Q3 Stats
- Captured: all four groups. Venues and nights; photos and likes; squad and the people you went out with; a persona label and percentile rankings.
- Recommended vs chosen: multi-select, no single recommendation.
### Q4 Stats per layer
- Captured: escalating. Morning-after: last night's venues, photos and who you were with. Monthly: top venue, nights, most-liked photo, crew. Annual: everything, with the persona and percentile rankings as the finale.
- Recommended vs chosen: took the recommendation.
### Q5 Format
- Captured: the morning-after recap is a single shareable card. Monthly and annual are full-screen 9:16 tap-through slides, each one shareable, ending on a summary card.
- Recommended vs chosen: took the recommendation.
### Q6 Compute
- Captured: hybrid. The morning-after card is computed on the phone from the user's own data. Monthly and annual come from a scheduled cloud function writing wrapped/{uid}_{period} docs, which also covers percentiles and personas (same pattern as publishVenuePopularity.js).
- Recommended vs chosen: took the recommendation.
### Q7 Trigger
- Captured: push plus an in-app badge. Morning-after push around 11:00 the next day, only after a recorded visit. Monthly push on the 1st. Annual push plus an early-December teaser countdown. A profile badge until viewed. Each push can be turned off.
- Recommended vs chosen: took the recommendation.
### Q8 Pro tier
- Captured: every layer is free and shareable. Pro adds deeper stats, custom card themes, and watermark-free shares. Free shares carry the BarHop brand.
- Recommended vs chosen: took the recommendation.
### Q9 Privacy
- Captured: Wrapped is visible only to its owner until they share it. The crew slide names only mutual friends, showing name and avatar only, never their stats. Users can hide any venue or night. Private photos never appear on a shared card.
- Recommended vs chosen: took the recommendation.

## Open flags
- Resolved: BRIEF.md now allows the combined Memory Map + Wrapped release.
