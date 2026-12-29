import { canPlay, canSeeDevices, finishSignIn, getAccessToken, isSignedIn, redirectUri, signIn, signOut, SignInRequired } from './auth.js';
import { albumSet, currentGroup, groupAlbums, GROUPS, stepGroup } from './letters.js';
import { loadAlbums, PermissionRequired, startAlbum, startAlbumOn } from './spotify.js';

const CLIENT_ID = 'az.clientId';
const LIBRARY = 'az.library';
const LETTER = 'az.letter';
const RECONNECT_TO_PLAY = 'To play from here, Spotify needs you to connect again. Your albums and letter are kept.';
const $ = (id) => document.getElementById(id);
const clientId = () => localStorage.getItem(CLIENT_ID);
const library = () => JSON.parse(localStorage.getItem(LIBRARY));

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const plural = (n) => `${n} ${n === 1 ? 'album' : 'albums'}`;
let page = 0; // Which set of albums is showing. Starts again with each letter.
let playing = false;

/** Cover, title and artist, linked to the album in the Spotify app. */
function albumLink({ uri, image, name, artists }) {
  const cover = image
    ? el('img', { className: 'cover', src: image, alt: '', loading: 'lazy', width: 300, height: 300 })
    : el('span', { className: 'cover no-cover' });
  return el('a', { href: uri }, cover,
    el('b', { textContent: name, dir: 'auto' }), el('small', { textContent: artists, dir: 'auto' }));
}

function albumCard(album) {
  const button = el('button', { className: 'primary', textContent: 'Play on Spotify' });
  button.setAttribute('aria-label', `Play ${album.name} on Spotify`);
  const status = el('div');
  status.setAttribute('role', 'status');
  button.addEventListener('click', () => play(album, status));
  return el('li', {}, albumLink(album), button, status);
}

function renderToday(groups) {
  const letter = currentGroup(groups, localStorage.getItem(LETTER));
  $('today').hidden = !letter;
  $('empty').hidden = Boolean(letter);
  $('all').hidden = !letter;
  if (!letter) return;
  localStorage.setItem(LETTER, letter);

  const set = albumSet(groups.get(letter), page);
  page = set.page;
  $('letter').textContent = letter;
  $('letter').className = letter.length > 1 ? 'word' : '';
  $('count').textContent = plural(set.total);
  for (const [id, label, step] of [['previous', 'Previous letter', -1], ['next', 'Next letter', 1]]) {
    const text = `${label}: ${stepGroup(groups, letter, step)}`;
    $(id).setAttribute('aria-label', text);
    $(id).title = text;
  }
  renderStrip(groups, letter);

  $('albums-title').textContent = set.pages > 1 ? `Albums ${set.first}–${set.last} of ${set.total}` : 'Albums';
  $('albums').replaceChildren(...set.items.map(albumCard));
  $('pages').hidden = set.pages === 1;
  $('set-previous').disabled = page === 0;
  $('set-next').disabled = page === set.pages - 1;
}

/** The buttons are made once and then updated, so keyboard focus stays where it is. */
function renderStrip(groups, letter) {
  const strip = $('strip');
  if (!strip.children.length) {
    strip.append(...GROUPS.map((name) => {
      const button = el('button', { textContent: name });
      button.addEventListener('click', () => goTo(name));
      return el('li', {}, button);
    }));
  }
  GROUPS.forEach((name, n) => {
    const button = strip.children[n].firstChild;
    const { length } = groups.get(name);
    button.disabled = !length;
    button.setAttribute('aria-label', length ? `${name}, ${plural(length)}` : `${name}, no albums`);
    if (name !== letter) {
      button.removeAttribute('aria-current');
      return;
    }
    button.setAttribute('aria-current', 'true');
    // Centre it in the strip without moving the page.
    strip.scrollLeft += button.getBoundingClientRect().left - strip.getBoundingClientRect().left
      - (strip.clientWidth - button.offsetWidth) / 2;
  });
}

function goTo(letter) {
  localStorage.setItem(LETTER, letter);
  page = 0;
  renderToday(groupAlbums(library().albums));
}

function changeLetter(step) {
  const groups = groupAlbums(library().albums);
  goTo(stepGroup(groups, currentGroup(groups, localStorage.getItem(LETTER)), step));
}

function changeSet(step) {
  page += step;
  renderToday(groupAlbums(library().albums));
  $('albums-title').focus({ preventScroll: true });
  $('albums-title').scrollIntoView();
}

/** Messages go below the album they are about, so they never cover a cover. */
function askToReconnect(status, text) {
  const button = el('button', { textContent: 'Reconnect' });
  button.addEventListener('click', () => signIn(clientId()).catch(showError));
  status.replaceChildren(text, button);
}

const openLink = (album) => el('a', { className: 'button', href: album.uri, textContent: 'Open album in Spotify' });

function askWhere(album, devices, status) {
  status.replaceChildren('Where should it play?', ...devices.map((device) => {
    const button = el('button', { textContent: device.name, dir: 'auto' });
    button.addEventListener('click', () => {
      if (playing) return;
      status.previousElementSibling.focus(); // This button is about to go, so go back to Play.
      start(album, status, (getToken) => startAlbumOn(device, album.uri, getToken));
    });
    return button;
  }));
}

async function play(album, status) {
  if (playing) return;
  for (const other of document.querySelectorAll('#albums [role=status]')) other.replaceChildren();
  if (!canPlay()) {
    askToReconnect(status, RECONNECT_TO_PLAY);
    status.scrollIntoView({ block: 'nearest' });
    return;
  }
  await start(album, status, (getToken) => startAlbum(album.uri, getToken, canSeeDevices()));
}

/** Runs `attempt` and shows how it went. */
async function start(album, status, attempt) {
  playing = true;
  status.textContent = 'Starting…';
  try {
    const result = await attempt((rejected) => getAccessToken(clientId(), rejected));
    if (result.playing) {
      status.textContent = `Playing on ${result.playing}`;
    } else if (result.choose) {
      askWhere(album, result.choose, status);
    } else if (result.reconnect) {
      askToReconnect(status, 'Spotify is idle. Reconnect so this page can find your devices, or press play in Spotify.');
      status.append(openLink(album));
    } else {
      status.replaceChildren('Spotify is asleep on your devices. Open the album and press play there.', openLink(album));
    }
  } catch (err) {
    status.replaceChildren();
    if (err instanceof PermissionRequired) askToReconnect(status, RECONNECT_TO_PLAY);
    else if (err instanceof SignInRequired) showError(err);
    else status.textContent = err.message;
  } finally {
    playing = false;
    status.scrollIntoView({ block: 'nearest' }); // It may be just off the screen.
  }
}

function render() {
  const signedIn = isSignedIn();
  const saved = library();
  $('setup').hidden = Boolean(clientId());
  $('connect').hidden = !clientId() || signedIn;
  $('manage').hidden = !signedIn;
  $('loading').hidden = !signedIn || Boolean(saved);
  $('refresh').hidden = !saved;
  if (!signedIn || !saved) {
    for (const id of ['today', 'empty', 'all']) $(id).hidden = true;
    $('summary').textContent = '';
    return;
  }

  const groups = groupAlbums(saved.albums);
  renderToday(groups);
  $('summary').textContent = `${plural(saved.albums.length)}, updated ${new Date(saved.loadedAt).toLocaleString()}`;
  $('index').replaceChildren(...[...groups].filter(([, albums]) => albums.length).map(([name, albums]) => {
    const button = el('button', {}, name, el('span', { textContent: plural(albums.length) }));
    button.addEventListener('click', () => {
      goTo(name);
      $('heading').focus({ preventScroll: true });
      scrollTo(0, 0);
    });
    return el('li', {}, button);
  }));
}

function showError(err) {
  $('error').textContent = err.message;
  if (err instanceof SignInRequired) render();
  $('error').scrollIntoView({ block: 'nearest' });
}

/** `busy` is whether albums are loading. The large panel is only for the first load. */
function showLoading(busy) {
  $('refresh').disabled = busy;
  $('retry').hidden = busy;
  $('loading-bar').hidden = !busy;
  $('loading-bar').removeAttribute('value');
  $('loading-title').textContent = busy ? 'Loading your albums' : 'Your albums haven\'t loaded yet';
  for (const id of ['progress', 'loading-text']) $(id).textContent = '';
}

function showProgress(done, total) {
  $(library() ? 'progress' : 'loading-text').textContent = `Loaded ${done} of ${plural(total)}`;
  $('loading-bar').max = total || 1;
  $('loading-bar').value = done;
}

async function refreshLibrary() {
  $('error').textContent = '';
  showLoading(true);
  try {
    const albums = await loadAlbums(
      (rejected) => getAccessToken(clientId(), rejected),
      showProgress,
    );
    if (!isSignedIn()) return; // Disconnected while loading.
    localStorage.setItem(LIBRARY, JSON.stringify({ albums, loadedAt: Date.now() }));
    render();
  } catch (err) {
    showError(err);
  } finally {
    showLoading(false);
  }
}

$('redirect').textContent = redirectUri();
$('setup-form').addEventListener('submit', (event) => {
  event.preventDefault();
  localStorage.setItem(CLIENT_ID, $('client-id').value.trim());
  $('error').textContent = '';
  render();
});
$('sign-in').addEventListener('click', () => signIn(clientId()).catch(showError));
$('retry').addEventListener('click', refreshLibrary);
$('previous').addEventListener('click', () => changeLetter(-1));
$('next').addEventListener('click', () => changeLetter(1));
$('set-previous').addEventListener('click', () => changeSet(-1));
$('set-next').addEventListener('click', () => changeSet(1));
$('refresh').addEventListener('click', refreshLibrary);
$('change-id').addEventListener('click', () => { localStorage.removeItem(CLIENT_ID); render(); });
$('sign-out').addEventListener('click', () => {
  signOut();
  localStorage.removeItem(LIBRARY);
  page = 0;
  render();
});

try {
  await finishSignIn(clientId());
} catch (err) {
  showError(err);
}
render();
if (isSignedIn() && !library()) await refreshLibrary();
