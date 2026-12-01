// 1.25.2: the main script every page loads first stays small — the task panel, the task form and the pages
// load when they are opened. Run after a build:  node scripts/check-main-chunk.mjs [limitKB]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LIMIT_KB = Number(process.argv[2] ?? 450);
const assets = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'assets');
const html = fs.readFileSync(path.join(assets, '..', 'index.html'), 'utf8');
// The entry script index.html loads (not a page's own chunk that also happens to be called index-…).
const entry = /<script[^>]+type="module"[^>]+src="\/assets\/([^"]+\.js)"/.exec(html)?.[1];
if (!entry) {
  console.error('check-main-chunk: no entry script found in dist/index.html');
  process.exit(2);
}
const kb = Math.round(fs.statSync(path.join(assets, entry)).size / 1024);
console.log(`main script ${entry}: ${kb} KB (limit ${LIMIT_KB} KB)`);
process.exit(kb <= LIMIT_KB ? 0 : 1);
