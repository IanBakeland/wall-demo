// The app:// handler must never serve files outside the app folder.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { resolveBundlePath } = require('../electron/protocol');

const root = path.join(__dirname, '..');

test('maps app URLs to files inside the app folder', () => {
  assert.strictEqual(resolveBundlePath(root, 'app://bundle/src/main.js'), path.join(root, 'src/main.js'));
  assert.strictEqual(resolveBundlePath(root, 'app://bundle/'), path.join(root, 'index.html'));
  assert.strictEqual(resolveBundlePath(root, 'app://bundle/index.html?n=256'), path.join(root, 'index.html'));
});

test('blocks path traversal, also when encoded', () => {
  for (const url of [
    'app://bundle/..%2f..%2fetc%2fpasswd',
    'app://bundle/%2e%2e/%2e%2e/etc/passwd',
    'app://bundle/..%5c..%5cwindows%5cwin.ini',
  ]) {
    const file = resolveBundlePath(root, url);
    assert.ok(file === null || file.startsWith(root + path.sep), `${url} escaped to ${file}`);
  }
  assert.strictEqual(resolveBundlePath(root, 'app://bundle/..%2f..%2fetc%2fpasswd'), null);
});
