import test from 'node:test';
import assert from 'node:assert/strict';
import { canPlay, canSeeDevices, getAccessToken } from '../public/auth.js';

const PLAY = 'user-library-read user-modify-playback-state';
const store = new Map();
globalThis.localStorage = {
  getItem: (key) => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, value),
  removeItem: (key) => store.delete(key),
};
Object.defineProperty(globalThis, 'navigator', { value: { locks: { request: (name, run) => run() } } });

const signedInWith = (tokens) => store.set('az.tokens', JSON.stringify({ accessToken: 'old', refreshToken: 'r', expiresAt: 0, ...tokens }));
const refreshReplies = (t, data) => t.mock.method(globalThis, 'fetch', async () =>
  new Response(JSON.stringify({ access_token: 'new', expires_in: 3600, ...data })));

test('older sign-ins cannot play', () => {
  signedInWith({});
  assert.equal(canPlay(), false);
  signedInWith({ scope: 'user-library-read' });
  assert.equal(canPlay(), false);
});

test('sign-ins from before the device list can still play', () => {
  signedInWith({ scope: PLAY });
  assert.equal(canPlay(), true);
  assert.equal(canSeeDevices(), false);
  signedInWith({ scope: `${PLAY} user-read-playback-state` });
  assert.equal(canSeeDevices(), true);
});

test('keeps the granted scope when a refresh leaves it out', async (t) => {
  signedInWith({ scope: PLAY });
  refreshReplies(t, {});
  assert.equal(await getAccessToken('id'), 'new');
  assert.equal(canPlay(), true);
});

test('an older sign-in still cannot play after a refresh', async (t) => {
  signedInWith({});
  refreshReplies(t, { scope: 'user-library-read' });
  assert.equal(await getAccessToken('id'), 'new');
  assert.equal(canPlay(), false);
});
