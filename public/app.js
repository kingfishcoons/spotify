import { canPlay, canSeeDevices, finishSignIn, getAccessToken, isSignedIn, redirectUri, signIn, signOut, SignInRequired } from './auth.js';
import { currentGroup, groupAlbums, GROUPS, stepGroup } from './letters.js';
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
  const button = el('button', { className: 'primary', textContent: 'Play' });
  button.setAttribute('aria-label', `Play ${album.name} on Spotify`);
  const card = el('li', {}, albumLink(album), button);
  button.addEventListener('click', () => play(album, card));
  return card;
}

function renderToday(groups) {
  const letter = currentGroup(groups, localStorage.getItem(LETTER));
  $('today').hidden = !letter;
  $('empty').hidden = Boolean(letter);
  $('all').hidden = !letter;
  if (!letter) return;
  localStorage.setItem(LETTER, letter);

  const albums = groups.get(letter);
  $('letter').textContent = letter;
  $('letter').className = letter.length > 1 ? 'word' : '';
  $('count').textContent = plural(albums.length);
  for (const [id, label, step] of [['previous', 'Previous letter', -1], ['next', 'Next letter', 1]]) {
    const text = `${label}: ${stepGroup(groups, letter, step)}`;
    $(id).setAttribute('aria-label', text);
    $(id).title = text;
  }
  renderStrip(groups, letter);

  $('albums').replaceChildren(...albums.map(albumCard));
  $('announce').textContent = '';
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
  renderToday(groupAlbums(library().albums));
}

function changeLetter(step) {
  const groups = groupAlbums(library().albums);
  goTo(stepGroup(groups, currentGroup(groups, localStorage.getItem(LETTER)), step));
}

const message = el('li', { id: 'message' });

/**
 * Shows a message about one album. It comes straight after the album, and the grid places it across
 * the full width below that row, so it never covers a cover. `controls` are buttons and links.
 */
function tell(album, card, text, ...controls) {
  message.replaceChildren(
    el('p', {}, el('b', { textContent: album.name, dir: 'auto' }), el('span', { textContent: text })),
    el('div', { className: 'actions' }, ...controls),
  );
  card.after(message);
  message.scrollIntoView({ block: 'nearest' }); // It may be just off the screen.
  $('announce').textContent = text; // Read out from here, because `message` moves around.
}

function reconnectButton() {
  const button = el('button', { textContent: 'Reconnect' });
  button.addEventListener('click', () => signIn(clientId()).catch(showError));
  return button;
}

const openLink = (album) => el('a', { className: 'button', href: album.uri, textContent: 'Open album in Spotify' });

function deviceButton(device, album, card) {
  const button = el('button', { textContent: device.name, dir: 'auto' });
  button.addEventListener('click', () => {
    if (playing) return;
    card.querySelector('button').focus({ preventScroll: true }); // This button is about to go.
    start(album, card, (getToken) => startAlbumOn(device, album.uri, getToken));
  });
  return button;
}

async function play(album, card) {
  if (playing) return;
  if (!canPlay()) {
    tell(album, card, RECONNECT_TO_PLAY, reconnectButton());
    return;
  }
  await start(album, card, (getToken) => startAlbum(album.uri, getToken, canSeeDevices()));
}

/** Runs `attempt` and shows how it went. */
async function start(album, card, attempt) {
  playing = true;
  tell(album, card, 'Starting…');
  try {
    const result = await attempt((rejected) => getAccessToken(clientId(), rejected));
    if (!card.isConnected) return; // The letter changed in the meantime.
    if (result.playing) {
      tell(album, card, `Playing on ${result.playing}`);
    } else if (result.choose) {
      tell(album, card, 'Where should it play?', ...result.choose.map((device) => deviceButton(device, album, card)));
    } else if (result.reconnect) {
      tell(album, card, 'Spotify is idle. Reconnect so this page can find your devices, or press play in Spotify.', reconnectButton(), openLink(album));
    } else {
      tell(album, card, 'Spotify is asleep on your devices. Open the album and press play there.', openLink(album));
    }
  } catch (err) {
    if (err instanceof SignInRequired) showError(err);
    else if (!card.isConnected) return;
    else if (err instanceof PermissionRequired) tell(album, card, RECONNECT_TO_PLAY, reconnectButton());
    else tell(album, card, err.message);
  } finally {
    playing = false;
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
$('refresh').addEventListener('click', refreshLibrary);
$('change-id').addEventListener('click', () => { localStorage.removeItem(CLIENT_ID); render(); });
$('sign-out').addEventListener('click', () => {
  signOut();
  localStorage.removeItem(LIBRARY);
  render();
});

try {
  await finishSignIn(clientId());
} catch (err) {
  showError(err);
}
render();
if (isSignedIn() && !library()) await refreshLibrary();
