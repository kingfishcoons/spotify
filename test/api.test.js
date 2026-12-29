import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  return {
    file: join(dir, 'history.json'),
    dir,
    restart: async () => { await stop(); await start(); },
    state: async () => (await fetch(`${base}/api/state`)).json(),
    send: (name, body, headers = {}, method = 'POST') => fetch(`${base}/api/${name}`, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: base, ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  };
}
const json = async (reply) => (await reply).json();

test('starts empty without writing a file', async (t) => {
  const app = await serve(t);
  assert.deepEqual(await app.state(), { version: 1, letter: null, pass: 1, passStarted: null, listened: {} });
  assert.deepEqual(await readdir(app.dir), []);
});

test('marking saves the date and the next letter, and undo restores both', async (t) => {
  const app = await serve(t);
  await app.send('letter', { letter: 'B' });
  const before = Date.now();
  const marked = await json(app.send('mark', { album: album(1), letter: 'C' }));
  assert.equal(marked.letter, 'C');
  assert.equal(marked.listened[album(1)].length, 1);
  assert.ok(Date.parse(marked.listened[album(1)][0].at) >= before);
  const undone = await json(app.send('unmark', { album: album(1), letter: 'B' }));
  assert.equal(undone.letter, 'B');
  assert.deepEqual(undone.listened, {});
});

test('marking twice keeps the first date', async (t) => {
  const app = await serve(t);
  const first = await json(app.send('mark', { album: album(1), letter: 'C' }));
  const second = await json(app.send('mark', { album: album(1), letter: 'D' }));
  assert.deepEqual(second.listened, first.listened);
});

test('un-marking alone leaves the letter', async (t) => {
  const app = await serve(t);
  await app.send('mark', { album: album(1), letter: 'C' });
  assert.equal((await json(app.send('unmark', { album: album(1) }))).letter, 'C');
});

test('starting again keeps old dates, and happens once', async (t) => {
  const app = await serve(t);
  const { listened } = await json(app.send('mark', { album: album(1), letter: 'C' }));
  await Promise.all([app.send('restart', { pass: 1 }), app.send('restart', { pass: 1 })]);
  const state = await app.state();
  assert.equal(state.pass, 2);
  assert.equal(state.letter, 'A');
  assert.ok(state.passStarted);
  assert.deepEqual(state.listened, listened);
  // A second listen adds a date, and undoing it leaves the old one.
  assert.equal((await json(app.send('mark', { album: album(1), letter: 'C' }))).listened[album(1)].length, 2);
  assert.deepEqual((await json(app.send('unmark', { album: album(1) }))).listened, listened);
});

test('a browser\'s old letter is used only if there is none', async (t) => {
  const app = await serve(t);
  assert.equal((await json(app.send('letter', { letter: 'H', ifUnset: true }))).letter, 'H');
  assert.equal((await json(app.send('letter', { letter: 'Q', ifUnset: true }))).letter, 'H');
});

test('simultaneous changes are all kept', async (t) => {
  const app = await serve(t);
  const replies = await Promise.all(Array.from({ length: 50 }, (_, n) => app.send('mark', { album: album(n), letter: 'B' })));
  assert.ok(replies.every((res) => res.ok));
  assert.equal(Object.keys((await app.state()).listened).length, 50);
  assert.deepEqual(await readdir(app.dir), ['history.json']);
});

test('history survives a restart', async (t) => {
  const app = await serve(t);
  await app.send('mark', { album: album(1), letter: '0–9' });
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
    const res = await app.send('mark', { album: album(1), letter: 'B' });
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /can't be read/);
    assert.match((await app.state()).error, /can't be read/);
    assert.equal(await readFile(app.file, 'utf8'), text);
  }
});

test('works again once the file is repaired', async (t) => {
  const app = await serve(t);
  t.mock.method(console, 'error', () => {});
  await app.send('mark', { album: album(1), letter: 'B' });
  const good = await readFile(app.file, 'utf8');
  await writeFile(app.file, 'oops');
  assert.equal((await app.send('letter', { letter: 'C' })).status, 500);
  await writeFile(app.file, good);
  assert.equal((await app.send('letter', { letter: 'C' })).status, 200);
});

test('refuses invalid changes', async (t) => {
  const app = await serve(t);
  const invalid = [
    ['mark', { album: 'short', letter: 'B' }], ['mark', { album: `${album(1)}/`, letter: 'B' }],
    ['mark', { album: album(1), letter: 'b' }], ['mark', { album: album(1) }], ['mark', { album: [album(1)], letter: 'B' }],
    ['mark', { album: album(1), letter: 'B', at: '2020-01-01' }], ['unmark', {}], ['letter', { letter: 'AA' }],
    ['letter', { letter: 'A', ifUnset: 'yes' }], ['restart', {}], ['restart', { pass: '1' }],
    ['letter', null], ['letter', []], ['letter', '{'], ['letter', ''],
  ];
  for (const [name, body] of invalid) {
    assert.equal((await app.send(name, body)).status, 400, `${name} ${JSON.stringify(body)}`);
  }
  assert.equal((await app.send('letter', { letter: 'A', ifUnset: 'x'.repeat(2000) })).status, 413);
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
