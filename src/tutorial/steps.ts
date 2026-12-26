import type React from 'react';
import type { Callout } from './components/Callouts';
import type { DemoProps } from './components/mini';
import CardTricksDemo from './demos/CardTricksDemo';
import FinaleDemo from './demos/FinaleDemo';
import FriendsDemo from './demos/FriendsDemo';
import HeaderDemo from './demos/HeaderDemo';
import ItineraryDemo from './demos/ItineraryDemo';
import MatchDemo from './demos/MatchDemo';
import ProDemo from './demos/ProDemo';
import SquadLobbyDemo from './demos/SquadLobbyDemo';
import SwipeDemo from './demos/SwipeDemo';
import { purchasesSupported } from '../services/purchasesModule';

// The tutorial's content. All copy lives here; edit freely.
//
// Callout coordinates are in STAGE space (360 × 440). A point inside the mini
// screen at (x, y) is at stage (72 + x, 18 + y) — each demo's stylesheet notes
// where its targets sit.

export type SectionId = 'swipe' | 'squads' | 'friends' | 'itinerary' | 'pro' | 'finale';

export const SECTION_LABELS: Record<SectionId, string> = {
  swipe: 'SWIPE',
  squads: 'SQUADS',
  friends: 'FRIENDS',
  itinerary: 'ITINERARY',
  pro: 'PRO',
  finale: 'READY',
};

export interface TutorialStep {
  id: string;
  section: SectionId;
  headline: string;
  sub: string;
  Demo: React.ComponentType<DemoProps>;
  /** Draw the demo inside the phone frame. Off for the closing step. */
  framed: boolean;
  /** Degrees the whole stage leans, so no two steps sit quite the same. */
  tilt: number;
  callouts: readonly Callout[];
}

const ALL_STEPS: readonly TutorialStep[] = [
  {
    id: 'swipe',
    section: 'swipe',
    headline: "RIGHT IF IT'S A VIBE. LEFT IF IT'S NOT.",
    sub: 'Every card is a spot near you. Swipe it, or use the buttons.',
    Demo: SwipeDemo,
    framed: true,
    tilt: -1.5,
    callouts: [
      { label: 'NOPE', at: [10, 268], from: [34, 296], via: [44, 354], to: [126, 350], tone: 'primary' },
      { label: 'LIKE', at: [350, 268], anchor: 'right', from: [326, 296], via: [316, 354], to: [234, 350], tone: 'accent' },
    ],
  },
  {
    id: 'card-tricks',
    section: 'swipe',
    headline: 'TAP FOR MORE. FLICK UP FOR THE DETAILS.',
    sub: 'Tap the card for the next photo. Flick up for hours, address and socials.',
    Demo: CardTricksDemo,
    framed: true,
    tilt: 1.2,
    callouts: [
      { label: 'TAP', at: [350, 112], anchor: 'right', from: [330, 140], via: [326, 196], to: [262, 197], tone: 'primary' },
      // Points up the card rather than at it, clear of the venue caption.
      { label: 'FLICK\nUP', at: [8, 250], from: [66, 272], via: [112, 286], to: [112, 232], tone: 'accent' },
    ],
  },
  {
    id: 'top-bar',
    section: 'swipe',
    headline: 'SET THE FILTERS. PICK SOLO OR SQUAD.',
    sub: "Narrow the deck from the top bar. Once you're in a squad, switch between solo and squad there too.",
    Demo: HeaderDemo,
    framed: true,
    tilt: -1,
    callouts: [
      { label: 'FILTERS', at: [354, 128], anchor: 'right', from: [322, 124], via: [320, 78], to: [281, 62], tone: 'accent' },
      { label: 'SOLO OR\nSQUAD', at: [6, 100], from: [80, 118], via: [150, 122], to: [172, 72], tone: 'primary' },
    ],
  },
  {
    id: 'squad-lobby',
    section: 'squads',
    headline: 'ROUND UP THE SQUAD.',
    sub: "Start a squad and share the PIN, or punch in a mate's PIN to join theirs.",
    Demo: SquadLobbyDemo,
    framed: true,
    tilt: 1.5,
    callouts: [
      { label: 'SHARE\nTHE PIN', at: [6, 116], from: [34, 112], via: [36, 76], to: [94, 76], tone: 'accent' },
      { label: 'THEN GO', at: [354, 232], anchor: 'right', from: [330, 260], via: [326, 306], to: [283, 305], tone: 'primary' },
    ],
  },
  {
    id: 'match',
    section: 'squads',
    headline: "EVERYONE SWIPES RIGHT. IT'S A MATCH.",
    sub: 'The whole squad swipes the same deck. When you all like a spot, tonight is sorted.',
    Demo: MatchDemo,
    framed: true,
    tilt: -1.2,
    callouts: [
      { label: '3 LIKES', at: [8, 84], from: [32, 80], via: [40, 54], to: [112, 57], tone: 'primary' },
      { label: "THAT'S\nTHE SPOT", at: [356, 250], anchor: 'right', from: [330, 246], via: [324, 222], to: [269, 221], tone: 'accent' },
    ],
  },
  {
    id: 'friends',
    section: 'friends',
    headline: 'ADD YOUR PEOPLE. SEE WHERE YOU BOTH WANT TO GO.',
    sub: 'Swap friend codes and switch matching on. Spots you both liked on your own show up together.',
    Demo: FriendsDemo,
    framed: true,
    tilt: 1,
    callouts: [
      { label: 'SWAP\nCODES', at: [356, 88], anchor: 'right', from: [332, 84], via: [328, 51], to: [283, 51], tone: 'primary' },
      { label: 'OPT IN', at: [8, 128], from: [30, 124], via: [34, 98], to: [78, 97], tone: 'accent' },
    ],
  },
  {
    id: 'itinerary',
    section: 'itinerary',
    headline: 'TURN LIKES INTO A PLAN.',
    sub: 'Add your liked and matched spots as stops and see the whole night on one map.',
    Demo: ItineraryDemo,
    framed: true,
    tilt: -1.5,
    callouts: [
      { label: 'STOPS\nIN ORDER', at: [4, 300], from: [30, 296], via: [32, 262], to: [78, 260], tone: 'primary' },
      { label: 'ROUTE', at: [352, 142], anchor: 'right', from: [326, 138], via: [322, 98], to: [252, 96], tone: 'accent' },
    ],
  },
  {
    id: 'pro',
    section: 'pro',
    headline: 'GO FURTHER WITH PRO.',
    sub: "BarHop is free. Pro adds rewind, your own areas, live Vibe Check and tuning your deck to tonight's vibe.",
    Demo: ProDemo,
    framed: true,
    tilt: 1.2,
    callouts: [
      { label: 'PRO ONLY', at: [356, 80], anchor: 'right', from: [330, 76], via: [326, 48], to: [273, 47], tone: 'accent' },
    ],
  },
  {
    id: 'finale',
    section: 'finale',
    headline: "THAT'S IT. GO FIND YOUR SPOT.",
    sub: 'You can replay this any time from your profile.',
    Demo: FinaleDemo,
    framed: false,
    tilt: 0,
    callouts: [],
  },
];

// No Pro page where Pro can't be bought.
export const STEPS = ALL_STEPS.filter((step) => step.section !== 'pro' || purchasesSupported);

/** 1-based position of a step within its section, and that section's size. */
export function positionInSection(index: number): { position: number; total: number } {
  const section = STEPS[index].section;
  const members = STEPS.map((step, i) => ({ step, i })).filter(({ step }) => step.section === section);
  return {
    position: members.findIndex(({ i }) => i === index) + 1,
    total: members.length,
  };
}

/**
 * Where "Skip" lands from `index`: the first step of the next feature section.
 * Null on the last feature section and the closing step, where there is
 * nothing left to skip to.
 */
export function skipTarget(index: number): number | null {
  const section = STEPS[index].section;
  for (let i = index + 1; i < STEPS.length; i += 1) {
    const next = STEPS[i].section;
    if (next !== section) return next === 'finale' ? null : i;
  }
  return null;
}
