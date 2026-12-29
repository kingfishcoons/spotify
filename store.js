// Keeps the current letter and what has been played, in one JSON file.
import { mkdir, open, readFile, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { GROUPS } from './public/letters.js';
import { lastPlay } from './public/listening.js';

// `listened` has each album's plays by id. `letterSince` is when the letter became the current one.
const EMPTY = { version: 1, letter: null, letterSince: null, pass: 1, passStarted: null, listened: {} };

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
export const isDate = (value) => typeof value === 'string' && !Number.isNaN(Date.parse(value));
export const isPass = (value) => Number.isInteger(value) && value > 0;
export const isLetter = (value) => GROUPS.includes(value);
export const isAlbumId = (value) => typeof value === 'string' && /^[0-9A-Za-z]{22}$/.test(value);

/** Files from before `letterSince`, and before plays had a letter, are fine too. */
function isValid(state) {
  return isObject(state) && state.version === EMPTY.version
    && (state.letter === null || isLetter(state.letter))
    && (state.letterSince == null || isDate(state.letterSince))
    && isPass(state.pass) && (state.passStarted === null || isDate(state.passStarted))
    && isObject(state.listened)
    && Object.entries(state.listened).every(([id, times]) => isAlbumId(id) && Array.isArray(times)
      && times.every((time) => isObject(time) && isDate(time.at) && isPass(time.pass)
        && (time.letter === undefined || isLetter(time.letter))));
}

function setLetter(state, letter, now) {
  state.letter = letter;
  state.letterSince = now;
}

/** Keeps only the plays of an album that pass `keep`. */
function filterPlays(state, album, keep) {
  const plays = (state.listened[album] ?? []).filter(keep);
  if (plays.length) state.listened[album] = plays;
  else delete state.listened[album];
}

/** Each change edits the state, and returns false if there is nothing to save. */
const CHANGES = {
  /** `letter` is the one the album was played from, which may not be current if another device has moved on. */
  play(state, { album, letter }, now) {
    state.listened[album] = [...(state.listened[album] ?? []), { at: now, pass: state.pass, letter }];
  },
  /** Takes back one play, so an earlier one counts again. */
  undo(state, { album, at }) {
    filterPlays(state, album, (play) => play.at !== at || play.pass !== state.pass);
  },
  /** Takes back every play in this time through the alphabet. */
  clear(state, { album }) {
    filterPlays(state, album, (play) => play.pass !== state.pass);
  },
  letter(state, { letter }, now) {
    if (letter === state.letter) return false;
    setLetter(state, letter, now);
  },
  /** Moves on only if nothing has changed since the device looked, so that two devices move on once. */
  move(state, { from, to, played }, now) {
    if (state.letter !== from || lastPlay(state) !== played) return false;
    setLetter(state, to, now);
  },
  /** `pass` is the one being finished, so that two devices can't start again twice. */
  restart(state, { pass }, now) {
    if (pass !== state.pass) return false;
    state.pass += 1;
    state.passStarted = now;
    setLetter(state, GROUPS[0], now);
  },
};

export function createStore(file) {
  let queue = Promise.resolve();

  // Read every time, so a damaged file is noticed instead of being written over.
  async function read() {
    let text;
    try {
      text = await readFile(file, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return structuredClone(EMPTY); // Nothing saved yet.
      throw err;
    }
    const state = JSON.parse(text);
    if (!isValid(state)) throw new Error('The history file has unexpected contents.');
    return state;
  }

  /** Writes a new file and swaps it in, so a crash can't leave half a file. */
  async function write(state) {
    await mkdir(dirname(file), { recursive: true });
    const temporary = `${file}.tmp`;
    const handle = await open(temporary, 'w', 0o600);
    try {
      await handle.writeFile(JSON.stringify(state));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, file);
  }

  return {
    read,
    /** Applies one change after any that are waiting, and resolves to the new state. */
    change(name, fields) {
      const result = queue.then(async () => {
        const state = await read();
        if (CHANGES[name](state, fields, new Date().toISOString()) !== false) await write(state);
        return state;
      });
      queue = result.catch(() => {});
      return result;
    },
  };
}
