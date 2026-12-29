# Spotify A–Z

Work through your saved Spotify albums from A to Z, plus numbers.

So far it signs in to Spotify, loads your saved albums, and groups them by letter.

## Run it

You need [Node.js](https://nodejs.org) 20 or newer and Spotify Premium.

1. In this folder, run `npm start`.
2. Open <http://127.0.0.1:3000>. Use that address, because Spotify doesn't accept `localhost`.
3. Follow the setup steps on the page. They have you create a free Spotify developer app with the redirect URI `http://127.0.0.1:3000/callback`, then paste in its Client ID.

Your Client ID, sign-in and album list are kept in your browser. The client secret is never needed.

## Host it behind a proxy

Set `HOST` to the address the proxy should reach (and `PORT` if 3000 is taken), then point an HTTPS proxy at it. Spotify needs HTTPS for any address other than 127.0.0.1. Register `https://your-address/callback` as the redirect URI. The setup page shows the exact value.

## How albums are grouped

- A leading "The" is ignored, so "The Wall" is under W. "A" and "An" are kept.
- Accents and opening punctuation are ignored, so "Éxitos" is under E and "(What's the Story)" is under W.
- Titles starting with a digit go in 0–9.
- Titles in other alphabets, or with no letters or numbers, go in Other.

## Tests

`npm test`
