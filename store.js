// Keeps the current letter and what has been listened to, in one JSON file.
import { mkdir, open, readFile, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { GROUPS } from './public/letters.js';

const EMPTY = { version: 1, letter: null, pass: 1, passStarted: null, listened: {} };

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isDate = (value) => typeof value === 'string' && !Number.isNaN(Date.parse(value));
export const isPass = (value) => Number.isInteger(value) && value > 0;
export const isLetter = (value) => GROUPS.includes(value);
export const isAlbumId = (value) => typeof value === 'string' && /^[0-9A-Za-z]{22}$/.test(value);

function isValid(state) {
  return isObject(state) && state.version === EMPTY.version
    && (state.letter === null || isLetter(state.letter))
    && isPass(state.pass) && (state.passStarted === null || isDate(state.passStarted))
    && isObject(state.listened)
    && Object.entries(state.listened).every(([id, times]) => isAlbumId(id) && Array.isArray(times)
      && times.every((time) => isObject(time) && isDate(time.at) && isPass(time.pass)));
}

/** Each change edits the state, and returns false if there is nothing to save. */
const CHANGES = {
  mark(state, { album, letter }, now) {
    const times = state.listened[album] ?? [];
    if (times.at(-1)?.pass !== state.pass) state.listened[album] = [...times, { at: now, pass: state.pass }];
    state.letter = letter;
  },
  unmark(state, { album, letter }) {
    const times = (state.listened[album] ?? []).filter((time) => time.pass !== state.pass);
    if (times.length) state.listened[album] = times;
    else delete state.listened[album];
    if (letter) state.letter = letter;
  },
  letter(state, { letter, ifUnset }) {
    if (ifUnset && state.letter) return false;
    state.letter = letter;
  },
  /** `pass` is the one being finished, so that two devices can't start again twice. */
  restart(state, { pass }, now) {
    if (pass !== state.pass) return false;
    state.pass += 1;
    state.passStarted = now;
    state.letter = GROUPS[0];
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
