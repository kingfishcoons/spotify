import test from 'node:test';
import assert from 'node:assert/strict';
import { groupAlbums, stepGroup } from '../public/letters.js';
import { isHeard, lastHeard, saveChange, unheardFirst } from '../public/listening.js';

const albums = ['Abbey Road', 'Aja', 'Blue', 'Debut', '1989'].map((name) => ({ id: name, name, artists: 'x' }));
const groups = groupAlbums(albums);
const AT = '2026-12-29T12:00:00.000Z';
/** The state in time `pass` through the alphabet, with these albums listened to in the first. */
const state = (pass, ...ids) => ({ pass, listened: Object.fromEntries(ids.map((id) => [id, [{ at: AT, pass: 1 }]])) });
const next = (from, now) => stepGroup(groups, from, 1, (album) => !isHeard(now, album.id));

test('after listening, moves to the next letter with something unheard', () => {
  assert.equal(next('A', state(1, 'Aja')), 'B');
  assert.equal(next('A', state(1, 'Aja', 'Blue')), 'D');
  assert.equal(next('D', state(1, 'Aja', 'Debut', '1989')), 'A');
});

test('stays when only this letter has something unheard, and stops when nothing has', () => {
  assert.equal(next('A', state(1, 'Aja', 'Blue', 'Debut', '1989')), 'A');
  assert.equal(next('A', state(1, ...albums.map((a) => a.id))), null);
});

test('listened albums go last, each part in order', () => {
  assert.deepEqual(unheardFirst(groups.get('A'), state(1, 'Abbey Road')).map((a) => a.name), ['Aja', 'Abbey Road']);
});

test('starting again clears the marks but not the dates', () => {
  const again = state(2, 'Aja');
  assert.equal(isHeard(again, 'Aja'), false);
  assert.equal(lastHeard(again, 'Aja'), AT);
  assert.equal(lastHeard(again, 'Blue'), null);
});

test('a failed save is an error with a clear message', async (t) => {
  const { mock } = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('offline'); });
  await assert.rejects(saveChange('letter', {}), /can't reach its server/);
  mock.mockImplementation(async () => new Response('{"error":"Nothing was changed."}', { status: 500 }));
  await assert.rejects(saveChange('letter', {}), /Nothing was changed/);
  mock.mockImplementation(async () => new Response('<html>', { status: 403 }));
  await assert.rejects(saveChange('letter', {}), /403/);
});
