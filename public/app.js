import { canPlay, canSeeDevices, finishSignIn, getAccessToken, isSignedIn, redirectUri, signIn, signOut, SignInRequired } from './auth.js';
import { currentGroup, groupAlbums, GROUPS, stepGroup } from './letters.js';
import { isLaterDay, isPlayed, lastPlay, loadState, playedAt, saveChange, unplayedFirst } from './listening.js';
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
const played = (album) => isPlayed(listening, album.id);
const unplayed = (album) => !played(album);
const showDate = (at) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  .replaceAll(' ', '\u00a0'); // Keeps the date on one line.
let playing = false;
let saving = null; // The save in progress, if any.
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
}

/** Shows the server's letter, unless this page is still saving one of its own. */
function followServer() {
  if (!waiting && listening.letter) letter = listening.letter;
}

/**
 * Settles which letter is current, and saves it if that has changed. After a play, the letter moves on
 * when the page is next looked at on a later day. Gives a message if it moved.
 */
async function settleLetter() {
  const groups = groupAlbums(library().albums);
  const from = listening.letter;
  letter = currentGroup(groups, letter);
  if (!letter) return '';
  const at = lastPlay(listening);
  const isNewDay = from === letter && at && isLaterDay(at);
  const to = isNewDay ? stepGroup(groups, letter, 1, unplayed) : letter;
  if (!to || (to === from && !isNewDay)) return '';
  try {
    await sync(() => saveChange('move', { from, to, played: at }));
  } catch {
    return ''; // It will be tried again next time.
  }
  followServer();
  return isNewDay && letter === to ? `You played something under ${from} on ${showDate(at)}. ${to === from ? 'Still' : 'Now'} on ${to}.` : '';
}

/** Cover, title and artist, linked to the album in the Spotify app. */
function albumLink({ uri, image, name, artists }) {
  const cover = image
    ? el('img', { className: 'cover', src: image, alt: '', loading: 'lazy', width: 300, height: 300 })
    : el('span', { className: 'cover no-cover' });
  return el('a', { href: uri }, cover,
    el('b', { textContent: name, dir: 'auto' }), el('small', { textContent: artists, dir: 'auto' }));
}

function albumCard(album) {
  const card = el('li', { className: played(album) ? 'played' : '' }, albumLink(album));
  card.dataset.id = album.id;
  const button = el('button', { className: 'primary', textContent: 'Play' });
  button.setAttribute('aria-label', `Play ${album.name} on Spotify`);
  button.addEventListener('click', () => play(album));
  const controls = el('div', {}, button);
  const at = playedAt(listening, album.id);
  if (at) {
    const line = el('div', { className: 'date' }, el('small', { textContent: `${played(album) ? 'Played' : 'Last played'} ${showDate(at)}` }));
    if (played(album)) {
      const clear = el('button', { textContent: 'Clear' });
      clear.setAttribute('aria-label', `Clear the played mark from ${album.name}`);
      clear.addEventListener('click', () => clearPlayed(album));
      line.append(clear);
    }
    controls.append(line);
  }
  card.append(controls);
  return card;
}

const cardOf = (album) => [...$('albums').children].find((item) => item.dataset.id === album.id);

/** Updates an album where it is, so that it doesn't move while it is being used. The next full redraw sorts it. */
function redraw(album) {
  const old = cardOf(album);
  if (!old) return;
  const hadFocus = old.contains(document.activeElement) || message.contains(document.activeElement);
  const card = albumCard(album);
  old.replaceWith(card);
  if (hadFocus) card.querySelector('.primary').focus({ preventScroll: true });
  renderProgress(groupAlbums(library().albums));
}

const snapshot = () => JSON.stringify([letter, listening.pass, listening.listened]);

function renderToday(groups) {
  letter = currentGroup(groups, letter);
  $('today').hidden = !letter;
  $('empty').hidden = Boolean(letter);
  $('all').hidden = !letter;
  if (!letter) return;

  $('letter').textContent = letter;
  $('letter').className = letter.length > 1 ? 'word' : '';
  for (const [id, label, step] of [['previous', 'Previous letter', -1], ['next', 'Next letter', 1]]) {
    const text = `${label}: ${stepGroup(groups, letter, step)}`;
    $(id).setAttribute('aria-label', text);
    $(id).title = text;
  }
  renderStrip(groups);

  $('albums').replaceChildren(...unplayedFirst(groups.get(letter), listening).map(albumCard));
  $('announce').textContent = '';
  renderProgress(groups);
}

/** The parts that change as albums are played. */
function renderProgress(groups) {
  shown = snapshot();
  const albums = groups.get(letter);
  const done = albums.filter(played).length;
  $('count').textContent = plural(albums.length) + (done ? `, ${done} played` : '');
  renderDone([...groups.values()].flat().every(played));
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

/**
 * Saves one change. If it can't be saved, this throws and nothing on the page changes.
 * A second press during a save is ignored, but a play waits its turn, because the music has started.
 */
async function save(name, fields) {
  if (saving && name !== 'play') return false;
  while (saving) await saving.catch(() => {});
  saving = sync(() => saveChange(name, fields));
  try {
    await saving;
    $('error').textContent = '';
    return true;
  } finally {
    saving = null;
  }
}

function goToTop() {
  $('heading').focus({ preventScroll: true });
  scrollTo(0, 0);
}

/** Marks an album as played after `news`, such as where it is playing. `from` is the letter it was played under. */
async function markPlayed(album, from, news) {
  try {
    if (!await save('play', { album: album.id, letter: from })) return;
  } catch (err) {
    const again = el('button', { textContent: 'Try marking it again' });
    again.addEventListener('click', () => markPlayed(album, from, news), { once: true });
    tell(album, `${news} But it isn't marked as played. ${err.message}`, again);
    return;
  }
  const at = playedAt(listening, album.id);
  const undo = el('button', { textContent: 'Undo' });
  undo.addEventListener('click', () => undoPlay(album, at, undo));
  const controls = [undo];
  const next = stepGroup(groupAlbums(library().albums), letter, 1, unplayed);
  if (next && next !== letter) {
    const go = el('button', { textContent: `Go to ${next}` });
    go.addEventListener('click', () => {
      goTo(next);
      goToTop();
    });
    controls.push(go);
  }
  redraw(album);
  tell(album, `${news} Marked as played.`, ...controls);
}

async function undoPlay(album, at, button) {
  try {
    if (!await save('undo', { album: album.id, at })) return;
  } catch (err) {
    tell(album, `Not undone. ${err.message}`, button);
    return;
  }
  redraw(album);
  const text = played(album) ? `Back to played on ${showDate(playedAt(listening, album.id))}.` : 'Not marked as played any more.';
  tell(album, `${text} This doesn't stop the music.`);
}

async function clearPlayed(album) {
  try {
    if (!await save('clear', { album: album.id })) return;
  } catch (err) {
    tell(album, `Not cleared. ${err.message}`);
    return;
  }
  redraw(album);
  tell(album, 'Not marked as played any more.');
}

/** Offers to start again once every album has been played. It takes a second press. */
function renderDone(all) {
  $('done').hidden = !all;
  if (!all) return;
  const again = el('button', { className: 'primary', textContent: 'Start again from A' });
  $('done').replaceChildren(
    el('p', {}, el('b', { textContent: 'You\'ve played every album.' })),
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
      el('p', { textContent: 'Start again? No album will be marked any more. The dates you played them are kept.' }),
      el('div', { className: 'actions' }, cancel, confirm),
    );
    cancel.focus();
  });
}

async function startAgain() {
  try {
    if (!await save('restart', { pass: listening.pass })) return;
    followServer();
    render();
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
function tell(album, text, ...controls) {
  const card = cardOf(album);
  if (!card) { // Another letter is showing now.
    note(`${album.name}: ${text}`, ...controls);
    return;
  }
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

/** Opening the album from here counts as playing it, because Play was pressed first. */
function openLink(album, from) {
  const link = el('a', { className: 'button', href: album.uri, textContent: 'Open album in Spotify' });
  link.addEventListener('click', () => markPlayed(album, from, 'Press play in Spotify.'), { once: true });
  return link;
}

function deviceButton(device, album, from) {
  const button = el('button', { textContent: device.name, dir: 'auto' });
  button.addEventListener('click', () => {
    if (playing) return;
    cardOf(album)?.querySelector('.primary').focus({ preventScroll: true }); // This button is about to go.
    start(album, from, (getToken) => startAlbumOn(device, album.uri, getToken));
  });
  return button;
}

async function play(album) {
  if (playing) return;
  if (!canPlay()) {
    tell(album, RECONNECT_TO_PLAY, reconnectButton());
    return;
  }
  await start(album, letter, (getToken) => startAlbum(album.uri, getToken, canSeeDevices()));
}

/** Runs `attempt`, shows how it went, and marks the album as played if Spotify started it. */
async function start(album, from, attempt) {
  playing = true;
  tell(album, 'Starting…');
  try {
    const result = await attempt((rejected) => getAccessToken(clientId(), rejected));
    if (result.playing) {
      await markPlayed(album, from, `Playing on ${result.playing}.`);
    } else if (result.choose) {
      tell(album, 'Where should it play?', ...result.choose.map((device) => deviceButton(device, album, from)));
    } else if (result.reconnect) {
      tell(album, 'Spotify is idle. Reconnect so this page can find your devices, or press play in Spotify.', reconnectButton(), openLink(album, from));
    } else {
      tell(album, 'Spotify is asleep on your devices. Open the album and press play there.', openLink(album, from));
    }
  } catch (err) {
    if (err instanceof SignInRequired) showError(err);
    else if (err instanceof PermissionRequired) tell(album, RECONNECT_TO_PLAY, reconnectButton());
    else tell(album, err.message);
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
    if (!listening) await sync(loadState);
    followServer();
    letter ??= localStorage.getItem(OLD_LETTER);
    if (refresh || !library()) {
      const albums = await loadAlbums((rejected) => getAccessToken(clientId(), rejected), showProgress);
      if (!isSignedIn()) return; // Disconnected while loading.
      localStorage.setItem(LIBRARY, JSON.stringify({ albums, loadedAt: Date.now() }));
    }
    const news = await settleLetter();
    render();
    if (news) note(news);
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

/** Picks up a new day, and changes made on another device, when this page is looked at again. */
async function catchUp() {
  if (document.visibilityState !== 'visible' || !listening || !library() || !isSignedIn() || playing || saving) return;
  let news;
  try {
    await sync(loadState);
    followServer();
    news = await settleLetter();
  } catch {
    return; // Saving will say so if the server still can't be reached.
  }
  $('error').textContent = '';
  if (playing || saving || !library() || snapshot() === shown) return;
  if ($('letter').textContent !== letter) note(''); // It may name the letter this page was on.
  render();
  if (news) note(news);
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
