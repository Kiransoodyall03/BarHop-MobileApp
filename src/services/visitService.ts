// Contract 1 (MEMORY_MAP_WRAPPED_PLAN.md, Two-developer slices).
// Slice A implements these; slice B (map FAB, postMemory) calls only these.
// Change the signatures only by agreement between both slices.

export type VisitSource = 'dwell' | 'checkin';

export interface VisitTonight {
  id: string; // `${uid}_${venueKey}_${nightKey}`
  venueKey: string;
  source: VisitSource;
  arrivedAt: number; // ms since epoch
}

function notImplemented(name: string): never {
  throw new Error(`${name} is not implemented yet (slice A)`);
}

// Tonight's visits from the device record and the unsent queue, so it works offline.
export async function visitsTonight(): Promise<VisitTonight[]> {
  return notImplemented('visitsTonight');
}

// Records a GPS-checked visit at a venue within 50 m (shows a picker if several).
export async function checkIn(): Promise<void> {
  return notImplemented('checkIn');
}

// Writes queued visits to Firestore. postMemory awaits it, because the
// memories create rule needs the visit doc to exist.
export async function flushVisitQueue(): Promise<void> {
  return notImplemented('flushVisitQueue');
}
