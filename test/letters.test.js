import test from 'node:test';
import assert from 'node:assert/strict';
import { albumSet, currentGroup, groupAlbums, groupOf, GROUPS, stepGroup } from '../public/letters.js';

const cases = {
  'Abbey Road': 'A', 'abraxas': 'A', 'The Wall': 'W', 'Theatre of Pain': 'T', 'The': 'T',
  'The "Heroes" Symphony': 'H', 'A Night at the Opera': 'A', 'Éxitos': 'E', 'Ágætis byrjun': 'A',
  'Ænima': 'A', 'Øde': 'O', "(What's the Story) Morning Glory?": 'W', '...And Justice for All': 'A',
  '1989': '0–9', 'The 1975': '0–9', '21': '0–9', '÷': 'Other', '椎名林檎': 'Other', '': 'Other',
};
for (const [title, group] of Object.entries(cases)) {
  test(`"${title}" is under ${group}`, () => assert.equal(groupOf(title), group));
}

test('groups are in order and sorted by title', () => {
  const albums = ['Zuma', 'The Bends', 'Blue', '21', '4', 'Back in Black'].map((name) => ({ name, artists: 'x' }));
  const groups = groupAlbums(albums);
  assert.deepEqual([...groups.keys()], GROUPS);
  assert.deepEqual(groups.get('B').map((a) => a.name), ['Back in Black', 'The Bends', 'Blue']);
  assert.deepEqual(groups.get('0–9').map((a) => a.name), ['4', '21']);
});

const grouped = (...names) => groupAlbums(names.map((name) => ({ name, artists: 'x' })));

test('starts at A, or the first letter with albums', () => {
  assert.equal(currentGroup(grouped('Abbey Road', 'Blue'), null), 'A');
  assert.equal(currentGroup(grouped('Blue', 'Zuma'), null), 'B');
  assert.equal(currentGroup(grouped('Blue'), 'nonsense'), 'B');
});

test('steps over empty letters and wraps round both ways', () => {
  const groups = grouped('Abbey Road', 'Debut', '1989', '÷');
  const walk = (step) => {
    const seen = ['A'];
    for (let n = 0; n < 4; n += 1) seen.push(stepGroup(groups, seen.at(-1), step));
    return seen;
  };
  assert.deepEqual(walk(1), ['A', 'D', '0–9', 'Other', 'A']);
  assert.deepEqual(walk(-1), ['A', 'Other', '0–9', 'D', 'A']);
});

test('stays put when only one letter has albums', () => {
  assert.equal(stepGroup(grouped('Blue'), 'B'), 'B');
  assert.equal(stepGroup(grouped('Blue'), 'B', -1), 'B');
});

test('moves on when the saved letter becomes empty', () => {
  assert.equal(currentGroup(grouped('Abbey Road', 'Debut'), 'D'), 'D');
  assert.equal(currentGroup(grouped('Abbey Road', 'Debut'), 'B'), 'D');
  assert.equal(currentGroup(grouped('Abbey Road'), 'Other'), 'A');
});

test('an empty library has no letter', () => {
  assert.equal(currentGroup(grouped(), 'A'), null);
});

test('albums come in sets of 20 that leave none out', () => {
  const albums = Array.from({ length: 46 }, (_, n) => n);
  const sets = [0, 1, 2].map((page) => albumSet(albums, page));
  assert.deepEqual(sets.map((s) => [s.first, s.last, s.total, s.pages]), [[1, 20, 46, 3], [21, 40, 46, 3], [41, 46, 46, 3]]);
  assert.deepEqual(sets.flatMap((s) => s.items), albums);
});

test('exactly 20 albums, or 1, is a single set', () => {
  assert.equal(albumSet(Array(20).fill('x'), 0).pages, 1);
  assert.equal(albumSet(Array(21).fill('x'), 0).pages, 2);
  assert.deepEqual(albumSet(['x'], 0), { items: ['x'], page: 0, pages: 1, first: 1, last: 1, total: 1 });
});

test('a set that no longer exists becomes the last one', () => {
  assert.equal(albumSet(Array(46).fill('x'), 9).page, 2);
  assert.equal(albumSet(['x'], 2).page, 0);
  assert.equal(albumSet(Array(46).fill('x'), -1).page, 0);
});
