import test from 'node:test';
import assert from 'node:assert/strict';
import { groupAlbums, groupOf, GROUPS } from '../public/letters.js';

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
