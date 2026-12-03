// Serves the app's own files over app://bundle/... instead of file://.
// Why: ES modules, import maps, fetch() and WebAssembly streaming (MediaPipe) are
// blocked or limited on file://, and a local HTTP server would open a network port
// (Windows Firewall pop-up on an exhibition machine). A privileged custom scheme
// behaves like a secure https origin while staying 100% offline.
const path = require('path');
const fs = require('fs');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm', // must be exact, or WebAssembly.instantiateStreaming refuses it
  '.task': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
};

/** Maps a request URL to a file inside `root`, or null if it would escape `root`. */
function resolveBundlePath(root, requestUrl) {
  let rel = decodeURIComponent(new URL(requestUrl).pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.resolve(root, '.' + rel);
  return file.startsWith(root + path.sep) ? file : null;
}

async function handleRequest(root, request) {
  const file = resolveBundlePath(root, request.url);
  if (!file) return new Response('Forbidden', { status: 403 });
  try {
    const data = await fs.promises.readFile(file);
    const type = MIME_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
    return new Response(data, { headers: { 'Content-Type': type, 'Cache-Control': 'no-cache' } });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

module.exports = { resolveBundlePath, handleRequest };
