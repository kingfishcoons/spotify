import { canPlay, finishSignIn, getAccessToken, isSignedIn, redirectUri, signIn, signOut, SignInRequired } from './auth.js';
import { currentGroup, groupAlbums, stepGroup } from './letters.js';
import { loadAlbums, PlayPermissionRequired, playAlbum } from './spotify.js';

const CLIENT_ID = 'az.clientId';
const LIBRARY = 'az.library';
const LETTER = 'az.letter';
const $ = (id) => document.getElementById(id);
const clientId = () => localStorage.getItem(CLIENT_ID);
const library = () => JSON.parse(localStorage.getItem(LIBRARY));

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/** Cover, title and artist, linked to the album in the Spotify app. */
function albumLink(album, size) {
  const cover = el('span', { className: 'cover' });
  if (album.image) cover.append(el('img', { src: album.image, alt: '', loading: 'lazy', width: size, height: size }));
  return el('a', { href: album.uri, title: 'Open in Spotify' }, cover,
    el('span', {}, el('b', { textContent: album.name }), el('small', { textContent: album.artists })));
}

function albumCard(album) {
  const button = el('button', { textContent: 'Play', ariaLabel: `Play ${album.name}` });
  button.addEventListener('click', () => play(album, button));
  return el('li', {}, albumLink(album, 300), button);
}

function renderToday(groups) {
  const letter = currentGroup(groups, localStorage.getItem(LETTER));
  $('today').hidden = !letter;
  $('empty').hidden = Boolean(letter);
  if (!letter) return;
  localStorage.setItem(LETTER, letter);
  $('letter').textContent = letter;
  $('albums').replaceChildren(...groups.get(letter).map(albumCard));
}

function changeLetter(step) {
  const groups = groupAlbums(library().albums);
  const letter = stepGroup(groups, currentGroup(groups, localStorage.getItem(LETTER)), step);
  localStorage.setItem(LETTER, letter);
  notify('');
  renderToday(groups);
}

/** Shows a message at the foot of the screen, or clears it. */
function notify(text, { reconnect = false } = {}) {
  $('notice-text').textContent = text;
  $('reconnect').hidden = !reconnect;
  $('notice').hidden = !text;
}

function askToReconnect() {
  notify('To play albums from here, Spotify needs you to connect again. Your albums and letter are kept.', { reconnect: true });
}

async function play(album, button) {
  if (!canPlay()) {
    askToReconnect();
    return;
  }
  notify('');
  button.disabled = true;
  try {
    await playAlbum(album.uri, (rejected) => getAccessToken(clientId(), rejected));
    notify(`Playing ${album.name}`);
  } catch (err) {
    if (err instanceof PlayPermissionRequired) askToReconnect();
    else if (err instanceof SignInRequired) showError(err);
    else notify(err.message);
  } finally {
    button.disabled = false;
  }
}

function render() {
  const signedIn = isSignedIn();
  $('setup').hidden = Boolean(clientId());
  $('connect').hidden = !clientId() || signedIn;
  $('library').hidden = !signedIn;
  $('all').hidden = !library();
  const saved = library();
  if (!signedIn || !saved) return;

  const groups = groupAlbums(saved.albums);
  renderToday(groups);
  $('summary').textContent = `${saved.albums.length} albums, updated ${new Date(saved.loadedAt).toLocaleString()}`;
  const filled = [...groups].filter(([, albums]) => albums.length);
  $('groups').replaceChildren(...filled.map(([name, albums]) =>
    el('details', {},
      el('summary', {}, el('strong', { textContent: name }), ` ${albums.length}`),
      el('ul', {}, ...albums.map((album) =>
        el('li', {}, albumLink(album, 48)))))));
}

function showError(err) {
  $('error').textContent = err.message;
  if (err instanceof SignInRequired) render();
  $('error').scrollIntoView({ block: 'nearest' });
}

async function refreshLibrary() {
  $('error').textContent = '';
  $('refresh').disabled = true;
  try {
    const albums = await loadAlbums(
      (rejected) => getAccessToken(clientId(), rejected),
      (done, total) => { $('progress').textContent = `Loading ${done} of ${total} albums…`; },
    );
    if (!isSignedIn()) return; // Disconnected while loading.
    localStorage.setItem(LIBRARY, JSON.stringify({ albums, loadedAt: Date.now() }));
    render();
  } catch (err) {
    showError(err);
  } finally {
    $('progress').textContent = '';
    $('refresh').disabled = false;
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
$('reconnect').addEventListener('click', () => signIn(clientId()).catch(showError));
$('dismiss').addEventListener('click', () => notify(''));
$('previous').addEventListener('click', () => changeLetter(-1));
$('next').addEventListener('click', () => changeLetter(1));
$('refresh').addEventListener('click', refreshLibrary);
$('change-id').addEventListener('click', () => { localStorage.removeItem(CLIENT_ID); render(); });
$('sign-out').addEventListener('click', () => {
  signOut();
  localStorage.removeItem(LIBRARY);
  notify('');
  render();
});

try {
  await finishSignIn(clientId());
} catch (err) {
  showError(err);
}
render();
if (isSignedIn() && !library()) await refreshLibrary();
