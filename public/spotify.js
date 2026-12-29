const API = 'https://api.spotify.com/v1';
const MAX_RETRIES = 3;
const MAX_WAIT_SECONDS = 60;

const sleep = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

/** Spotify needs the listener to connect again and allow more. */
export class PermissionRequired extends Error {}
class NoDevice extends Error {}

/** GET JSON from Spotify. */
export async function get(url, getToken, wait = sleep) {
  return (await request(url, getToken, { wait })).json();
}

/**
 * Sends a request to Spotify. `getToken(rejected)` supplies a token, or a new one if one was refused.
 * `explain(status, error)` can return a more helpful Error for a failure.
 */
async function request(url, getToken, { wait = sleep, explain = () => {}, ...options } = {}) {
  let token = await getToken();
  let refreshed = false;
  for (let retries = 0; ;) {
    const res = await fetch(url, { ...options, headers: { ...options.headers, Authorization: `Bearer ${token}` } });
    if (res.ok) return res;

    if (res.status === 401 && !refreshed) {
      refreshed = true;
      token = await getToken(token);
      continue;
    }
    if (res.status === 429) {
      const body = await res.json().catch(() => ({}));
      const seconds = Number(res.headers.get('Retry-After')) || 2 ** retries;
      const quota = (body.reason ?? body.error?.reason) === 'QUOTA_EXCEEDED';
      if (quota || seconds > MAX_WAIT_SECONDS || retries >= MAX_RETRIES) {
        throw new Error(`Spotify has asked us to slow down. Try again in about ${Math.ceil(seconds / 60)} min.`);
      }
      retries += 1;
      await wait(seconds);
      continue;
    }
    const body = await res.json().catch(() => ({}));
    const explained = explain(res.status, body.error ?? {});
    if (explained) throw explained;
    if (res.status === 403) {
      throw new Error('Spotify refused access. The Spotify app owner needs Premium, and other people must be added under User Management.');
    }
    throw new Error(`Spotify returned an error (${res.status}). Please try again.`);
  }
}

/**
 * Starts an album where Spotify is active, or else on the only device that is open. Resolves to one of:
 * `{ playing }` (the device's name, if known), `{ choose }` (devices to pick from),
 * `{ asleep: true }` (no device can play) or `{ reconnect: true }` (not allowed to look for devices).
 */
export async function startAlbum(uri, getToken, canSeeDevices) {
  try {
    await playAlbum(uri, getToken);
    return { playing: 'Spotify' };
  } catch (err) {
    if (!(err instanceof NoDevice)) throw err;
  }
  if (!canSeeDevices) return { reconnect: true };
  // An app that is open but idle isn't active, so it has to be named.
  let devices;
  try {
    devices = await loadDevices(getToken);
  } catch (err) {
    if (err instanceof PermissionRequired) return { reconnect: true };
    throw err;
  }
  if (devices.length > 1) return { choose: devices };
  return devices.length ? startAlbumOn(devices[0], uri, getToken) : { asleep: true };
}

/** Starts an album on one device. Resolves like `startAlbum`. */
export async function startAlbumOn(device, uri, getToken) {
  try {
    await playAlbum(uri, getToken, { deviceId: device.id });
    return { playing: device.name };
  } catch (err) {
    if (err instanceof NoDevice) return { asleep: true };
    throw err;
  }
}

async function loadDevices(getToken) {
  const res = await request(`${API}/me/player/devices`, getToken, { explain: explainPermission });
  const { devices } = await res.json();
  return devices.filter((d) => d.id && !d.is_restricted).map(({ id, name }) => ({ id, name }));
}

/** Plays on `deviceId`, or on whichever device is active. */
export async function playAlbum(uri, getToken, { deviceId, wait } = {}) {
  const query = deviceId ? `?${new URLSearchParams({ device_id: deviceId })}` : '';
  await request(`${API}/me/player/play${query}`, getToken, {
    wait,
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ context_uri: uri }),
    explain: (status, error) => {
      if (error.reason === 'NO_ACTIVE_DEVICE' || (deviceId && status === 404)) return new NoDevice('No device can play.');
      if (error.reason === 'PREMIUM_REQUIRED') return new Error('Spotify only allows this with Premium.');
      return explainPermission(status, error);
    },
  });
}

function explainPermission(status, { message = '' }) {
  if ((status === 401 || status === 403) && /scope|permission/i.test(message)) {
    return new PermissionRequired('Spotify needs your permission for this.');
  }
}

/** Every album saved in the library, reduced to what the page needs. */
export async function loadAlbums(getToken, onProgress = () => {}) {
  const albums = new Map(); // By id, in case the library shifts while paging.
  let offset = 0;
  for (;;) {
    const page = await get(`${API}/me/albums?limit=50&offset=${offset}`, getToken);
    for (const { added_at, album } of page.items) {
      albums.set(album.id, {
        id: album.id,
        name: album.name,
        artists: album.artists.map((a) => a.name).join(', '),
        uri: album.uri,
        image: (album.images.find((i) => i.width === 300) ?? album.images[0])?.url ?? null,
        addedAt: added_at,
      });
    }
    offset += page.items.length;
    onProgress(offset, page.total);
    if (!page.next || page.items.length === 0) return [...albums.values()];
  }
}
