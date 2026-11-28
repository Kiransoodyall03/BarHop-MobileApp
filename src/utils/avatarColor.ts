// Avatar backgrounds (initials are always white): every entry is at least
// 4.5:1 against the white initials. Shared by every initials-fallback avatar
// in the app so a given uid always hashes to the same color everywhere it
// appears. Keep exactly 6 entries: changing the count re-colours every user.
const AVATAR_COLORS = ['#9C5A00', '#2A52C4', '#0A6F8C', '#A3361B', '#6D4BB0', '#4F6B1E'];

export function avatarColorFor(seed: string): string {
  const sum = seed.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  return AVATAR_COLORS[sum % AVATAR_COLORS.length];
}
