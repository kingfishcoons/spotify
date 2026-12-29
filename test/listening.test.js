import test from 'node:test';
import assert from 'node:assert/strict';
import { groupAlbums, stepGroup } from '../public/letters.js';
import { isLaterDay, isPlayed, lastPlay, playedAt, saveChange, unplayedFirst } from '../public/listening.js';

const albums = ['Abbey Road', 'Aja', 'Blue', 'Debut', '1989'].map((name) => ({ id: name, name, artists: 'x' }));
const groups = groupAlbums(albums);
const AT = '2026-12-29T12:00:00.000Z';
/** The state in time `pass` through the alphabet, with these albums played in the first. */
const state = (pass, ...ids) => ({ pass, listened: Object.fromEntries(ids.map((id) => [id, [{ at: AT, pass: 1 }]])) });
const next = (from, now) => stepGroup(groups, from, 1, (album) => !isPlayed(now, album.id));

test('the next letter is one with something unplayed', () => {
  assert.equal(next('A', state(1, 'Aja')), 'B');
  assert.equal(next('A', state(1, 'Aja', 'Blue')), 'D');
  assert.equal(next('D', state(1, 'Aja', 'Debut', '1989')), 'A');
});

test('it is the same letter if only that has something unplayed, and none when nothing has', () => {
  assert.equal(next('A', state(1, 'Aja', 'Blue', 'Debut', '1989')), 'A');
  assert.equal(next('A', state(1, ...albums.map((a) => a.id))), null);
});

test('played albums go last, each part in order', () => {
  assert.deepEqual(unplayedFirst(groups.get('A'), state(1, 'Abbey Road')).map((a) => a.name), ['Aja', 'Abbey Road']);
});

test('starting again clears the marks but not the dates', () => {
  const again = state(2, 'Aja');
  assert.equal(isPlayed(again, 'Aja'), false);
  assert.equal(playedAt(again, 'Aja'), AT);
  assert.equal(playedAt(again, 'Blue'), null);
});

test('a later day is by the clock on the wall, not 24 hours', () => {
  const evening = new Date(2026, 11, 29, 23, 50);
  assert.equal(isLaterDay(evening.toISOString(), new Date(2026, 11, 29, 23, 59)), false);
  assert.equal(isLaterDay(evening.toISOString(), new Date(2026, 11, 30, 0, 1)), true);
  assert.equal(isLaterDay(evening.toISOString(), new Date(2027, 0, 3)), true);
  assert.equal(isLaterDay(evening.toISOString(), new Date(2026, 11, 28)), false); // A clock that is behind.
});

test('the last play counts only this letter, since moving to it, in this time through', () => {
  const play = (at, letter, pass = 2) => ({ at: `2026-12-${at}T12:00:00.000Z`, letter, pass });
  const now = { letter: 'A', letterSince: '2026-12-10T00:00:00.000Z', pass: 2 };
  const last = (...listened) => lastPlay({ ...now, listened: { x: listened } });
  assert.equal(last(play('11', 'A'), play('13', 'A'), play('12', 'A')), play('13').at);
  assert.equal(last(play('09', 'A')), null);
  assert.equal(last(play('11', 'B')), null);
  assert.equal(last(play('11', 'A', 1)), null);
  assert.equal(last(play('11', undefined)), null);
  assert.equal(lastPlay({ ...now, listened: {} }), null);
});

test('a failed save is an error with a clear message', async (t) => {
  const { mock } = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('offline'); });
  await assert.rejects(saveChange('letter', {}), /can't reach its server/);
  mock.mockImplementation(async () => new Response('{"error":"Nothing was changed."}', { status: 500 }));
  await assert.rejects(saveChange('letter', {}), /Nothing was changed/);
  mock.mockImplementation(async () => new Response('<html>', { status: 403 }));
  await assert.rejects(saveChange('letter', {}), /403/);
});

test('saving carries on if the page is left', async (t) => {
  const { mock } = t.mock.method(globalThis, 'fetch', async () => new Response('{}'));
  await saveChange('play', {});
  assert.equal(mock.calls[0].arguments[1].keepalive, true);
});
