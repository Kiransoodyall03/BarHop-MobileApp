// shortcut: emoji stickers, swap for bundled PNG/WebP art in assets/stickers/<pack>/ when design delivers.
// A message stores "pack/id"; firestore.rules lets free senders use only "starter/…".

export interface Sticker {
  id: string;
  glyph: string;
  label?: string;
}

export interface StickerPack {
  id: string;
  name: string;
  pro: boolean;
  stickers: Sticker[];
}

export const STICKER_PACKS: StickerPack[] = [
  {
    id: 'starter',
    name: 'Starter',
    pro: false,
    stickers: [
      { id: 'cheers', glyph: '🍻' },
      { id: 'party', glyph: '🥳' },
      { id: 'fire', glyph: '🔥' },
      { id: 'lol', glyph: '😂' },
      { id: 'heart', glyph: '❤️' },
      { id: 'thumbs', glyph: '👍' },
      { id: 'omw', glyph: '🏃', label: 'OMW' },
      { id: 'dance', glyph: '💃' },
    ],
  },
  {
    id: 'night-out',
    name: 'Night Out',
    pro: true,
    stickers: [
      { id: 'cocktail', glyph: '🍸' },
      { id: 'shots', glyph: '🥃', label: 'Shots!' },
      { id: 'disco', glyph: '🪩' },
      { id: 'taxi', glyph: '🚕', label: 'Uber?' },
      { id: 'moon', glyph: '🌙', label: 'Late one' },
      { id: 'mic', glyph: '🎤' },
      { id: 'champagne', glyph: '🍾' },
      { id: 'zzz', glyph: '😴', label: 'Bed' },
    ],
  },
  {
    id: 'sa-slang',
    name: 'SA Slang',
    pro: true,
    stickers: [
      { id: 'lekker', glyph: '🤙', label: 'Lekker!' },
      { id: 'eish', glyph: '😬', label: 'Eish' },
      { id: 'howzit', glyph: '👋', label: 'Howzit' },
      { id: 'sharp', glyph: '✌️', label: 'Sharp sharp' },
      { id: 'jislaaik', glyph: '😱', label: 'Jislaaik' },
      { id: 'braai', glyph: '🍖', label: 'Braai?' },
      { id: 'now-now', glyph: '⏳', label: 'Now now' },
      { id: 'yoh', glyph: '🤯', label: 'Yoh!' },
    ],
  },
  {
    id: 'vibes',
    name: 'Vibes',
    pro: true,
    stickers: [
      { id: 'sparkles', glyph: '✨' },
      { id: 'cool', glyph: '😎' },
      { id: 'music', glyph: '🎶' },
      { id: 'love', glyph: '😍' },
      { id: 'crown', glyph: '👑' },
      { id: 'hundred', glyph: '💯' },
      { id: 'skull', glyph: '💀' },
      { id: 'eyes', glyph: '👀' },
    ],
  },
];

/** Resolves a stored "pack/id" ref; unknown refs (e.g. from a newer build) return null. */
export function findSticker(ref: string | undefined): Sticker | null {
  if (!ref) return null;
  const [packId, id] = ref.split('/');
  return STICKER_PACKS.find((p) => p.id === packId)?.stickers.find((s) => s.id === id) ?? null;
}
