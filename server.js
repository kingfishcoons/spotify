// Serves the page and its shared history, on this computer only unless HOST is set. No dependencies to install.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApi } from './api.js';
import { createStore } from './store.js';

const HOST = process.env.HOST || '127.0.0.1'; // Spotify accepts this address but not "localhost".
const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || fileURLToPath(new URL('./data', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};
const FILES = new Set([
  '/index.html', '/style.css', '/app.js', '/auth.js', '/spotify.js', '/letters.js', '/listening.js',
  '/spotify-logo-black.svg', '/spotify-logo-white.svg', '/manifest.webmanifest', '/apple-touch-icon.png',
  '/icon-192.png', '/icon-512.png', '/icon-maskable-192.png', '/icon-maskable-512.png',
]);
const pathOf = (file) => fileURLToPath(new URL(`./public${file}`, import.meta.url));

/** Changes whenever the page does, so that an app left open can tell it is out of date. */
function pageVersion() {
  const hash = createHash('sha256');
  for (const file of FILES) hash.update(readFileSync(pathOf(file)));
  return hash.digest('hex').slice(0, 16);
}

export function createApp(dataDir) {
  const store = createStore(join(dataDir, 'history.json'));
  const version = pageVersion();
  return createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://127.0.0.1');
    if (pathname.startsWith('/api/')) {
      res.setHeader('App-Version', version);
      await handleApi(req, res, pathname.slice('/api/'.length), store);
      return;
    }
    const file = pathname === '/' || pathname === '/callback' ? '/index.html' : pathname;
    if (!FILES.has(file)) {
      res.writeHead(404).end('Not found');
      return;
    }
    try {
      const body = await readFile(pathOf(file));
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)], 'Cache-Control': 'no-store' });
      res.end(body);
    } catch {
      res.writeHead(500).end('Could not read file');
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = createApp(DATA_DIR);
  server.on('error', (err) => {
    console.error(err.code === 'EADDRINUSE'
      ? `Port ${PORT} is already in use. Close the other program, or set PORT to another number.`
      : err.message);
    process.exit(1);
  });
  server.listen(PORT, HOST, () => console.log(`Albums A–Z is running at http://${HOST}:${PORT}`));
}
