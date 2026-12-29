// Serves the page, on this computer only unless HOST is set. No dependencies to install.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST = process.env.HOST || '127.0.0.1'; // Spotify accepts this address but not "localhost".
const PORT = Number(process.env.PORT) || 3000;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};
const FILES = new Set([
  '/index.html', '/style.css', '/app.js', '/auth.js', '/spotify.js', '/letters.js',
  '/spotify-logo-black.svg', '/spotify-logo-white.svg',
]);

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://127.0.0.1');
  const file = pathname === '/' || pathname === '/callback' ? '/index.html' : pathname;
  if (!FILES.has(file)) {
    res.writeHead(404).end('Not found');
    return;
  }
  try {
    const body = await readFile(fileURLToPath(new URL(`./public${file}`, import.meta.url)));
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)], 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(500).end('Could not read file');
  }
});

server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE'
    ? `Port ${PORT} is already in use. Close the other program, or set PORT to another number.`
    : err.message);
  process.exit(1);
});
server.listen(PORT, HOST, () => console.log(`Albums A–Z is running at http://${HOST}:${PORT}`));
