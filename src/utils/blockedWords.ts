// Slurs, threats and child abuse terms that may not be sent in chat or used as a
// name. Ordinary swearing between friends is fine. Slurs that are also real first
// names here (Kike, Paki) are left to Report. Pure: deck-sim tests it.
// shortcut: a short English and South African list checked on the phone, so an altered app can skip it; move to a server-side moderation service if reports show it isn't enough.
const BLOCKED = /\b(?:nigg+er|kaff?[ie]r(?!\s+lime)|hotnot|coolie|wetback|faggot|moffie|tranny)s?\b|\bk+y+s+\b|\bkill (?:your|ur) ?self\b|\brape (?:you|u|her|him)\b|\b(?:child|kiddie) porn\b/;

const LOOKALIKES: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '@': 'a', '5': 's', $: 's' };

export function hasBlockedWords(text: string): boolean {
  const plain = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f\u200b-\u200d]/g, '')
    .toLowerCase()
    .replace(/[01345@$]/g, (c) => LOOKALIKES[c]);
  return BLOCKED.test(plain);
}
