import { canPlay, canSeeDevices, finishSignIn, getAccessToken, isSignedIn, redirectUri, signIn, signOut, SignInRequired } from './auth.js';
import { currentGroup, groupAlbums, groupOf, GROUPS, stepGroup } from './letters.js';
import { isLaterDay, isOutdated, isPlayed, lastPlay, loadState, playedAt, saveChange } from './listening.js';
import { loadAlbums, loadDevices, NoDevice, PermissionRequired, playAlbum, suggestDevice } from './spotify.js';

const CLIENT_ID = 'az.clientId';
const LIBRARY = 'az.library';
const OLD_LETTER = 'az.letter'; // Where the letter was kept before the server shared it.
const $ = (id) => document.getElementById(id);
const clientId = () => localStorage.getItem(CLIENT_ID);
const getToken = (rejected) => getAccessToken(clientId(), rejected);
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
let shown = ''; // What the covers were last drawn from.
let view = null; // The album in the panel and what is known about where to play it, while it is open.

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

/** An album's cover, or its title and artist if there isn't one. */
function coverOf({ image, name, artists }) {
  const words = el('span', { className: 'cover no-cover' }, el('b', { textContent: name, dir: 'auto' }), el('small', { textContent: artists, dir: 'auto' }));
  if (!image) return words;
  const cover = el('img', { className: 'cover', src: image, alt: '', loading: 'lazy', width: 300, height: 300 });
  cover.addEventListener('error', () => cover.replaceWith(words));
  return cover;
}

function coverButton(album) {
  const at = playedAt(listening, album.id);
  const label = `${album.name} by ${album.artists}${played(album) ? `, played ${showDate(at)}` : ''}`;
  const button = el('button', { title: label }, coverOf(album));
  button.setAttribute('aria-label', label);
  button.dataset.id = album.id;
  button.addEventListener('click', () => {
    history.pushState({ album: album.id }, ''); // So that Back closes the panel.
    openPanel(album);
  });
  return el('li', {}, button);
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

  const albums = groups.get(letter);
  const done = albums.filter(played);
  $('albums').replaceChildren(...albums.filter(unplayed).map(coverButton));
  $('albums').hidden = done.length === albums.length;
  $('played-albums').replaceChildren(...done.map(coverButton));
  $('played').hidden = !done.length;
  $('announce').textContent = '';
  shown = snapshot();
  $('count').textContent = plural(albums.length) + (done.length ? `, ${done.length} played` : '');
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

/** Marks an album as played after `news`, such as where it is playing. */
async function markPlayed(album, news) {
  try {
    if (!await save('play', { album: album.id, letter: groupOf(album.name) })) return;
  } catch (err) {
    const again = el('button', { textContent: 'Try marking it again' });
    again.addEventListener('click', () => markPlayed(album, news), { once: true });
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
      $('panel').close();
      goTo(next);
      goToTop();
    });
    controls.push(go);
  }
  showChange();
  tell(album, `${news} Marked as played.`, ...controls);
}

async function undoPlay(album, at, button) {
  try {
    if (!await save('undo', { album: album.id, at })) return;
  } catch (err) {
    tell(album, `Not undone. ${err.message}`, button);
    return;
  }
  if (isShowing(album)) view.opened = false;
  showChange();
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
  if (isShowing(album)) view.opened = false;
  showChange();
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

const isShowing = (album) => view?.album.id === album.id;

/** Shows a change to the history: in the panel if it is open, as the covers are only sorted once it closes. */
function showChange() {
  if (view) renderPanel();
  else render();
}

/** Shows a message about one album in its panel, or above the covers if that has been closed. */
function tell(album, text, ...controls) {
  if (!isShowing(album)) {
    note(text && `${album.name}: ${text}`, ...controls);
    return;
  }
  keepFocus(() => {
    const [words, actions] = $('message').children;
    words.textContent = text;
    actions.replaceChildren(...controls);
  });
  if (text) $('message').scrollIntoView({ block: 'nearest' });
}

/** Makes a change to the panel. If that removes the button in use, focus goes to the main one. */
function keepFocus(change) {
  const canUse = (node) => $('panel').contains(node) && node.getClientRects().length > 0;
  const hadFocus = canUse(document.activeElement);
  change();
  if (hadFocus && !canUse(document.activeElement)) $($('play').hidden ? 'open-album' : 'play').focus({ preventScroll: true });
}

function openPanel(album) {
  // `where` is `looking`, `found`, `failed`, or what stops it: `noDeviceAccess`, `noPlayAccess` or `signedOut`.
  view = { album, where: 'looking', devices: [], chosenId: null, noDevice: false, opened: false };
  $('panel-cover').replaceChildren(coverOf(album));
  $('panel-title').textContent = album.name;
  $('panel-artists').textContent = album.artists;
  $('open-album').href = album.uri;
  tell(album, '');
  findDevices();
  renderDevices();
  $('panel').showModal();
  document.querySelector('.sheet-body').scrollTop = 0;
}

/** Everything that follows closing the panel, however it was closed. */
function panelClosed() {
  const { album } = view;
  view = null;
  if (history.state?.album) history.back(); // Back itself has already left that entry.
  if (!isSignedIn() || snapshot() !== shown) render();
  const cover = document.querySelector(`.covers [data-id="${album.id}"]`);
  (cover ?? $('heading')).focus({ preventScroll: true });
  if (cover?.matches(':focus-visible')) cover.scrollIntoView({ block: 'nearest' }); // By keyboard, follow it.
}

/** Opens or closes the panel to match the browser's history, after Back, Forward or a reload. */
function followHistory() {
  const album = library()?.albums.find(({ id }) => id === history.state?.album);
  if (!album) $('panel').close();
  else if (!view && listening && isSignedIn()) openPanel(album);
}

/** Whether opening the album in Spotify is the way to play it, and so counts as playing it. */
const openingMarks = () => !view.opened && (view.noDevice || (view.where === 'found' && !view.devices.length));

function renderPanel() {
  const { album, where, devices, noDevice } = view;
  const at = playedAt(listening, album.id);
  const asleep = !devices.length && (noDevice || where === 'found');
  keepFocus(() => {
    $('panel-date').hidden = !at;
    $('panel-date').firstChild.textContent = at ? `${played(album) ? 'Played' : 'Last played'} ${showDate(at)}` : '';
    $('panel-clear').hidden = !played(album);
    $('look-again').hidden = !['found', 'failed'].includes(where);
    $('reconnect').hidden = !['noDeviceAccess', 'noPlayAccess', 'signedOut'].includes(where);
    $('opening-marks').hidden = !openingMarks();
    $('play').hidden = ['noPlayAccess', 'signedOut'].includes(where) || (where === 'found' && !devices.length);
    $('play').classList.toggle('primary', !asleep);
    $('open-album').classList.toggle('primary', asleep);
  });
}

function renderDevices() {
  const { where, devices, chosenId, error } = view;
  $('devices').replaceChildren(...devices.map((device) => {
    const choice = el('input', { type: 'radio', name: 'device', value: device.id, checked: device.id === chosenId });
    choice.addEventListener('change', () => { view.chosenId = device.id; });
    return el('label', {}, choice, el('span', { textContent: device.name, dir: 'auto' }), device.active ? el('small', { className: 'muted', textContent: 'Active now' }) : '');
  }));
  $('devices-text').textContent = {
    looking: 'Looking for your devices…',
    found: devices.length ? '' : 'Spotify is asleep on your devices. Open the album there and press play.',
    failed: `Your devices couldn't be listed, so Play uses the active one. ${error}`,
    noDeviceAccess: 'Play uses whichever device is active. To choose one here, connect to Spotify again.',
    noPlayAccess: 'To play from here, Spotify needs you to connect again. Your albums and letter are kept.',
    signedOut: error,
  }[where];
  renderPanel();
}

/** Asks Spotify where the album could play. `view.search` lets Play wait for the answer. */
function findDevices() {
  const mine = view;
  mine.search ??= (async () => {
    try {
      if (!canPlay()) throw new PermissionRequired();
      if (!canSeeDevices()) {
        mine.where = 'noDeviceAccess';
        return;
      }
      mine.devices = await loadDevices(getToken);
      mine.chosenId = suggestDevice(mine.devices, mine.chosenId)?.id ?? null;
      mine.where = 'found';
    } catch (err) {
      mine.devices = [];
      if (err instanceof SignInRequired) mine.where = 'signedOut';
      else if (err instanceof PermissionRequired) mine.where = canPlay() ? 'noDeviceAccess' : 'noPlayAccess';
      else mine.where = 'failed';
      mine.error = err.message;
    }
  })().then(() => {
    mine.search = null;
    if (view === mine) renderDevices();
  });
  return mine.search;
}

async function lookAgain() {
  view.noDevice = false;
  if (!$('message').querySelector('button')) tell(view.album, '');
  $('devices-text').textContent = 'Looking for your devices…';
  await findDevices();
}

/** Plays the album on the chosen device, and marks it as played if Spotify starts it. */
async function play() {
  if (playing) return;
  playing = true;
  const mine = view;
  const { album } = mine;
  tell(album, 'Starting…');
  let device;
  try {
    await mine.search;
    device = mine.devices.find(({ id }) => id === mine.chosenId);
    if (mine.where === 'found' && !device) {
      // With no devices at all, the panel already says what to do.
      tell(album, mine.devices.length ? 'Choose where to play it first.' : '');
      if (view === mine) $('devices').querySelector('input')?.focus();
      return;
    }
    if (['noPlayAccess', 'signedOut'].includes(mine.where)) {
      tell(album, '');
      return;
    }
    await playAlbum(album.uri, getToken, { deviceId: device?.id });
    mine.noDevice = false;
    await markPlayed(album, `Playing on ${device?.name ?? 'Spotify'}.`);
  } catch (err) {
    await playFailed(err, mine, device);
  } finally {
    playing = false;
  }
}

async function playFailed(err, mine, device) {
  if (err instanceof NoDevice) {
    mine.noDevice = true;
    if (view === mine && device) await findDevices();
    tell(mine.album, device
      ? `${device.name} can't be reached, so nothing is playing.${mine.devices.length ? ' Check where to play, then try again.' : ''}`
      : 'Spotify isn\'t active on any device, so nothing is playing. Open the album there and press play.');
  } else if (err instanceof SignInRequired || err instanceof PermissionRequired) {
    mine.where = err instanceof SignInRequired ? 'signedOut' : 'noPlayAccess';
    mine.error = err.message;
    mine.devices = [];
    tell(mine.album, view === mine ? '' : err.message);
  } else {
    tell(mine.album, err.message);
  }
  if (view === mine) renderDevices();
}

function openAlbum() {
  if (!openingMarks()) return;
  view.opened = true; // So that opening it twice counts once.
  markPlayed(view.album, 'Press play in Spotify.');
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
      const albums = await loadAlbums(getToken, showProgress);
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
    if (isOutdated() && !view && !playing && !saving) {
      location.reload(); // The installed app has no reload button.
      return;
    }
    followServer();
    news = await settleLetter();
  } catch {
    return; // Saving will say so if the server still can't be reached.
  }
  $('error').textContent = '';
  if (playing || saving || !library() || snapshot() === shown) return;
  if ($('letter').textContent !== letter) note(''); // It may name the letter this page was on.
  if (news) $('panel').close(); // It was left open on an earlier day.
  render();
  if (view) renderPanel();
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
$('panel-close').addEventListener('click', () => $('panel').close());
$('panel').addEventListener('click', (event) => {
  if (event.target === $('panel')) $('panel').close(); // Outside the sheet, which fills the dialog.
});
$('panel').addEventListener('close', panelClosed);
$('panel-clear').addEventListener('click', () => clearPlayed(view.album));
$('look-again').addEventListener('click', lookAgain);
$('reconnect').addEventListener('click', () => signIn(clientId()).catch((err) => tell(view.album, err.message)));
$('play').addEventListener('click', play);
$('open-album').addEventListener('click', openAlbum);
addEventListener('popstate', followHistory);
history.scrollRestoration = 'manual'; // Otherwise closing the panel could undo a scroll to the top.
document.addEventListener('visibilitychange', () => {
  if (view && !playing && document.visibilityState === 'visible') findDevices(); // Spotify may have been opened.
  catchUp();
});

try {
  await finishSignIn(clientId());
} catch (err) {
  showError(err);
}
render();
if (isSignedIn()) await load();
followHistory();
