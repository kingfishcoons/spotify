# Albums A–Z

Work through your saved Spotify albums from A to Z, plus numbers.

It shows one letter at a time, starting at A, with only the albums under that letter. The order is A to Z, 0–9, then Other, and back to A. Letters with no albums are skipped. Your place is remembered in your browser.

- Click a cover or title to open the album in the Spotify app.
- Press **Play** to start it straight away. If Spotify is open but idle, it plays on that device, or asks which one if there are several.
- Use the arrows or the strip of letters to move. **All letters** shows how many albums each one has.

## Run it

You need [Node.js](https://nodejs.org) 20 or newer and Spotify Premium.

1. In this folder, run `npm start`.
2. Open <http://127.0.0.1:3000>. Use that address, because Spotify doesn't accept `localhost`.
3. Follow the setup steps on the page. They have you create a free Spotify developer app with the redirect URI `http://127.0.0.1:3000/callback`, then paste in its Client ID.

Your Client ID, sign-in, album list and current letter are kept in your browser. The client secret is never needed.

The page asks Spotify for permission to read your library, control playback and see your devices. If you connected before it asked for all of these, it asks you to connect again when one is needed. Everything else works without that.

## Host it behind a proxy

Set `HOST` to the address the proxy should reach (and `PORT` if 3000 is taken), then point an HTTPS proxy at it. Spotify needs HTTPS for any address other than 127.0.0.1. Register `https://your-address/callback` as the redirect URI. The setup page shows the exact value.

## How albums are grouped

- A leading "The" is ignored, so "The Wall" is under W. "A" and "An" are kept.
- Accents and opening punctuation are ignored, so "Éxitos" is under E and "(What's the Story)" is under W.
- Titles starting with a digit go in 0–9.
- Titles in other alphabets, or with no letters or numbers, go in Other.

## Design

The page follows [Spotify's design guidelines](https://developer.spotify.com/documentation/design): covers are never cropped or covered, and the Spotify logo sits with the albums. One deliberate difference is that every album under a letter is shown at once, where the guidelines suggest at most 20. The logo files are Spotify's own and must not be edited. The page's own controls avoid Spotify's green.

## Tests

`npm test`
