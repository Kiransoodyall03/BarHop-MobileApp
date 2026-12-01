// Wrapped photo pages: which selfies land on the solo, crew and collage pages.
import { periodNightRange, photoPages, type RankablePhoto } from '../../src/utils/wrappedPhotos';
import { check } from './harness';

const p = (id: string, likes: number, night: string, people?: 'solo' | 'crew'): RankablePhoto => ({ memoryId: id, likeCount: likes, nightKey: night, people });

export function runWrappedPhotoCases(): void {
  const month = periodNightRange('2027-11');
  check('photos: a month covers its first to last night', month[0] === '2027-11-01' && month[1] === '2027-11-31');
  const year = periodNightRange('2027');
  check('photos: the year stops at 8 Dec, like publishWrapped', year[0] === '2027-01-01' && year[1] === '2027-12-08');
  check('photos: 9 Dec is outside the year', !('2027-12-09' <= year[1]));

  const photos = [
    p('s1', 2, '2027-11-03', 'solo'), p('s2', 9, '2027-11-10', 'solo'), p('s3', 9, '2027-11-20', 'solo'),
    p('s4', 0, '2027-11-21', 'solo'), p('s5', 1, '2027-11-22', 'solo'),
    p('c1', 5, '2027-11-04', 'crew'),
    p('u1', 20, '2027-11-05'), // untagged: collage only
  ];
  const pages = photoPages(photos);
  check('photos: solo is most liked first, newer night breaks a tie', pages.solo.map((x) => x.memoryId).join() === 's3,s2,s1,s5', pages.solo.map((x) => x.memoryId).join());
  check('photos: solo stops at the main image + 3', pages.solo.length === 4);
  check('photos: crew holds only crew photos', pages.crew.map((x) => x.memoryId).join() === 'c1');
  check('photos: an untagged photo is on neither swipe page', !pages.solo.concat(pages.crew).some((x) => x.memoryId === 'u1'));
  check('photos: the collage leads with the best photo of any kind', pages.collage[0]?.memoryId === 'u1' && pages.collage.length === 7);
  check('photos: the input order is left alone', photos[0].memoryId === 's1');

  const two = photoPages([p('a', 1, '2027-11-01', 'solo'), p('b', 1, '2027-11-02', 'crew')]);
  check('photos: two photos make no collage', two.collage.length === 0 && two.solo.length === 1 && two.crew.length === 1);
  const many = photoPages(Array.from({ length: 12 }, (_, i) => p('m' + i, i, '2027-11-01')));
  check('photos: the collage stops at 9', many.collage.length === 9 && many.collage[0].memoryId === 'm11');
  check('photos: none at all gives three empty pages', Object.values(photoPages([])).every((l) => l.length === 0));
}
