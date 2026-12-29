const API = 'https://api.spotify.com/v1';
const MAX_RETRIES = 3;
const MAX_WAIT_SECONDS = 60;

const sleep = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

/** GET from Spotify. `getToken(rejected)` supplies a token, or a new one if one was refused. */
export async function get(url, getToken, wait = sleep) {
  let token = await getToken();
  let refreshed = false;
  for (let retries = 0; ;) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) return res.json();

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
    if (res.status === 403) {
      throw new Error('Spotify refused access. The Spotify app owner needs Premium, and other people must be added under User Management.');
    }
    throw new Error(`Spotify returned an error (${res.status}). Please try again.`);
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
