// Public surface of src/deck. Owner: A (ENGINE). Other owners import from here
// (or from the named module); nothing outside src/deck imports engine internals.

export * from './types';
export { DEFAULT_DECK_CONFIG, HALF_LIFE_DAYS, REACH_KM, normalizeDeckConfig } from './config';
export { VIBE_MODES } from './vocab';
export { momentOf, nextRolloverAt, nightKeyOf } from './time';
export { featuresOf, imageKeysOf } from './features';
export {
  applySignal,
  applySwipe,
  deleteTaste,
  emptyTaste,
  enableLearning,
  replayTaste,
  resetTaste,
  undoSwipe,
  withConsent,
  withVibe,
} from './taste';
export {
  buildDeck,
  createSession,
  effectiveVibe,
  forgetVerdict,
  recordVerdict,
  rerankTail,
  setAnchor,
} from './engine';
export { explain } from './explain';
export { implicitWeight, isConsideredPass } from './signals';
export { createDeckSession, lockedVenueCount } from './session';
export {
  applyWriteToHistory,
  buildSwipeWrite,
  fromRemoteTaste,
  historyFrom,
  lookupHistory,
  normalizeSwipeRecord,
  resetGate,
  resolveTaste,
  toMs,
  toRemoteTaste,
} from './records';
export { computeReach, DEFAULT_CENTRE, FIX_WAIT_MS, FRESH_FIX_MS, USABLE_FIX_MS } from './reach';
