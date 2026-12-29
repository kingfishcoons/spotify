// What has been listened to. It is kept on the server, so every device shares it.

/** Whether an album has been listened to since the current time through the alphabet began. */
export const isHeard = (state, id) => state.listened[id]?.at(-1)?.pass === state.pass;

/** When an album was last listened to, if ever. */
export const lastHeard = (state, id) => state.listened[id]?.at(-1)?.at ?? null;

/** Unheard albums first, each part in its usual order. */
export function unheardFirst(albums, state) {
  return [...albums.filter((a) => !isHeard(state, a.id)), ...albums.filter((a) => isHeard(state, a.id))];
}

export const loadState = () => call('state');

/** Saves one change: `mark`, `unmark`, `letter` or `restart`. Resolves to the new state. */
export const saveChange = (name, fields) => call(name, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(fields),
});

async function call(name, options) {
  let res;
  try {
    res = await fetch(`/api/${name}`, options);
  } catch {
    throw new Error('This page can\'t reach its server. Check your connection, then try again.');
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) throw new Error(body?.error ?? `The server returned an error (${res.status}). Please try again.`);
  return body;
}
