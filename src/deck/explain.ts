// Dev-only "why this card" text. PURE. Owner: A (ENGINE).

import type { ScoredCard } from './types';

const n = (x: number): string => x.toFixed(3);

/** Human-readable lines: each factor, the adds, multipliers, chip and flags. */
export function explain(card: ScoredCard): string[] {
  const { factors: f, adds: a } = card;
  const flags = [
    card.featured && 'featured',
    card.wildcard && 'wildcard',
    card.returnReason && `return:${card.returnReason}`,
    card.nextStop && `next stop ${card.nextStop.minutes} min ${card.nextStop.mode}`,
    card.features.creator ? 'creator' : 'stub',
  ].filter(Boolean);
  return [
    `${card.venue.name}: score ${n(card.score)} (base ${n(card.base)})`,
    `taste ${n(f.T)} · moment ${n(f.M)} · near ${n(f.P)} · social ${n(f.S)}`,
    `popular ${n(f.Pop)} · fresh ${n(f.F)} · quality ${n(f.Q)}`,
    `+mode ${n(a.modeFit)} +boost ${n(a.boost)} +widen ${n(a.widen)} −pass ${n(a.passPenalty)}`,
    `×imageless ${a.imagelessMul} ×closed ${a.closedMul} +jitter ${n(a.jitter)}`,
    `flags: ${flags.join(', ')}`,
    `chip: ${card.chip ? card.chip.text : 'none'}`,
  ];
}
