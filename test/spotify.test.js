import test from 'node:test';
import assert from 'node:assert/strict';
import { get, loadAlbums } from '../public/spotify.js';

const reply = (status, body = {}, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const item = (n) => ({ added_at: '2026-01-01T00:00:00Z', album: { id: `${n}`, name: `Album ${n}`, artists: [{ name: 'X' }, { name: 'Y' }], uri: `spotify:album:${n}`, images: [] } });
function mockFetch(t, replies) {
  return t.mock.method(globalThis, 'fetch', async () => replies.shift());
}

test('loads every page of the library', async (t) => {
  const all = Array.from({ length: 120 }, (_, n) => item(n));
  const mock = t.mock.method(globalThis, 'fetch', async (url) => {
    const offset = Number(new URL(url).searchParams.get('offset'));
    return reply(200, { items: all.slice(offset, offset + 50), total: 120, next: offset + 50 < 120 ? 'more' : null });
  });
  const albums = await loadAlbums(async () => 'token');
  assert.equal(albums.length, 120);
  assert.equal(albums[0].artists, 'X, Y');
  assert.equal(mock.mock.callCount(), 3);
});

test('gets a new token once when the old one is refused', async (t) => {
  mockFetch(t, [reply(401), reply(200, { ok: 1 })]);
  const asked = [];
  await get('https://x.test', async (rejected) => { asked.push(rejected); return rejected ? 'new' : 'old'; });
  assert.deepEqual(asked, [undefined, 'old']);
});

test('waits as long as Spotify asks, then retries', async (t) => {
  mockFetch(t, [reply(429, {}, { 'Retry-After': '7' }), reply(200, { ok: 1 })]);
  const waits = [];
  assert.deepEqual(await get('https://x.test', async () => 't', async (s) => waits.push(s)), { ok: 1 });
  assert.deepEqual(waits, [7]);
});

test('does not retry when the quota is used up', async (t) => {
  const mock = mockFetch(t, [reply(429, { reason: 'QUOTA_EXCEEDED' }, { 'Retry-After': '30' })]);
  await assert.rejects(get('https://x.test', async () => 't'), /slow down/);
  assert.equal(mock.mock.callCount(), 1);
});
