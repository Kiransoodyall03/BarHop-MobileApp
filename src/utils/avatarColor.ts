// Avatar backgrounds (initials are always white): every entry is at least
// 4.5:1 against the white initials. Shared by every initials-fallback avatar
// in the app so a given uid always hashes to the same color everywhere it
// appears. Keep exactly 6 entries: changing the count re-colours every user.
const AVATAR_COLORS = ['#E51643', '#3564BC', '#198636', '#BC580C', '#D63753', '#4A4A4A'];

export function avatarColorFor(seed: string): string {
  const sum = seed.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  return AVATAR_COLORS[sum % AVATAR_COLORS.length];
}
