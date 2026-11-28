const KEY = process.env.EXPO_PUBLIC_GIPHY_KEY;

/** No key configured → the GIF tab is hidden entirely. */
export const GIPHY_ENABLED = !!KEY;

// Mirrors the gifUrl pattern in firestore.rules; anything else would be rejected on send.
const ALLOWED_URL = /^https:\/\/media[0-9]*\.giphy\.com\//;

export interface Gif {
  id: string;
  url: string;
  width: number;
  height: number;
}

/** Trending when the query is blank. Throws on network/API failure. */
export async function fetchGifs(q: string, signal?: AbortSignal): Promise<Gif[]> {
  const term = q.trim();
  const params = new URLSearchParams({ api_key: KEY ?? '', rating: 'pg-13', limit: '24' });
  if (term) params.set('q', term);
  const res = await fetch(
    `https://api.giphy.com/v1/gifs/${term ? 'search' : 'trending'}?${params}`,
    { signal }
  );
  if (!res.ok) throw new Error(`GIPHY ${res.status}`);
  const json = (await res.json()) as {
    data: { id: string; images: { fixed_height: { url: string; width: string; height: string } } }[];
  };
  return json.data
    .map((g) => ({
      id: g.id,
      url: g.images.fixed_height.url,
      width: Number(g.images.fixed_height.width),
      height: Number(g.images.fixed_height.height),
    }))
    .filter((g) => ALLOWED_URL.test(g.url) && g.width > 0 && g.height > 0);
}
