// The chat and name filter: catches disguised slurs, leaves ordinary words alone.
import { hasBlockedWords } from '../../src/utils/blockedWords';
import { check } from './harness';

export function runBlockedWordCases(): void {
  for (const text of ['F4GGOT', 'you m\u00f3ffie', 'go kill yourself', 'KYS!', 'f\u200baggots everywhere']) {
    check(`blocked: ${JSON.stringify(text)}`, hasBlockedWords(text));
  }
  const fine = ['', 'Pakistan vs SA at 5?', 'kaffir lime margarita', 'this queue is killing me', 'skyscraper bar', 'fuck yes, see you at 10', 'Scunthorpe', 'Niger', 'Kike Adeyemi', 'Paki Mokoena', "R150 @ Kong's"];
  for (const text of fine) check(`allowed: ${JSON.stringify(text)}`, !hasBlockedWords(text));
}
