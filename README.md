# Albums A–Z

Work through your saved Spotify albums from A to Z, plus numbers.

It shows one letter at a time, starting at A, with only the albums under that letter. The order is A to Z, 0–9, then Other, and back to A. Letters with no albums are skipped. Your place is remembered.

- The page shows just the covers. Choose one to see its title and artist, and to play it.
- **Where to play** lists your devices that have Spotify open. The active one is already chosen. If none is active and there are several, you choose.
- **Play** marks the album as played, with the date. **Undo** takes that back, and **Clear** by the date does it later.
- **Open album in Spotify** only marks the album when Spotify is asleep, because then it's the way to play it. The page says so when it will.
- The day after you play something, the page moves on to the next letter with something unplayed. If you miss a day, the letter waits for you.
- Albums you've played move to **Played**, below the others, and are greyed out. When you've played them all, you can start again from A. The old dates are kept.
- Use the arrows or the strip of letters to move. **All letters** shows how many albums each one has.

## Run it

You need [Node.js](https://nodejs.org) 20 or newer and Spotify Premium.

1. In this folder, run `npm start`.
2. Open <http://127.0.0.1:3000>. Use that address, because Spotify doesn't accept `localhost`.
3. Follow the setup steps on the page. They have you create a free Spotify developer app with the redirect URI `http://127.0.0.1:3000/callback`, then paste in its Client ID.

Your Client ID, sign-in and album list are kept in your browser. The client secret is never needed.

The page asks Spotify for permission to read your library, control playback and see your devices. If you connected before it asked for all of these, it asks you to connect again when one is needed. Everything else works without that.

## Install it

Over HTTPS, the page can be installed as an app. In Chrome or Brave on Android, use **Install app** or **Add to Home screen** in the menu. On an iPhone, use **Share**, then **Add to Home Screen**. It still needs to reach the server. When the page has been updated, the app reloads itself the next time you return to it.

The icon is drawn in `icon/`, and the PNG files in `public/` are made from it.

## Your history

What you've played and the current letter are kept on the server, so your phone and computer share them. No Spotify sign-in is ever sent there. Refreshing your library, disconnecting, or removing an album from Spotify doesn't delete any history.

It is one file, `history.json`, in the `data` folder, or in `DATA_DIR` if you set that. Back that file up if you care about it. If it is ever damaged, the page says so and leaves the file alone, so you can repair or restore it.

The server has no login of its own. Anyone who can open the page can change the history, so only share the address with people you trust.

## Host it behind a proxy

Set `HOST` to the address the proxy should reach (and `PORT` if 3000 is taken), then point an HTTPS proxy at it. The proxy must pass on the original `Host` header. Set `DATA_DIR` to a folder outside this one, so that updates can't touch your history. Spotify needs HTTPS for any address other than 127.0.0.1. Register `https://your-address/callback` as the redirect URI. The setup page shows the exact value.

## How albums are grouped

- A leading "The" is ignored, so "The Wall" is under W. "A" and "An" are kept.
- Accents and opening punctuation are ignored, so "Éxitos" is under E and "(What's the Story)" is under W.
- Titles starting with a digit go in 0–9.
- Titles in other alphabets, or with no letters or numbers, go in Other.

## Design

The page follows [Spotify's design guidelines](https://developer.spotify.com/documentation/design): covers are never cropped or covered, and the Spotify logo sits with the albums. There are three deliberate differences. Played covers are greyed out, though the guidelines ask for artwork not to be altered. Every album under a letter is shown at once, where the guidelines suggest at most 20. Titles and artists are shown once you choose a cover, not beside each one. The logo files are Spotify's own and must not be edited. The page's own controls avoid Spotify's green.

## Tests

`npm test`
