// The JSON API for the shared history. One small change per request, so devices can't undo each other's.
import { isAlbumId, isDate, isLetter, isPass } from './store.js';

const MAX_BODY_BYTES = 1024;
const orNull = (check) => (value) => value === null || check(value);

// What each change accepts.
const FIELDS = {
  play: { album: isAlbumId, letter: isLetter },
  undo: { album: isAlbumId, at: isDate },
  clear: { album: isAlbumId },
  letter: { letter: isLetter },
  move: { from: orNull(isLetter), to: isLetter, played: orNull(isDate) },
  restart: { pass: isPass },
};

class Refused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function isSameOrigin({ origin, host }) {
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Refused(413, 'That request is too large.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw new Refused(400, 'That request is not valid JSON.');
  }
}

async function answer(req, name, store) {
  if (name === 'state') {
    if (req.method !== 'GET') throw new Refused(405, 'Use GET.');
    return store.read();
  }
  if (!Object.hasOwn(FIELDS, name)) throw new Refused(404, 'Not found.');
  if (req.method !== 'POST') throw new Refused(405, 'Use POST.');
  if (!isSameOrigin(req.headers)) throw new Refused(403, 'Changes are only accepted from this page.');
  if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) throw new Refused(415, 'Send JSON.');

  const body = await readBody(req);
  const fields = FIELDS[name];
  const valid = typeof body === 'object' && body !== null
    && Object.keys(body).every((key) => Object.hasOwn(fields, key))
    && Object.entries(fields).every(([key, check]) => check(body[key]));
  if (!valid) throw new Refused(400, 'That request has missing or unexpected values.');
  return store.change(name, body);
}

/** Answers a request for /api/`name`. */
export async function handleApi(req, res, name, store) {
  let status = 200;
  let body;
  try {
    body = await answer(req, name, store);
  } catch (err) {
    status = err.status ?? 500;
    body = { error: err.status ? err.message : 'Your history can\'t be read or saved on the server. Nothing was changed.' };
    if (!err.status) console.error(`History: ${err.message}`);
  }
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  if (status === 413) headers.Connection = 'close'; // The rest of the body is not read.
  res.writeHead(status, headers).end(JSON.stringify(body));
}
