// Shared types for the Night Engine (src/deck) and its session layer.
//
// PURE: this folder never imports React, React Native, Firebase, Date.now(),
// argument-less new Date() or Math.random(). Time arrives as a parameter, always
// as epoch milliseconds (`now: number`). Firestore Timestamps are converted at
// the service boundary (swipeService, tasteStore, popularityService), never here.
//
// The contract for every name below is in the Night Engine BRIEF.md.

import type {
  DeckItem,
  OperatingHours,
  SwipeDirection,
  SwipeRecord,
  VenueWithId,
} from '../types';

// ── Vocabulary ──────────────────────────────────────────────────────────────

/** Pro "Tune my deck" modes. `null` everywhere means "Balanced". Venue types only, never the user's gender. */
export type VibeMode =
  | 'chill'
  | 'dinner'
  | 'bigNight'
  | 'date'
  | 'boys'
  | 'girls'
  | 'sunrise'
  | 'lgbtq';

export interface VibeModeMeta {
  id: VibeMode;
  /** Display copy, e.g. "Chill drinks", "Until Sunrise". */
  label: string;
  /** Ionicons glyph name. Typed as string so this file stays RN-free. */
  icon: string;
}

/** day 05–16, sundowner 16–19, evening 19–22, late 22–02, afterhours 02–05 (SAST). */
export type HourBand = 'day' | 'sundowner' | 'evening' | 'late' | 'afterhours';
/** Thu/Fri/Sat nights are 'weekend' (night key day, so 01:00 Saturday is Friday night). */
export type WeekPart = 'weeknight' | 'weekend';
/** The 6 taste time buckets: {day+sundowner, evening, late+afterhours} × weekpart. */
export type TimeBucket = `${'early' | 'evening' | 'late'}:${WeekPart}`;

/** 'YYYY-MM-DD' of the night's start in SAST; rolls over at 05:00 SAST. */
export type NightKey = string;

export interface MomentInfo {
  band: HourBand;
  weekPart: WeekPart;
  bucket: TimeBucket;
  nightKey: NightKey;
}

// ── Reasons and chips ───────────────────────────────────────────────────────

/** Why a judged (passed) venue is allowed back into a solo deck. */
export type ReturnReason = 'creator-look' | 'aged' | 'new-photos' | 'friend-liked';

/**
 * Chip kinds in priority order. The first four always show when earned; the
 * last five show only by margin and at most on every 2nd card.
 */
export type ChipKind =
  | 'featured'
  | 'return'
  | 'squad'
  | 'friends'
  | 'nextStop'
  | 'moment'
  | 'popular'
  | 'taste'
  | 'new';

/** At most one per card. Stored on the deck item; a visible card's chip never changes. */
export interface ReasonChip {
  kind: ChipKind;
  /** One line of display copy, e.g. "Next stop · 6 min walk". */
  text: string;
  /** Screen-reader label, e.g. "Featured, paid placement". */
  a11yLabel: string;
  /** Ionicons glyph name (string so this file stays RN-free). */
  icon: string;
}

// ── Venue features (derived once per venue per build) ───────────────────────

export interface LatLng {
  latitude: number;
  longitude: number;
}

export interface VenueFeatures {
  id: string;
  placeId: string | null;
  /** Canonical VENUE_CATEGORIES values, up to 3, primary first. */
  cats: string[];
  primaryCat: string | null;
  /** Lower-case music genres. */
  genres: string[];
  creator: boolean;
  /** Owner's explicit boolean wins; otherwise the stub's flag. */
  lgbtq: boolean;
  adult: boolean;
  /** adult || lgbtq: never a wildcard, never a taste chip. */
  sensitive: boolean;
  hasImage: boolean;
  /** imageKeysOf(venue), up to 6. */
  imgKeys: string[];
  /** Real coordinates only (a Creator venue may borrow its stub's); null = unlocatable. */
  coords: LatLng | null;
  /** Hours used for the Moment factor; null when no parseable hours. */
  hours: OperatingHours | null;
  /** Trusted values only (stub with the same placeId, or ratingSource set). */
  rating: number | null;
  fsqPopularity: number | null;
  priceTier: number | null;
  /** True when Foursquare hours are known (Creator venues: from the stub only). */
  fsqHours: boolean;
  publishedAtMs: number | null;
  /** 0..1 profile completeness (images, description, hours, links). */
  completeness: number;
}

// ── Taste ───────────────────────────────────────────────────────────────────

/** Decayed Beta counts, priors NOT included (priors come from favoriteCategories at read time). */
export interface BetaCount {
  a: number;
  b: number;
}

export interface TasteProfile {
  v: 1;
  /** Per canonical category. */
  cats: Record<string, BetaCount>;
  /** Key `${category}|${TimeBucket}`. */
  catTime: Record<string, BetaCount>;
  /** Per lower-case music genre. */
  genres: Record<string, BetaCount>;
  /** Decayed distance of liked venues from the reach centre. */
  likedKm: { sum: number; n: number };
  /** Decayed verdict count, drives the cold-start ramp. */
  n: number;
  /** Epoch ms all counts above are decayed to (half-life 45 days). */
  decayedAt: number;
}

export type LgbtqConsent = 'granted' | 'declined' | null;

/** The LGBTQ+ signal lives ONLY here, never inside TasteProfile. */
export interface LgbtqState {
  affinity: BetaCount;
  /** Epoch ms `affinity` is decayed to. */
  affinityAt: number;
  consent: LgbtqConsent;
  consentAt: number | null;
}

/**
 * The whole taste document (phone copy). All times epoch ms.
 * Deleted state: { profile:null, vibe:null, vibeUpdatedAt:null, lgbtq:null,
 * learning:false, resetAt, deletedAt } and nothing else meaningful.
 */
export interface TasteDoc {
  profile: TasteProfile | null;
  vibe: VibeMode | null;
  vibeUpdatedAt: number | null;
  updatedAt: number;
  resetAt: number | null;
  deletedAt: number | null;
  learning: boolean;
  lgbtq: LgbtqState | null;
}

/**
 * What tasteStore writes to users/{uid}/tasteProfile/current, still in epoch ms
 * (tasteStore converts *Ms / *At numbers to Timestamps). Built ONLY by
 * records.toRemoteTaste so the consent rules are testable in Node.
 */
export interface RemoteTastePayload {
  profile: TasteProfile | null;
  /** null when the vibe is 'lgbtq' and consent is not 'granted'. */
  vibe: VibeMode | null;
  vibeUpdatedAt: number | null;
  updatedAt: number;
  resetAt: number | null;
  deletedAt: number | null;
  learning: boolean;
  /** Present only when consent === 'granted'. Absent key, never null-with-data. */
  lgbtq?: LgbtqState;
  /** updatedAt + 12 months; omitted on the delete-state doc. */
  expiresAt?: number;
}

// ── Per-card signals ────────────────────────────────────────────────────────

export type LinkKind = 'phone' | 'website' | 'instagram' | 'tiktok' | 'facebook';

/** Emitted by SwipeDeck. hesitation = spring-back from >= 40 px; catch = a fling caught back. */
export interface GestureSignal {
  kind: 'hesitation' | 'catch';
  itemId: string;
  /** Peak |translateX| in px for hesitation; release velocity for catch. */
  value: number;
}

/** Everything the session observed on one card while it was on top. */
export interface CardSignals {
  venueId: string;
  /** Capped at 60 000. Clock pauses while unfocused / backgrounded / sheet open. */
  dwellMs: number;
  detailOpens: number;
  /** Longest single detail-sheet open, ms. */
  detailMaxMs: number;
  photoTaps: number;
  /** Link taps ALREADY applied to taste via applySignal (they count toward the 1.0 cap). */
  linkTaps: number;
  hesitation: boolean;
  caught: boolean;
}

/** Itinerary adds and link taps: applied immediately, outside the swipe. */
export type TasteSignal =
  | {
      kind: 'link';
      venue: VenueWithId;
      linkKind: LinkKind;
      /** Implicit weight this card has already used toward its 1.0 cap. */
      capUsed: number;
      squad: boolean;
      favoriteCategories: string[];
    }
  | {
      kind: 'itinerary';
      venue: VenueWithId;
      /** Squad itinerary adds never feed taste: engine returns an empty delta. */
      squad: boolean;
      favoriteCategories: string[];
    };

export interface SwipeInput {
  venue: VenueWithId;
  direction: SwipeDirection;
  signals: CardSignals;
  now: number;
  /** Squad mode: the whole per-card taste update is skipped (empty delta). */
  squad: boolean;
  favoriteCategories: string[];
  /** Distance from the rank centre, for likedKm (null = unknown, not counted). */
  km: number | null;
}

/**
 * Exactly what one apply added, so undo can subtract it (decayed from `at`).
 * Mirrors TasteProfile; keys absent = nothing added.
 */
export interface TasteDelta {
  venueId: string;
  kind: 'swipe' | 'link' | 'itinerary';
  at: number;
  cats: Record<string, BetaCount>;
  catTime: Record<string, BetaCount>;
  genres: Record<string, BetaCount>;
  likedKm: { sum: number; n: number };
  n: number;
  lgbtq: BetaCount | null;
  /** Implicit weight consumed toward the per-card 1.0 cap. */
  implicit: number;
  /** True when nothing was applied (learning off, deleted, squad). */
  empty: boolean;
}

// ── Swipe history (normalised swipe records) ────────────────────────────────

export interface SecondLook {
  reason: ReturnReason;
  direction: SwipeDirection;
  /** Epoch ms. */
  at: number;
  prevDirection: SwipeDirection;
}

/** A users/{uid}/swipedVenues doc normalised by records.normalizeSwipeRecord. */
export interface HistoryEntry {
  venueId: string;
  /** From the record, or derived from a `stub:` id. */
  placeId: string | null;
  direction: SwipeDirection;
  firstDirection: SwipeDirection;
  /** Epoch ms of the first swipe (never rewritten). */
  swipedAt: number;
  /** Epoch ms of the latest verdict; = swipedAt on v1 records. */
  updatedAt: number;
  /** v1 default: 1 for a left record, 0 for a right record. */
  passCount: number;
  v: 1 | 2;
  cats: string[] | null;
  genres: string[] | null;
  creator: boolean | null;
  /** Image-key baseline; null on v1 (no new-photos returns). */
  imgKeys: string[] | null;
  /** Friend-liker baseline; null on v1 or when not sharing (no friend returns). */
  friendLikesAtPass: number | null;
  secondLook: SecondLook | null;
  /** The doc exactly as read, so a rewind can write it back. */
  raw: SwipeRecord;
}

export interface SwipeHistory {
  byId: Record<string, HistoryEntry>;
  /** Same entries keyed by placeId (when known). */
  byPlaceId: Record<string, HistoryEntry>;
  /** Epoch ms of the fetch. */
  fetchedAt: number;
}

/** What buildSwipeWrite needs beyond the prior record. */
export interface SwipeWriteInput {
  venueId: string;
  placeId: string | null;
  direction: SwipeDirection;
  now: number;
  creator: boolean;
  cats: string[];
  genres: string[];
  imgKeys: string[];
  /** false ⇒ cats and genres are omitted (and removed). */
  learning: boolean;
  /** Only when sharing is friendLikesAtPass written (a count; 0 when none). */
  sharesLikes: boolean;
  /** Live friend-liker count for this venue right now. */
  friendLikesNow: number;
  /** Set when this card was shown as a second chance. */
  returnReason: ReturnReason | null;
}

/** Fields that may need removing on a set(merge) write. */
export type SwipeRemovableField = 'expiresAt' | 'cats' | 'genres' | 'friendLikesAtPass';

/**
 * A set(merge) payload for users/{uid}/swipedVenues/{venueId}. Times are epoch
 * ms; swipeService converts swipedAtMs/updatedAtMs/expiresAtMs/secondLook.at to
 * Timestamps (swipedAt only when swipedAtMs is non-null) and maps `remove` to
 * deleteField().
 */
export interface SwipeWrite {
  set: {
    venueId: string;
    direction: SwipeDirection;
    v: 2;
    placeId?: string;
    cats?: string[];
    genres?: string[];
    creator: boolean;
    imgKeys: string[];
    firstDirection: SwipeDirection;
    passCount: number;
    friendLikesAtPass?: number;
    secondLook?: SecondLook;
    /** Non-null only when there was no prior record. */
    swipedAtMs: number | null;
    updatedAtMs: number;
    /** Left records with passCount < 3 only: now + 18 months. */
    expiresAtMs?: number;
  };
  remove: SwipeRemovableField[];
}

// ── Context for ranking ─────────────────────────────────────────────────────

export interface FriendLiker {
  uid: string;
  firstName: string;
  /** Acknowledged the naming notice (userLikes/{uid}.nameInChips). Only these may be named. */
  nameInChips: boolean;
}

/** One proximity centre. Proximity uses the NEAREST centre to each venue. */
export interface ReachCentre {
  latitude: number;
  longitude: number;
  kind: 'fix' | 'district';
  districtId: string | null;
}

export type ReachBanner =
  | { kind: 'out-of-range'; districtName: string; km: number | null }
  | { kind: 'stale-location'; districtName: string | null }
  | { kind: 'location-off'; districtName: string; canPickAreas: boolean };

/** A device position and when it was taken (epoch ms). */
export interface LocationFix extends LatLng {
  at: number;
}

/** Pure input for reach.computeReach (src/deck/reach.ts). */
export interface ReachInput {
  mode: 'solo' | 'squad';
  now: number;
  /** Latest device fix (useFreshLocation). Fresh < 30 min; usable < 24 h (stale banner). */
  fix: LocationFix | null;
  /** profile.location of any age; null when none was ever stored. */
  storedLocation: LatLng | null;
  /** Foreground location permission granted. */
  permission: boolean;
  isPro: boolean;
  /** Pro manual areas (AreaSelectionContext); [] = none. Ignored unless isPro. */
  proAreaIds: readonly string[];
  /** squad.deckDistrictIds (squad mode only). */
  squadDistrictIds: readonly string[];
  /** The whole district index. */
  districts: readonly { id: string; name: string; center: LatLng; radiusM: number }[];
}

export interface Reach {
  /** Solo: [fix]. Pro areas: every picked district. Squad: every squad district. Fallback: the user's own point, when known, plus the nearest district. */
  centres: ReachCentre[];
  /** Districts whose snapshots to load (centre within reachKm + district radius of a centre). */
  districtIds: string[];
  /** True only when centres === [the user's own fresh-or-stale fix]; gates km in the Moment chip. */
  ownFix: boolean;
  banner: ReachBanner | null;
}

export interface SquadRankInfo {
  squadId: string;
  /** squad.members.length (the consensus denominator, includes me). */
  memberCount: number;
  /** squad.likes: venueId → uids. */
  likes: Record<string, string[]>;
  /** users/{uid}/squadSeen ids; null when it could not be read. */
  seenVenueIds: string[] | null;
}

export type AnchorSource = 'solo-like' | 'squad-own-like' | 'squad-match' | 'itinerary';

export interface NextStopAnchor {
  venueId: string;
  cats: string[];
  coords: LatLng;
  /** Epoch ms. Anchors from a previous night key are ignored. */
  at: number;
  source: AnchorSource;
}

export interface PopularityDoc {
  /** [placeId || id] → 5..100. */
  scores: Record<string, number>;
  /** Up to 20 ids (placeId || id). */
  trending: string[];
  /** Epoch ms. */
  publishedAt: number;
}

export interface FactorWeights {
  /** Taste. */
  T: number;
  /** Moment. */
  M: number;
  /** Proximity. */
  P: number;
  /** Social. */
  S: number;
  /** Popularity. */
  Pop: number;
  /** Freshness. */
  F: number;
  /** Quality. */
  Q: number;
}

export interface DeckConfig {
  v: 1;
  /** false ⇒ the 0c orderDeckVenues fallback. */
  enabled: boolean;
  weights: { solo: FactorWeights; squad: FactorWeights };
  modeFit: number;
  modeFitLgbtq: number;
  boost: { cap: number; frac: number; minFitPercentile: number; featuredLeap: number };
  widenUncertainty: number;
  passPenalty: { per: number; max: number };
  imagelessMul: number;
  closedMul: number;
  jitter: number;
  slateSize: number;
  wildcard: { every: number; from: number; minMoment: number };
  returns: { maxPerNight: number; minGap: number; agedDays: number; quickDays: number };
  nextStop: { span: number; weights: number[]; maxInRow: number };
  /** Margin chips at most on every Nth card. */
  chipEvery: number;
  /** Which Tune-my-deck modes are offered. lgbtq defaults to false. */
  modes: Record<VibeMode, boolean>;
}

export interface RankContext {
  /** Epoch ms. */
  now: number;
  uid: string;
  mode: 'solo' | 'squad';
  squad: SquadRankInfo | null;
  /** Proximity centres (Reach.centres). */
  centres: ReachCentre[];
  /** Reach.ownFix — gates km in the Moment chip. */
  ownFix: boolean;
  taste: TasteDoc;
  favoriteCategories: string[];
  history: SwipeHistory;
  /** FriendsContext.likersByVenue; {} unless the user shares. */
  friendLikers: Record<string, FriendLiker[]>;
  sharesLikes: boolean;
  /** null = no doc or older than 36 h: every venue Pop .5, no Popular chip. */
  popularity: PopularityDoc | null;
  config: DeckConfig;
  /** Effective vibe: expired at 05:00, gated by canTuneDeck and config.modes. */
  vibe: VibeMode | null;
  /**
   * Venue ids SWIPED as returning cards tonight (SwipeOutcome.returnReason != null; hook-owned,
   * persisted per night, survives rebuilds). New returns in a tail are capped at
   * maxPerNight − |returnsTonight ∪ returning items in the locked prefix|.
   */
  returnsTonight: readonly string[];
  /**
   * Lookup over the RAW fetched catalog (before filters/exclusions): squad-liked
   * venues' categories, anchors. Filled by the session; callers of the session pass
   * RankContextInput.
   */
  venueById: (id: string) => VenueWithId | undefined;
}

/** What the hook hands the session; the session adds venueById from its catalog. */
export type RankContextInput = Omit<RankContext, 'venueById'>;

// ── Engine state and output ─────────────────────────────────────────────────

export interface RecentVerdict {
  venueId: string;
  cats: string[];
  direction: SwipeDirection;
  at: number;
}

/** Per-session engine state. Immutable: every engine call returns a new one. */
export interface DeckState {
  /** fnv1a(uid|nightKey|squadId|vibe). */
  seed: number;
  nightKey: NightKey;
  /** Consecutive left swipes; a right swipe resets it. Counts in squads too. */
  leftStreak: number;
  /** Newest last, capped at 20. */
  recent: RecentVerdict[];
  anchor: NextStopAnchor | null;
  /** A squad match landed this session: own squad likes stop anchoring. */
  matchLanded: boolean;
}

export interface FactorBreakdown extends FactorWeights {}

export interface ScoredCard {
  venue: VenueWithId;
  features: VenueFeatures;
  /** Final score; always finite. */
  score: number;
  /** Σ w·factor. */
  base: number;
  factors: FactorBreakdown;
  adds: {
    modeFit: number;
    boost: number;
    widen: number;
    passPenalty: number;
    imagelessMul: number;
    closedMul: number;
    jitter: number;
  };
  returnReason: ReturnReason | null;
  featured: boolean;
  wildcard: boolean;
  nextStop: { minutes: number; mode: 'walk' | 'drive' } | null;
  chip: ReasonChip | null;
}

export interface RerankResult {
  /** queue[0..lockedEnd) identical (===), then the re-ranked chipped venue tail. No ads after lockedEnd. */
  items: DeckItem[];
  /** Index just past the lockedVenueCount-th venue item of the queue (0 when lockedVenueCount is 0). */
  lockedEnd: number;
  /** items.slice(lockedEnd): venue items only. */
  tail: DeckItem[];
  /** Scores for `tail`, same order. */
  cards: ScoredCard[];
}

export interface Eligibility {
  eligible: boolean;
  /** Non-null when a judged venue may return. */
  returnReason: ReturnReason | null;
}

// ── Session controller (src/deck/session.ts) ────────────────────────────────

export interface SessionInputs {
  ctx: RankContextInput;
  /** Filtered, in-reach, de-duplicated candidates. The engine drops ineligible ones. */
  pool: readonly VenueWithId[];
  /** The raw fetched list (before filters and exclusions) — backs venueById. */
  catalog: readonly VenueWithId[];
  /** enabled = adsSupported && showAds. */
  ads: { enabled: boolean; gap: number };
}

export interface SessionInit extends SessionInputs {
  /** The SwipeDeck key this session belongs to. */
  key: string;
  now: number;
  /** true ⇒ use the 0c order from the start (an earlier engine throw this app session). */
  fallback: boolean;
  /** Called once, on the first engine throw. Never pass venue or taste data on. */
  onEngineError?: (error: unknown) => void;
  /**
   * Test seam (deck-sim only, never set in the app): replaces the engine entry points,
   * e.g. with ones that throw, to exercise error containment.
   */
  engine?: {
    buildDeck?: (pool: readonly VenueWithId[], state: DeckState, ctx: RankContext) => RerankResult;
    rerankTail?: (
      queue: readonly DeckItem[],
      lockedVenueCount: number,
      state: DeckState,
      ctx: RankContext
    ) => RerankResult;
  };
}

export type SessionSignal =
  | { kind: 'detailOpen' }
  /** The session measures the open duration itself from the two `now`s. */
  | { kind: 'detailClose' }
  | { kind: 'photoTap'; itemId: string }
  | { kind: 'gesture'; signal: GestureSignal }
  | { kind: 'link'; linkKind: LinkKind };

export interface SwipeOutcome {
  /** 'stale': index did not match this session; the swipe is still reported so it gets recorded. */
  kind: 'venue' | 'ad' | 'stale';
  item: DeckItem;
  index: number;
  direction: SwipeDirection;
  venue: VenueWithId | null;
  /** Hand to tasteStore.applySwipe (null for ads). Squad swipes carry squad:true (empty delta). */
  tasteInput: SwipeInput | null;
  /**
   * buildSwipeWrite(prior, input), already applied to the session's own history.
   * Hand to swipeService.recordSwipe. null for ads and in squad mode (no personal record).
   */
  write: SwipeWrite | null;
  /** The history entry before this swipe (rewind restores it). null = none. */
  prior: HistoryEntry | null;
  /** item.returnReason (the card was a second chance). The hook adds the id to returnsTonight. */
  returnReason: ReturnReason | null;
}

export interface RewindOutcome {
  /** New cursor (= the target index). */
  index: number;
  item: DeckItem;
  venue: VenueWithId | null;
  /** Direction of the swipe being undone (null when nothing was recorded for it). */
  direction: SwipeDirection | null;
  /** Solo: write this back with swipeService.undoSwipeRecord (null = delete). */
  prior: HistoryEntry | null;
  mode: 'solo' | 'squad';
}

export interface SessionDebug {
  top: ScoredCard | null;
  next: ScoredCard[];
  fallback: boolean;
}

export interface DeckSession {
  readonly key: string;
  items(): readonly DeckItem[];
  /** Swiped index + 1 after every onSwiped (ads and venues). */
  cursor(): number;
  /** cursor >= items.length. Revives by itself when a flush grows the deck. */
  exhausted(): boolean;
  venueById(id: string): VenueWithId | undefined;
  /**
   * Never re-ranks. Advances the cursor, finalises the card's signals, updates DeckState
   * (recordVerdict; a right venue swipe also sets the next-stop anchor: 'solo-like' solo,
   * 'squad-own-like' in a squad), marks dirty, and starts the dwell clock for the new items[cursor].
   */
  onSwiped(item: DeckItem, direction: SwipeDirection, index: number, now: number): SwipeOutcome;
  /**
   * (Re)starts the dwell clock for items[cursor] when it is a venue. onSwiped and rewind do this
   * themselves; call it after the first deck renders and after a flush revives an exhausted deck.
   */
  cardOnTop(now: number): void;
  /** The hook's combined pause (tab unfocused || app backgrounded). Idempotent. The sheet is tracked separately via detailOpen/detailClose. */
  pauseDwell(now: number): void;
  resumeDwell(now: number): void;
  /**
   * Signals apply to items[cursor] only (ignored when it is not a venue, or when an itemId does
   * not match it). detailOpen/detailClose also pause/resume the dwell clock. Returns a
   * TasteSignal for the hook to forward to tasteStore.applySignal (link taps), else null.
   */
  noteSignal(signal: SessionSignal, now: number): TasteSignal | null;
  /** Replaces inputs and marks dirty. An ads-only change re-places tail ads only. */
  setInputs(patch: Partial<SessionInputs>): void;
  /** engine.setAnchor on the session state, then marks dirty. The hook sends 'squad-match' and 'itinerary' anchors. */
  setAnchor(anchor: NextStopAnchor | null): void;
  markDirty(): void;
  isDirty(): boolean;
  /** items[0..cursor+2] kept (=== identity; one past the visible next card, see session.LOCK_AHEAD) + rerankTail + placeAds. Clears dirty. */
  flush(now: number): readonly DeckItem[];
  /**
   * targetIndex comes from SwipeDeck.rewind(). Returns null when nothing to undo. Restores the
   * DeckState (forgetVerdict) and the anchor as they were before that swipe, restores the
   * session's history entry, and restarts the dwell clock on the returned card (fresh signals).
   */
  rewind(targetIndex: number, now: number): RewindOutcome | null;
  debug(): SessionDebug;
}

// ── Records helpers (src/deck/records.ts) ───────────────────────────────────

export interface TasteResolution {
  next: TasteDoc;
  /** 'adopt': remote wins, write nothing. 'write': write `next`. 'noop': already equal. */
  action: 'adopt' | 'write' | 'noop';
}

export interface ResetGateResult {
  allowed: boolean;
  /** Epoch ms of the next free reset (free users only); null when allowed now or Pro. */
  nextFreeAt: number | null;
}
