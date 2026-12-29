import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.js';

async function serve(t) {
  const dir = await mkdtemp(join(tmpdir(), 'az-'));
  const server = createApp(dir);
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(async () => {
    await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
    await rm(dir, { recursive: true });
  });
  return (path) => fetch(`http://127.0.0.1:${server.address().port}${path}`);
}

/** The size a PNG says it is. */
async function sizeOf(res) {
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  const png = Buffer.from(await res.arrayBuffer());
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  return `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;
}

test('the page can be installed', async (t) => {
  const get = await serve(t);
  const res = await get('/manifest.webmanifest');
  assert.equal(res.headers.get('content-type'), 'application/manifest+json');
  const manifest = await res.json();
  assert.equal(manifest.name, 'Albums A–Z');
  assert.equal(manifest.display, 'standalone');
  assert.deepEqual([manifest.id, manifest.start_url, manifest.scope], ['/', '/', '/']);
  assert.deepEqual(manifest.icons.map((icon) => `${icon.purpose} ${icon.sizes}`), ['any 192x192', 'any 512x512', 'maskable 192x192', 'maskable 512x512']);
  for (const icon of manifest.icons) assert.equal(await sizeOf(await get(icon.src)), icon.sizes);
  assert.equal(await sizeOf(await get('/apple-touch-icon.png')), '180x180');

  const page = await (await get('/')).text();
  for (const [, path] of page.matchAll(/<link[^>]* href="([^"]+)"/g)) assert.equal((await get(path)).status, 200, path);
});

test('nothing else can be fetched', async (t) => {
  const get = await serve(t);
  for (const path of ['/icon/icon.svg', '/icon.svg', '/icon-48.png', '/server.js', '/package.json', '/data/history.json', '/history.json', '/.git/config', '/%2e%2e/server.js']) {
    assert.equal((await get(path)).status, 404, path);
  }
});

test('replies about the history say which version the page is', async (t) => {
  const get = await serve(t);
  const version = (await get('/api/state')).headers.get('app-version');
  assert.match(version, /^[0-9a-f]{16}$/);
  assert.equal((await get('/api/nonsense')).headers.get('app-version'), version);
});
