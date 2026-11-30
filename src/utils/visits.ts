// Visit rules shared by both slices (MEMORY_MAP_WRAPPED_PLAN.md, step 3).
// Slice A owns this file and adds nextDwell, venuesWithin and needsRecentre.

export const DWELL_MS = 15 * 60 * 1000;
export const VISIT_RADIUS_M = 50;
export const FENCE_RADIUS_M = 150;
export const VISIT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

// True once a visit is at least 15 min old and the user is within 50 m of it.
export function isVisitVerified(arrivedAt: number, now: number, distanceM: number): boolean {
  return now - arrivedAt >= DWELL_MS && distanceM <= VISIT_RADIUS_M;
}
