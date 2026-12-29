import { canPlay, canSeeDevices, finishSignIn, getAccessToken, isSignedIn, redirectUri, signIn, signOut, SignInRequired } from './auth.js';
import { currentGroup, groupAlbums, GROUPS, stepGroup } from './letters.js';
import { isHeard, lastHeard, loadState, saveChange, unheardFirst } from './listening.js';
import { loadAlbums, PermissionRequired, startAlbum, startAlbumOn } from './spotify.js';

const CLIENT_ID = 'az.clientId';
const LIBRARY = 'az.library';
const OLD_LETTER = 'az.letter'; // Where the letter was kept before the server shared it.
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
const heard = (album) => isHeard(listening, album.id);
let playing = false;
let saving = false;
let listening = null; // The shared history, once it has loaded.
let letter = null; // The letter on screen, which may be a moment ahead of the server's.
let shown = ''; // What the album list was last drawn from.

let queue = Promise.resolve();
let waiting = 0;
/** Sends requests about the history one at a time, so the replies arrive in order. */
async function sync(request) {
  waiting += 1;
  const reply = queue.then(request);
  queue = reply.catch(() => {});
  try {
    listening = await reply;
  } finally {
    waiting -= 1;
  }
  if (!waiting && listening.letter) letter = listening.letter;
}

async function loadListening() {
  await sync(loadState);
  const old = localStorage.getItem(OLD_LETTER);
  if (listening.letter || !GROUPS.includes(old)) return;
  await sync(() => saveChange('letter', { letter: old, ifUnset: true }));
}

/** Cover, title and artist, linked to the album in the Spotify app. */
function albumLink({ id, uri, image, name, artists }) {
  const cover = image
    ? el('img', { className: 'cover', src: image, alt: '', loading: 'lazy', width: 300, height: 300 })
    : el('span', { className: 'cover no-cover' });
  const link = el('a', { href: uri }, cover,
    el('b', { textContent: name, dir: 'auto' }), el('small', { textContent: artists, dir: 'auto' }));
  const at = lastHeard(listening, id);
  if (at) {
    const date = new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
      .replaceAll(' ', '\u00a0'); // Keeps the date on one line.
    link.append(el('small', { textContent: `${isHeard(listening, id) ? 'Listened' : 'Last listened'} ${date}` }));
  }
  return link;
}

function albumCard(album) {
  const done = heard(album);
  const playButton = el('button', { className: 'primary', textContent: 'Play' });
  playButton.setAttribute('aria-label', `Play ${album.name} on Spotify`);
  const tick = el('button', { className: 'tick', title: done ? 'Mark as not listened' : 'Mark as listened' });
  tick.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13l5 5L19 7"/></svg>';
  tick.setAttribute('aria-label', `Listened to ${album.name}`);
  tick.setAttribute('aria-pressed', done);
  const card = el('li', { className: done ? 'heard' : '' }, albumLink(album), el('div', {}, playButton, tick));
  card.dataset.id = album.id;
  playButton.addEventListener('click', () => play(album, card));
  tick.addEventListener('click', () => (done ? unmark(album, card) : mark(album, card)));
  return card;
}

const snapshot = () => JSON.stringify([letter, listening.pass, listening.listened]);

function renderToday(groups) {
  letter = currentGroup(groups, letter);
  $('today').hidden = !letter;
  $('empty').hidden = Boolean(letter);
  $('all').hidden = !letter;
  shown = snapshot();
  if (!letter) return;

  const albums = groups.get(letter);
  const done = albums.filter(heard).length;
  $('letter').textContent = letter;
  $('letter').className = letter.length > 1 ? 'word' : '';
  $('count').textContent = plural(albums.length) + (done ? `, ${done} listened` : '');
  for (const [id, label, step] of [['previous', 'Previous letter', -1], ['next', 'Next letter', 1]]) {
    const text = `${label}: ${stepGroup(groups, letter, step)}`;
    $(id).setAttribute('aria-label', text);
    $(id).title = text;
  }
  renderStrip(groups);

  $('albums').replaceChildren(...unheardFirst(albums, listening).map(albumCard));
  $('announce').textContent = '';
  renderDone([...groups.values()].flat().every(heard));
}

/** The buttons are made once and then updated, so keyboard focus stays where it is. */
function renderStrip(groups) {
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

/** Shows another letter straight away, and saves it for the other devices. */
async function goTo(name) {
  letter = name;
  note('');
  renderToday(groupAlbums(library().albums));
  try {
    await sync(() => saveChange('letter', { letter: name }));
    $('error').textContent = '';
    if (snapshot() !== shown) render(); // Another device has changed something too.
  } catch (err) {
    showError(new Error(`Your place wasn't saved. ${err.message}`));
  }
}

const changeLetter = (step) => goTo(stepGroup(groupAlbums(library().albums), letter, step));

/** Shows a message above the albums, or clears it. */
function note(text, ...controls) {
  $('notice').hidden = !text;
  $('notice').replaceChildren(el('p', { textContent: text }), el('div', { className: 'actions' }, ...controls));
  $('announce').textContent = text;
}

/** Saves one change and redraws. If it can't be saved, nothing on the page changes. */
async function save(name, fields) {
  if (saving) return false;
  saving = true;
  try {
    await sync(() => saveChange(name, fields));
    $('error').textContent = '';
    render();
    return true;
  } finally {
    saving = false;
  }
}

function goToTop() {
  $('heading').focus({ preventScroll: true });
  scrollTo(0, 0);
}

async function mark(album, card) {
  const from = letter;
  const next = stepGroup(groupAlbums(library().albums), from, 1, (other) => other.id !== album.id && !heard(other));
  try {
    if (!await save('mark', { album: album.id, letter: next ?? from })) return;
  } catch (err) {
    tell(album, card, `Not saved. ${err.message}`);
    return;
  }
  const undo = el('button', { textContent: 'Undo' });
  undo.addEventListener('click', async () => {
    try {
      if (!await save('unmark', { album: album.id, letter: from })) return;
      note('');
      tellAbout(album, 'Not marked as listened any more.');
    } catch (err) {
      showError(new Error(`That wasn't undone. ${err.message}`));
    }
  });
  goToTop();
  const place = next && `${next === from ? 'Still' : 'Now'} on ${next}.`;
  note(`Marked ${album.name} as listened. ${place ?? 'That was the last one.'}`, undo);
}

async function unmark(album, card) {
  try {
    if (!await save('unmark', { album: album.id })) return;
    note('');
    tellAbout(album, 'Not marked as listened any more.');
  } catch (err) {
    tell(album, card, `Not saved. ${err.message}`);
  }
}

/** Finds an album's new place in the list, and shows a message there. */
function tellAbout(album, text) {
  const card = [...$('albums').children].find((item) => item.dataset.id === album.id);
  if (!card) return;
  card.querySelector('.tick').focus({ preventScroll: true });
  card.scrollIntoView({ block: 'nearest' });
  tell(album, card, text);
}

/** Offers to start again once every album has been listened to. It takes a second press. */
function renderDone(all) {
  $('done').hidden = !all;
  if (!all) return;
  const again = el('button', { className: 'primary', textContent: 'Start again from A' });
  $('done').replaceChildren(
    el('p', {}, el('b', { textContent: 'You\'ve listened to every album.' })),
    el('div', { className: 'actions' }, again),
  );
  again.addEventListener('click', () => {
    const cancel = el('button', { textContent: 'Cancel' });
    const confirm = el('button', { className: 'primary', textContent: 'Yes, start again' });
    cancel.addEventListener('click', () => {
      renderDone(true);
      $('done').querySelector('button').focus();
    });
    confirm.addEventListener('click', startAgain);
    // Cancel comes first, so a double press doesn't confirm.
    $('done').replaceChildren(
      el('p', { textContent: 'Start again? No album will be marked any more. The dates you listened are kept.' }),
      el('div', { className: 'actions' }, cancel, confirm),
    );
    cancel.focus();
  });
}

async function startAgain() {
  try {
    if (!await save('restart', { pass: listening.pass })) return;
    goToTop();
    note(`Started again, on ${letter}.`);
  } catch (err) {
    showError(new Error(`Not started again. ${err.message}`));
  }
}

const message = el('li', { id: 'message', className: 'box' });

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
  const ready = Boolean(saved && listening);
  $('loading').hidden = !signedIn || ready;
  $('refresh').hidden = !saved;
  if (!signedIn || !ready) {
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
      goToTop();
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

/** Loads whatever is missing. `refresh` loads the library again even if there is one. */
async function load({ refresh = false } = {}) {
  showLoading(true);
  try {
    if (!listening) await loadListening();
    if (refresh || !library()) {
      const albums = await loadAlbums((rejected) => getAccessToken(clientId(), rejected), showProgress);
      if (!isSignedIn()) return; // Disconnected while loading.
      localStorage.setItem(LIBRARY, JSON.stringify({ albums, loadedAt: Date.now() }));
    }
    render();
  } catch (err) {
    showError(err);
  } finally {
    showLoading(false);
  }
}

function reload(options) {
  $('error').textContent = '';
  load(options);
}

/** Picks up changes made on another device, when this page is looked at again. */
async function catchUp() {
  if (document.visibilityState !== 'visible' || !listening || !library() || !isSignedIn()) return;
  try {
    await sync(loadState);
  } catch {
    return; // Saving will say so if the server still can't be reached.
  }
  $('error').textContent = '';
  if (saving || !library() || snapshot() === shown) return;
  if ($('letter').textContent !== letter) note(''); // It names the letter this page was on.
  render();
}

$('redirect').textContent = redirectUri();
$('setup-form').addEventListener('submit', (event) => {
  event.preventDefault();
  localStorage.setItem(CLIENT_ID, $('client-id').value.trim());
  $('error').textContent = '';
  render();
});
$('sign-in').addEventListener('click', () => signIn(clientId()).catch(showError));
$('retry').addEventListener('click', () => reload());
$('previous').addEventListener('click', () => changeLetter(-1));
$('next').addEventListener('click', () => changeLetter(1));
$('refresh').addEventListener('click', () => reload({ refresh: true }));
$('change-id').addEventListener('click', () => { localStorage.removeItem(CLIENT_ID); render(); });
$('sign-out').addEventListener('click', () => {
  signOut();
  localStorage.removeItem(LIBRARY);
  render();
});
document.addEventListener('visibilitychange', catchUp);

try {
  await finishSignIn(clientId());
} catch (err) {
  showError(err);
}
render();
if (isSignedIn()) await load();
