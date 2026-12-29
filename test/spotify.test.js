import test from 'node:test';
import assert from 'node:assert/strict';
import { get, loadAlbums, PermissionRequired, playAlbum, startAlbum, startAlbumOn } from '../public/spotify.js';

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
  await playAlbum('spotify:album:1', async () => 't', { wait: async (s) => waits.push(s) });
  assert.deepEqual(waits, [3]);
});

test('asks for permission when the sign-in cannot play', async (t) => {
  mockFetch(t, [failure(403, undefined, 'Insufficient client scope'), reply(401), failure(401, undefined, 'Permissions missing')]);
  await assert.rejects(playAlbum('spotify:album:1', async () => 't'), PermissionRequired);
  await assert.rejects(playAlbum('spotify:album:1', async () => 't'), PermissionRequired);
});

const URI = 'spotify:album:1';
const token = async () => 't';
const done = () => new Response(null, { status: 204 });
const idle = () => failure(404, 'NO_ACTIVE_DEVICE');
const phone = { id: 'p/1', name: 'Phone', is_restricted: false, is_active: false };
const speaker = { id: 's2', name: 'Speaker', is_restricted: false, is_active: false };
const urls = (mock) => mock.mock.calls.map((call) => call.arguments[0].replace('https://api.spotify.com/v1/me/player/', ''));

test('uses the active device without looking for others', async (t) => {
  const mock = mockFetch(t, [done()]);
  assert.deepEqual(await startAlbum(URI, token, true), { playing: 'Spotify' });
  assert.deepEqual(urls(mock), ['play']);
});

test('plays on the only idle device', async (t) => {
  const mock = mockFetch(t, [idle(), reply(200, { devices: [phone] }), done()]);
  assert.deepEqual(await startAlbum(URI, token, true), { playing: 'Phone' });
  assert.deepEqual(urls(mock), ['play', 'devices', 'play?device_id=p%2F1']);
  assert.deepEqual(JSON.parse(mock.mock.calls[2].arguments[1].body), { context_uri: URI });
});

test('asks when several devices could play, and starts nothing', async (t) => {
  const mock = mockFetch(t, [idle(), reply(200, { devices: [phone, speaker] })]);
  assert.deepEqual(await startAlbum(URI, token, true), { choose: [{ id: 'p/1', name: 'Phone' }, { id: 's2', name: 'Speaker' }] });
  assert.equal(mock.mock.callCount(), 2);
});

test('plays on the chosen device', async (t) => {
  const mock = mockFetch(t, [done()]);
  assert.deepEqual(await startAlbumOn(speaker, URI, token), { playing: 'Speaker' });
  assert.deepEqual(urls(mock), ['play?device_id=s2']);
});

test('is asleep when there are no devices, or none it may use', async (t) => {
  mockFetch(t, [
    idle(), reply(200, { devices: [] }),
    idle(), reply(200, { devices: [{ ...phone, is_restricted: true }, { ...speaker, id: null }] }),
  ]);
  assert.deepEqual(await startAlbum(URI, token, true), { asleep: true });
  assert.deepEqual(await startAlbum(URI, token, true), { asleep: true });
});

test('is asleep when the device has gone', async (t) => {
  mockFetch(t, [idle(), reply(200, { devices: [phone] }), failure(404, undefined, 'Device not found'), failure(404, undefined, 'Device not found')]);
  assert.deepEqual(await startAlbum(URI, token, true), { asleep: true });
  assert.deepEqual(await startAlbumOn(speaker, URI, token), { asleep: true });
});

test('older sign-ins still play, and reconnect only to find devices', async (t) => {
  const mock = mockFetch(t, [done(), idle(), idle(), failure(403, undefined, 'Insufficient client scope')]);
  assert.deepEqual(await startAlbum(URI, token, false), { playing: 'Spotify' });
  assert.deepEqual(await startAlbum(URI, token, false), { reconnect: true });
  assert.equal(mock.mock.callCount(), 2);
  assert.deepEqual(await startAlbum(URI, token, true), { reconnect: true });
});

test('looking for devices retries with a new token', async (t) => {
  const mock = mockFetch(t, [idle(), reply(401), reply(200, { devices: [phone] }), done()]);
  assert.deepEqual(await startAlbum(URI, token, true), { playing: 'Phone' });
  assert.equal(mock.mock.callCount(), 4);
});
