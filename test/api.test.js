import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lastPlay } from '../public/listening.js';
import { createApp } from '../server.js';

const album = (n) => `album${String(n).padStart(17, '0')}`;

/** A server with its own empty data folder. `restart` starts a new one on the same data. */
async function serve(t) {
  const dir = await mkdtemp(join(tmpdir(), 'az-'));
  let server;
  let base;
  const start = async () => {
    server = createApp(dir);
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    base = `http://127.0.0.1:${server.address().port}`;
  };
  const stop = () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  await start();
  t.after(async () => { await stop(); await rm(dir, { recursive: true }); });
  const send = (name, body, headers = {}, method = 'POST') => fetch(`${base}/api/${name}`, {
    method,
    headers: { 'Content-Type': 'application/json', Origin: base, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return {
    file: join(dir, 'history.json'),
    dir,
    send,
    /** Makes a change that should work, and gives the new state. */
    change: async (name, body) => {
      const res = await send(name, body);
      assert.equal(res.status, 200);
      return res.json();
    },
    restart: async () => { await stop(); await start(); },
    state: async () => (await fetch(`${base}/api/state`)).json(),
  };
}

const plays = (state, n) => state.listened[album(n)] ?? [];
/** Plays have a time in milliseconds, so this makes sure that two differ. */
const tick = () => new Promise((resolve) => { setTimeout(resolve, 2); });

test('starts empty without writing a file', async (t) => {
  const app = await serve(t);
  assert.deepEqual(await app.state(), { version: 1, letter: null, letterSince: null, pass: 1, passStarted: null, listened: {} });
  assert.deepEqual(await readdir(app.dir), []);
});

test('playing saves the date and leaves the letter', async (t) => {
  const app = await serve(t);
  await app.change('letter', { letter: 'B' });
  const before = Date.now();
  const state = await app.change('play', { album: album(1), letter: 'B' });
  assert.equal(state.letter, 'B');
  assert.equal(plays(state, 1).length, 1);
  assert.ok(Date.parse(plays(state, 1)[0].at) >= before);
  assert.equal(lastPlay(state), plays(state, 1)[0].at);
});

test('undo removes the play, or goes back to the earlier date after a replay', async (t) => {
  const app = await serve(t);
  const [first] = plays(await app.change('play', { album: album(1), letter: 'B' }), 1);
  await tick();
  const replay = plays(await app.change('play', { album: album(1), letter: 'B' }), 1);
  assert.deepEqual(replay[0], first);
  assert.deepEqual(plays(await app.change('undo', { album: album(1), at: replay[1].at }), 1), [first]);
  assert.deepEqual((await app.change('undo', { album: album(1), at: first.at })).listened, {});
});

test('clearing removes every play in this time through, and keeps older ones', async (t) => {
  const app = await serve(t);
  const [old] = plays(await app.change('play', { album: album(1), letter: 'B' }), 1);
  await app.change('restart', { pass: 1 });
  await app.change('play', { album: album(1), letter: 'A' });
  await app.change('play', { album: album(1), letter: 'A' });
  assert.deepEqual(plays(await app.change('clear', { album: album(1) }), 1), [old]);
});

test('two devices moving on together move once', async (t) => {
  const app = await serve(t);
  await app.change('letter', { letter: 'A' });
  const played = lastPlay(await app.change('play', { album: album(1), letter: 'A' }));
  const move = { from: 'A', to: 'B', played };
  const replies = await Promise.all([app.change('move', move), app.change('move', move)]);
  assert.deepEqual(replies.map((state) => state.letter), ['B', 'B']);
  assert.equal(replies[0].letterSince, replies[1].letterSince);
  assert.equal(lastPlay(replies[1]), null); // So nothing moves it again until something is played.
});

test('does not move on if another device has played something or changed the letter', async (t) => {
  const app = await serve(t);
  await app.change('letter', { letter: 'A' });
  const played = lastPlay(await app.change('play', { album: album(1), letter: 'A' }));
  await tick();
  await app.change('play', { album: album(2), letter: 'A' });
  assert.equal((await app.change('move', { from: 'A', to: 'B', played })).letter, 'A');
  await app.change('letter', { letter: 'H' });
  assert.equal((await app.change('move', { from: 'A', to: 'B', played })).letter, 'H');
});

test('a letter chosen by hand waits for something to be played from it', async (t) => {
  const app = await serve(t);
  await app.change('letter', { letter: 'A' });
  await app.change('play', { album: album(1), letter: 'A' });
  await tick();
  await app.change('letter', { letter: 'H' });
  await tick();
  assert.equal(lastPlay(await app.change('letter', { letter: 'A' })), null); // Back again, but not played since.
  assert.equal(lastPlay(await app.change('play', { album: album(2), letter: 'H' })), null); // From a page that was behind.
  assert.ok(lastPlay(await app.change('play', { album: album(2), letter: 'A' })));
});

test('undoing the only play means the letter has not been played', async (t) => {
  const app = await serve(t);
  await app.change('letter', { letter: 'A' });
  const at = lastPlay(await app.change('play', { album: album(1), letter: 'A' }));
  assert.equal(lastPlay(await app.change('undo', { album: album(1), at })), null);
});

test('a browser\'s first letter is used only if there is none', async (t) => {
  const app = await serve(t);
  assert.equal((await app.change('move', { from: null, to: 'H', played: null })).letter, 'H');
  assert.equal((await app.change('move', { from: null, to: 'Q', played: null })).letter, 'H');
});

test('starting again keeps old dates, and happens once', async (t) => {
  const app = await serve(t);
  const { listened } = await app.change('play', { album: album(1), letter: 'C' });
  await Promise.all([app.change('restart', { pass: 1 }), app.change('restart', { pass: 1 })]);
  const state = await app.state();
  assert.equal(state.pass, 2);
  assert.equal(state.letter, 'A');
  assert.ok(state.passStarted);
  assert.deepEqual(state.listened, listened);
});

test('reads history saved before plays had a letter, and keeps it', async (t) => {
  const app = await serve(t);
  const old = { version: 1, letter: 'C', pass: 1, passStarted: null, listened: { [album(1)]: [{ at: '2026-12-29T14:30:00.000Z', pass: 1 }] } };
  await writeFile(app.file, JSON.stringify(old));
  assert.deepEqual(await app.state(), old);
  assert.equal(lastPlay(old), null); // It had already moved on from this play.
  const state = await app.change('play', { album: album(2), letter: 'C' });
  assert.deepEqual(plays(state, 1), old.listened[album(1)]);
  assert.equal(lastPlay(state), plays(state, 2)[0].at);
});

test('simultaneous changes are all kept', async (t) => {
  const app = await serve(t);
  await Promise.all(Array.from({ length: 50 }, (_, n) => app.change('play', { album: album(n), letter: 'B' })));
  assert.equal(Object.keys((await app.state()).listened).length, 50);
  assert.deepEqual(await readdir(app.dir), ['history.json']);
});

test('history survives a restart', async (t) => {
  const app = await serve(t);
  await app.change('play', { album: album(1), letter: '0–9' });
  const before = await app.state();
  await app.restart();
  assert.deepEqual(await app.state(), before);
});

test('a damaged file is reported and never replaced', async (t) => {
  const app = await serve(t);
  t.mock.method(console, 'error', () => {});
  const damaged = ['', '{"version":1,', '[]', '{"version":2}', '{"version":1,"letter":"A","pass":1,"passStarted":null,"listened":{"x":[]}}'];
  for (const text of damaged) {
    await writeFile(app.file, text);
    const res = await app.send('play', { album: album(1), letter: 'B' });
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /can't be read/);
    assert.match((await app.state()).error, /can't be read/);
    assert.equal(await readFile(app.file, 'utf8'), text);
  }
});

test('works again once the file is repaired', async (t) => {
  const app = await serve(t);
  t.mock.method(console, 'error', () => {});
  await app.change('play', { album: album(1), letter: 'B' });
  const good = await readFile(app.file, 'utf8');
  await writeFile(app.file, 'oops');
  assert.equal((await app.send('letter', { letter: 'C' })).status, 500);
  await writeFile(app.file, good);
  assert.equal((await app.send('letter', { letter: 'C' })).status, 200);
});

test('refuses invalid changes', async (t) => {
  const app = await serve(t);
  const invalid = [
    ['play', { album: 'short', letter: 'B' }], ['play', { album: `${album(1)}/`, letter: 'B' }],
    ['play', { album: album(1), letter: 'b' }], ['play', { album: album(1) }], ['play', { album: [album(1)], letter: 'B' }],
    ['play', { album: album(1), letter: 'B', at: '2020-01-01' }], ['clear', {}], ['undo', { album: album(1) }],
    ['undo', { album: album(1), at: 'never' }], ['letter', { letter: 'AA' }], ['letter', { letter: null }],
    ['move', { from: 'A', to: 'B' }], ['move', { from: 'A', to: null, played: null }], ['move', { to: 'B', played: null }],
    ['restart', {}], ['restart', { pass: '1' }], ['letter', null], ['letter', []], ['letter', '{'], ['letter', ''],
  ];
  for (const [name, body] of invalid) {
    assert.equal((await app.send(name, body)).status, 400, `${name} ${JSON.stringify(body)}`);
  }
  assert.equal((await app.send('letter', { letter: 'x'.repeat(2000) })).status, 413);
  assert.equal((await app.send('nonsense', {})).status, 404);
  assert.equal((await app.send('constructor', {})).status, 404);
  assert.equal((await app.send('letter', { letter: 'A' }, {}, 'PUT')).status, 405);
  assert.deepEqual(await readdir(app.dir), []);
});

test('accepts changes only as JSON from its own page', async (t) => {
  const app = await serve(t);
  const send = (headers) => app.send('letter', { letter: 'B' }, headers);
  assert.equal((await send({ Origin: 'https://evil.example' })).status, 403);
  assert.equal((await send({ Origin: 'null' })).status, 403);
  assert.equal((await send({ Origin: '' })).status, 403);
  assert.equal((await send({ 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await send({ 'Content-Type': 'application/jsonp' })).status, 415);
  assert.equal((await send({ 'Content-Type': 'application/json; charset=utf-8' })).status, 200);
});
