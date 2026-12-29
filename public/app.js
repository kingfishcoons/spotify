import { finishSignIn, getAccessToken, isSignedIn, redirectUri, signIn, signOut, SignInRequired } from './auth.js';
import { groupAlbums } from './letters.js';
import { loadAlbums } from './spotify.js';

const CLIENT_ID = 'az.clientId';
const LIBRARY = 'az.library';
const $ = (id) => document.getElementById(id);
const clientId = () => localStorage.getItem(CLIENT_ID);
const library = () => JSON.parse(localStorage.getItem(LIBRARY));

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function render() {
  const signedIn = isSignedIn();
  $('setup').hidden = Boolean(clientId());
  $('connect').hidden = !clientId() || signedIn;
  $('library').hidden = !signedIn;
  const saved = library();
  if (!signedIn || !saved) return;

  const groups = [...groupAlbums(saved.albums)].filter(([, albums]) => albums.length);
  $('summary').textContent = `${saved.albums.length} albums, updated ${new Date(saved.loadedAt).toLocaleString()}`;
  $('groups').replaceChildren(...groups.map(([name, albums]) =>
    el('details', {},
      el('summary', {}, el('strong', { textContent: name }), ` ${albums.length}`),
      el('ul', {}, ...albums.map((album) =>
        el('li', {},
          el('img', { src: album.image ?? '', alt: '', loading: 'lazy', width: 48, height: 48, hidden: !album.image }),
          el('span', {}, el('b', { textContent: album.name }), el('small', { textContent: album.artists }))))))));
}

function showError(err) {
  $('error').textContent = err.message;
  if (err instanceof SignInRequired) render();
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
