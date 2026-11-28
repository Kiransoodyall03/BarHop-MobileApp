# Grill — BarHop monetisation + R10k ad spend
Date: 2026-11-27 · Goal: decide how BarHop finally makes money and how to spend R10k on advertising.

## What the repo already says
- Three revenue lines built: consumer Pro (RevenueCat, R49.99/mo · R499/yr, 7-day trial), AdMob (free tier), B2B venue-owner dashboard (Creator webapp).
- Per DEPLOYMENT-READINESS (Jul-26): hard blockers — revenueCatWebhook undeployed, RevenueCat Android key unset, Play subscription not created → nobody can pay.
- Venue data: 11 JHB districts seeded; Cape Town + Durban pending.

## Summary / key decisions
(running)

## Q&A log

## Open flags
### Q1 — Can anyone pay today?
- Captured: Live on Play. Foursquare credits have run out. User is "pretty sure" Pro buying works, but it hasn't been confirmed.
- Recommended vs chosen: Other
- Flags: Pro purchase not verified end to end. Foursquare outage may leave the deck empty or stale.
### Q2 — Foursquare (answered from code)
- Cost is per district, not per user: a cron job runs every 2 days across 22 districts (11 GP, 6 CPT, 5 DBN), at most 50 places each, so roughly 330 calls a month.
- When credits run out, the deck does NOT go empty. The app never reads `expiresAt`, so users keep seeing the last snapshot, which gets staler over time (closed venues, wrong hours).
- Live Firestore not checked (no admin credentials on this machine).
- Flag: top-up cost per month unknown. User to check the Foursquare billing page.
### Q3 — Who pays
- Captured: Venues (B2B) are the primary target. The R10k builds user density so there's something to sell to venues.
- Recommended vs chosen: took recommendation
### Q4 — Traction
- Captured: Near zero. Fewer than ~100 active users and no venues on the dashboard.
- Recommended vs chosen: took recommendation
### Q5 — Beachhead
- Captured: Rosebank, Parkhurst and Melville (three districts close together in northern JHB, not one).
- Recommended vs chosen: Other
- Flag: three districts splits the spend about three ways. Decide whether to run them in phases or all at once.
### Q6 — Venue offer
- Captured: 30-day free pilot, then R750/mo for a boosted deck spot, a featured promo night and a weekly swipe report.
- Recommended vs chosen: took recommendation
- Code check: Creator boost and Featured already exist in src/deck/score.ts. clickThroughs writer now in swipeService.ts:238.
### Q7 — Spend mix
- Captured: ~R4k geofenced Instagram/TikTok install ads (Thu–Sat evenings) · ~R4k co-funded pilot-venue nights (free first drink with BarHop) · ~R2k QR table talkers + 2–3 micro-influencers.
- Recommended vs chosen: took recommendation
### Q8 — Success test
- Captured: 6-week sprint. Week 6 bar is at least 2 of 3 pilots paying R750/mo and 300+ local weekly actives. Stop spending if it misses.
- Recommended vs chosen: took recommendation
### Q9 — Owner
- Captured: User sells to venues in person (about 2 evenings a week).
- Recommended vs chosen: took recommendation

## Summary
9 questions asked · 1 answered from code · 6 took the recommendation.
Open flags: Foursquare top-up cost per month (user to check billing) · Pro purchase never tested for real · liquor-ad rules for drink promos (ARA code, 18+ ad targeting).
