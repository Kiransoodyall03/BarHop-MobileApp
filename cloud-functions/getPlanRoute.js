/* eslint-disable max-len, valid-jsdoc, require-jsdoc -- ported from BarHop-MobileApp/cloud-functions, which documents with plain comments */

// ─────────────────────────────────────────────────────────────────────────────
// getPlanRoute — the street route between a plan's stops, from Google's Routes API.
//
// ⚠️  THIS FILE DOES NOT DEPLOY FROM THIS REPO. Copy it into the Creator webapp
//     repo's functions/ directory and export it from index.js:
//         exports.getPlanRoute = require("./getPlanRoute").getPlanRoute;
//
//     Set the key FIRST: an unset secret blocks every other deploy there too.
//         firebase functions:secrets:set GOOGLE_ROUTES_API_KEY
//         firebase deploy --only functions:getPlanRoute
//
// Nothing Google returns is stored. Its terms allow keeping only map points, for
// 30 days, and never showing them on a non-Google map: iPhones (Apple Maps) must
// not call this.
//
// Cost: one "Compute Routes Essentials" call, 10,000 free a month and then $5 per
// 1,000 (Dec 2026). A quota of 300 requests a day on the Routes API in Google
// Cloud keeps it free; past it this fails and the app draws a straight line.
// ─────────────────────────────────────────────────────────────────────────────

const {onCall, HttpsError} = require("firebase-functions/v2/https");
const {defineSecret} = require("firebase-functions/params");
const {logger} = require("firebase-functions/v2");
const admin = require("firebase-admin");

const GOOGLE_ROUTES_API_KEY = defineSecret("GOOGLE_ROUTES_API_KEY");
const MAX_STOPS = 12; // 10 stops between the ends: more is billed at a higher rate
const MAX_PER_DAY = 60; // per person, so nobody can run up the bill

const isPoint = (p) =>
  Number.isFinite(p?.latitude) && Math.abs(p.latitude) <= 90 &&
  Number.isFinite(p?.longitude) && Math.abs(p.longitude) <= 180;

const waypoint = ({latitude, longitude}) => ({location: {latLng: {latitude, longitude}}});

/** Counts this call; false once today's are used up. Deleted with the account, under users/{uid}. */
async function takeOne(uid, name, max) {
  const db = admin.firestore();
  const ref = db.doc(`users/${uid}/limits/${name}`);
  const day = new Date().toISOString().slice(0, 10);
  return db.runTransaction(async (tx) => {
    const last = (await tx.get(ref)).data();
    const count = last?.day === day ? last.count : 0;
    if (count >= max) return false;
    tx.set(ref, {day, count: count + 1});
    return true;
  });
}

exports.getPlanRoute = onCall({secrets: [GOOGLE_ROUTES_API_KEY]}, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in first.");
  const {stops, walk} = request.data ?? {};
  if (!Array.isArray(stops) || stops.length < 2 || stops.length > MAX_STOPS || !stops.every(isPoint)) {
    throw new HttpsError("invalid-argument", "Send 2 to 12 stops.");
  }
  if (!(await takeOne(uid, "routes", MAX_PER_DAY))) throw new HttpsError("resource-exhausted", "Too many routes today.");

  const points = stops.map(waypoint);
  let route;
  try {
    const response = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": GOOGLE_ROUTES_API_KEY.value(),
        "X-Goog-FieldMask": "routes.polyline.encodedPolyline,routes.legs.duration",
      },
      body: JSON.stringify({
        origin: points[0],
        destination: points[points.length - 1],
        intermediates: points.slice(1, -1),
        polylineQuality: "HIGH_QUALITY",
        // Google refuses a routing preference on walking routes. Traffic-aware costs double.
        ...(walk === true ? {travelMode: "WALK"} : {travelMode: "DRIVE", routingPreference: "TRAFFIC_UNAWARE"}),
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`Routes API ${response.status}: ${(await response.text()).slice(0, 300)}`);
    route = (await response.json()).routes?.[0];
  } catch (error) {
    logger.error("getPlanRoute: lookup failed", error);
    throw new HttpsError("unavailable", "Could not get the route.");
  }
  if (!route?.polyline?.encodedPolyline) throw new HttpsError("not-found", "No route between these stops.");
  return {
    line: route.polyline.encodedPolyline,
    legSeconds: (route.legs ?? []).map((leg) => parseInt(leg.duration, 10) || 0),
  };
});

exports.takeOne = takeOne; // index.js limits venue searches with it
