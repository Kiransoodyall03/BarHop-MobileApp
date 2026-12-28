// District cache and squad service checks against a fake Firestore and AsyncStorage. Run after the deck-sim build:
//   npx tsc -p scripts/deck-sim && node .deck-sim/scripts/deck-sim/services-check.js
import { check, results } from './harness';

declare const require: (id: string) => any;
declare const process: { exitCode: number };

const storage = new Map<string, string>();
const docs = new Map<string, unknown>(); // 'collection/id' -> data
const failing = new Set<string>();
const updates: { path: string; data: Record<string, any> }[] = [];
let updateError: { code: string } | null = null;
const published = [{ id: 'v1', placeId: 'claimed', name: 'Claimed' }];

const read = async (ref: string) => {
  if (failing.has(ref)) throw Object.assign(new Error('read failed'), { code: ref.startsWith('squads/') ? 'permission-denied' : 'unavailable' });
  return { id: ref.split('/').pop(), exists: () => docs.has(ref), data: () => docs.get(ref) };
};
const fakes: Record<string, unknown> = {
  'firebase/firestore': {
    doc: (_db: unknown, ...path: string[]) => path.join('/'),
    collection: (_db: unknown, name: string) => name,
    query: (name: string) => name,
    where: () => null,
    getDoc: read,
    getDocs: async (name: string) => {
      const rows = name === 'venues' ? published : [];
      return { size: rows.length, empty: !rows.length, docs: rows.map((r) => ({ id: r.id, data: () => r })), metadata: { fromCache: false } };
    },
    updateDoc: async (path: string, data: Record<string, any>) => {
      if (updateError) throw updateError;
      updates.push({ path, data });
    },
    arrayUnion: (...v: string[]) => ({ union: v }),
    arrayRemove: (...v: string[]) => ({ remove: v }),
    deleteField: () => 'DELETE',
  },
  '@react-native-async-storage/async-storage': {
    default: {
      getItem: async (k: string) => storage.get(k) ?? null,
      setItem: async (k: string, v: string) => void storage.set(k, v),
      getAllKeys: async () => [...storage.keys()],
      multiRemove: async (keys: string[]) => keys.forEach((k) => storage.delete(k)),
    },
    __esModule: true,
  },
  '../firebase/config': { db: {} },
  '../hooks/useConsumerSubscription': { limitsForTier: () => ({ maxSquads: 3, maxMembersPerSquad: 3 }), tierLabel: () => 'Free' },
};
const Module = require('module');
const load = Module._load;
Module._load = (id: string, ...rest: unknown[]) => fakes[id] ?? load(id, ...rest);

const stub = (placeId: string) => ({ placeId, name: placeId, address: '', category: 'Bar', categories: ['Bar'], latitude: -26, longitude: 28 });
const threw = (p: Promise<unknown>): Promise<any> => p.then(() => null, (e) => e);

async function main() {
  const { fetchStubsForDistricts, lookupStubs, clearDistrictCache } = require('../../src/services/districtService');
  const { fetchReachVenues, fetchLinkedVenues } = require('../../src/services/venueService');
  const { completesMatch, joinSquad, removeSquadMember, squadChoice } = require('../../src/services/squadService');
  const ids = async (d: string[]) => (await fetchStubsForDistricts(d)).map((v: { placeId: string }) => v.placeId).join();

  docs.set('districtVenues/near', { venues: [stub('n1')] });
  docs.set('districtVenues/far', { venues: [stub('f1')] });
  failing.add('districtVenues/far');
  check('districts: one failed read leaves the others', (await ids(['near', 'far'])) === 'n1');
  failing.add('districtVenues/near');
  await clearDistrictCache();
  check('districts: every read failing throws', !!(await threw(fetchStubsForDistricts(['near', 'far']))));
  const reach = { centres: [], districtIds: ['near'], ownFix: true, banner: null };
  check('districts: nothing loaded reaches the error screen', !!(await threw(fetchReachVenues(reach))));
  storage.set('barhop.districtVenues.v1.near', JSON.stringify({ value: { venues: [stub('old')] }, storedAt: 0 }));
  check('districts: an expired copy is used when the read fails', (await ids(['near'])) === 'old');
  failing.clear();
  check('districts: the expired copy is replaced once reads work', (await ids(['near'])) === 'n1');

  const many = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => stub(`${prefix}${i}`));
  docs.set('districtVenues/home', { venues: many('home', 50) });
  docs.set('districtVenues/away', { venues: many('away', 1200) });
  await ids(['home']);
  await ids(['home', 'away']);
  const kept = await lookupStubs(['stub:home0', 'stub:home49', 'stub:away1199']);
  check('directory: the nearest district survives the trim', kept.map((v: { placeId: string }) => v.placeId).join() === 'home0,home49');

  // Venues shared in chat, on a phone that was never dealt them.
  docs.set('districtVenues/shared', { venues: [stub('theirs'), stub('claimed')] });
  docs.set('venues/hidden', { published: false });
  docs.set('venues/new', { published: true, name: 'New' });
  const linked = await fetchLinkedVenues(['v1', 'stub:claimed', 'stub:theirs', 'stub:nowhere', 'gone', 'hidden', 'new'], ['shared']);
  check('linked: resolves live venues, follows a claimed stub, nulls the rest',
    Object.values(linked).map((v) => (v as { id: string } | null)?.id ?? 'null').join() === 'v1,v1,stub:theirs,null,null,null,new', JSON.stringify(linked));
  failing.add('venues/offline');
  check('linked: offline is an error, not "gone"', !!(await threw(fetchLinkedVenues(['offline'], []))));

  const squad = { members: ['a', 'b'], likes: { v: ['a'], w: ['a', 'left'] } };
  check('choice: a yes, a no, and not swiped yet',
    [squadChoice(squad, ['v'], 'v', 'a'), squadChoice(squad, ['v'], 'v', 'b'), squadChoice(squad, [], 'v', 'b'), squadChoice(squad, null, 'v', 'b')].join() === 'right,left,,');
  check('match: the last yes completes it, an ex-member does not',
    completesMatch(squad, 'v', 'b') && !completesMatch({ ...squad, members: ['a', 'b', 'c'] }, 'w', 'b') && !completesMatch(squad, 'x', 'a'));

  await removeSquadMember('s1', 'bad');
  const write = updates[0];
  check('squad: removing a member drops exactly their keys and records them',
    write.path === 'squads/s1' &&
    JSON.stringify(write.data) === JSON.stringify({
      members: { remove: ['bad'] }, 'memberNames.bad': 'DELETE', 'memberPhotos.bad': 'DELETE',
      'memberLocations.bad': 'DELETE', 'memberPushTokens.bad': 'DELETE', removedUids: { union: ['bad'] },
    }));

  docs.set('squadPins/ABC234', { squadId: 's1' });
  failing.add('squads/s1');
  updateError = { code: 'permission-denied' };
  const refused = await threw(joinSquad('me', 'Me', 'abc234'));
  check('squad: a refused join is a plain message, not an upsell', refused?.name === 'Error' && refused.message.includes('ended'), String(refused));
}

main()
  .catch((e) => check('services-check ran', false, String(e?.stack ?? e)))
  .then(() => {
    const { checks, failures } = results();
    for (const f of failures) console.log(`FAIL ${f.name}  ${f.detail}`);
    console.log(`${failures.length ? 'FAIL' : 'PASS'}: ${checks} checks, ${failures.length} failed`);
    if (failures.length) process.exitCode = 1;
  });
