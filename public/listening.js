// What has been played. It is kept on the server, so every device shares it.

const playsOf = (state, id) => state.listened[id] ?? [];

/** Whether an album has been played since the current time through the alphabet began. */
export const isPlayed = (state, id) => playsOf(state, id).at(-1)?.pass === state.pass;

/** When an album was last played, if ever. */
export const playedAt = (state, id) => playsOf(state, id).at(-1)?.at ?? null;

/** When something was last played from the current letter, since moving to it. Older plays don't say their letter. */
export function lastPlay(state) {
  const times = Object.values(state.listened).flat()
    .filter((play) => play.letter === state.letter && play.pass === state.pass && play.at >= (state.letterSince ?? ''))
    .map((play) => play.at);
  return times.sort().at(-1) ?? null;
}

/** Whether `now` is on a later day than `at`, going by this device's clock and time zone. */
export function isLaterDay(at, now = new Date()) {
  return new Date(now).setHours(0, 0, 0, 0) > new Date(at).setHours(0, 0, 0, 0);
}

export const loadState = () => call('state');

/** Saves one change: `play`, `undo`, `clear`, `letter`, `move` or `restart`. Resolves to the new state. */
export const saveChange = (name, fields) => call(name, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(fields),
  keepalive: true, // Finishes even if a link to Spotify takes over from this page.
});

let version = null; // The page's version when it was first heard of, and whether it has changed since.
let outdated = false;
/** Whether the server now has a newer page than this one. */
export const isOutdated = () => outdated;

async function call(name, options) {
  let res;
  try {
    res = await fetch(`/api/${name}`, options);
  } catch {
    throw new Error('This page can\'t reach its server. Check your connection, then try again.');
  }
  const current = res.headers.get('App-Version');
  version ??= current;
  outdated = Boolean(current) && current !== version;
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) throw new Error(body?.error ?? `The server returned an error (${res.status}). Please try again.`);
  return body;
}
