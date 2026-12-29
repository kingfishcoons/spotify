import test from 'node:test';
import assert from 'node:assert/strict';
import { get, loadAlbums, PlayPermissionRequired, playAlbum } from '../public/spotify.js';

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

const failure = (status, reason, message = '') => reply(status, { error: { status, reason, message } });

test('plays an album, accepting an empty reply', async (t) => {
  const mock = mockFetch(t, [new Response(null, { status: 204 })]);
  await playAlbum('spotify:album:1', async () => 'token');
  const [url, options] = mock.mock.calls[0].arguments;
  assert.equal(url, 'https://api.spotify.com/v1/me/player/play');
  assert.equal(options.method, 'PUT');
  assert.equal(options.headers.Authorization, 'Bearer token');
  assert.deepEqual(JSON.parse(options.body), { context_uri: 'spotify:album:1' });
});

test('says to open Spotify when no device is active', async (t) => {
  mockFetch(t, [failure(404, 'NO_ACTIVE_DEVICE')]);
  await assert.rejects(playAlbum('spotify:album:1', async () => 't'), /Open Spotify/);
});

test('play retries once with a new token', async (t) => {
  const mock = mockFetch(t, [reply(401), new Response(null, { status: 204 })]);
  await playAlbum('spotify:album:1', async (rejected) => (rejected ? 'new' : 'old'));
  const [first, second] = mock.mock.calls.map((call) => call.arguments[1]);
  assert.equal(first.headers.Authorization, 'Bearer old');
  assert.equal(second.headers.Authorization, 'Bearer new');
  assert.equal(second.method, 'PUT');
  assert.equal(second.body, first.body);
});

test('play waits when Spotify asks', async (t) => {
  mockFetch(t, [reply(429, {}, { 'Retry-After': '3' }), new Response(null, { status: 204 })]);
  const waits = [];
  await playAlbum('spotify:album:1', async () => 't', async (s) => waits.push(s));
  assert.deepEqual(waits, [3]);
});

test('asks for permission when the sign-in cannot play', async (t) => {
  mockFetch(t, [failure(403, undefined, 'Insufficient client scope'), reply(401), failure(401, undefined, 'Permissions missing')]);
  await assert.rejects(playAlbum('spotify:album:1', async () => 't'), PlayPermissionRequired);
  await assert.rejects(playAlbum('spotify:album:1', async () => 't'), PlayPermissionRequired);
});
