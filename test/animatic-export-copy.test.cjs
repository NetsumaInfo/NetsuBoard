const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { exportCopyArgs, exportSegment } = require('../core/proxy');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('the export copy is the whole range, at most as tall as asked, without sound', () => {
  const args = exportCopyArgs({ input: 'in.mkv', start: 12, span: 37.5, height: 1080, encoder: ['-c:v', 'libx264'], out: 'out.mp4' });
  assert.equal(args[args.indexOf('-t') + 1], '37.5');
  assert.ok(args.indexOf('-ss') < args.indexOf('-i'));
  assert.match(args[args.indexOf('-vf') + 1], /min\(ih,1080\)/);
  assert.ok(args.includes('-an'));
  // Close keyframes: the renderer seeks it frame by frame.
  assert.equal(args[args.indexOf('-g') + 1], '12');
});

test('the export copy refuses an empty range, a URL and a missing file', async () => {
  assert.equal((await exportSegment({ input: 'a.mp4', start: 5, end: 5 })).ok, false);
  assert.equal((await exportSegment({ input: 'https://example.com/a.mp4', start: 0, end: 5 })).ok, false);
  assert.equal((await exportSegment({ input: path.join(__dirname, 'no-such-video.mp4'), start: 0, end: 5 })).ok, false);
});

test('the Animatic export asks for that copy, not for the board preview', () => {
  assert.match(read('src/components/reference/clip/exportAnimatic.ts'), /nr\.proxy\(\{[^}]*forExport: true/);
});

test('every media answer varies on Origin, even without one', () => {
  const server = read('core/server.js');
  const at = server.indexOf('res.setHeader("Vary", "Origin")');
  assert.ok(at > 0 && at < server.indexOf('const cors = mediaCorsHeaders(req.headers.origin)'));
});
