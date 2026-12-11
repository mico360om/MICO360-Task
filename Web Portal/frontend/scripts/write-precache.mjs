// Offline app (Task 16, design §2): after `vite build` (the frontend's postbuild), write dist/sw-precache.json —
// the files the installed app needs to open with no internet: index.html's own files and every page's lazy chunk
// (with their styles, fonts and small pictures), read from Vite's build manifest. public/sw.js keeps them, all or
// nothing, under the build id written here (a hash of index.html and the list: every deploy gets a new one).
// Never listed: source maps (never served) and large media. The build manifest itself is removed afterwards
// (it names the site's source files and is never needed by a browser).
//   node scripts/write-precache.mjs [distDir]
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Over this the list drops its optional chunks first (rich-text editor); the pages that work offline always stay. */
export const BUDGET_BYTES = 15 * 1024 * 1024;
/** Pictures over this are "large media" (the app's own icons and logos are far smaller). */
export const MEDIA_MAX_BYTES = 512 * 1024;
/** Chunks the app opens without when over budget: the meeting notes' editor (the note shows as text without it). */
export const OPTIONAL = [/\/vendor-editor-[^/]+\.js$/];

const CODE = /\.(js|mjs|css)$/i;
const FONT = /\.(woff2?|ttf|otf)$/i;
const PICTURE = /\.(svg|png|jpe?g|gif|webp|avif|ico)$/i;

/** The files index.html loads itself (its scripts and styles under /assets/). */
export function assetsIn(html) {
  const out = new Set();
  for (const m of String(html).matchAll(/(?:src|href)="(\/assets\/[^"#?]+)"/g)) out.add(m[1]);
  return [...out];
}

/**
 * The precache list: every file reachable from index.html (imports and lazy imports, their styles and assets),
 * minus source maps and large media, within the budget. `sizeOf(file)` gives a file's bytes (file as in the manifest).
 */
export function precacheList({ manifest, indexHtml, sizeOf, budget = BUDGET_BYTES }) {
  const entry = manifest['index.html'];
  if (!entry) throw new Error('write-precache: the build manifest has no index.html entry');
  const seen = new Set();
  const files = new Set();
  const visit = (key) => {
    if (seen.has(key)) return;
    seen.add(key);
    const chunk = manifest[key];
    if (!chunk) return;
    for (const f of [chunk.file, ...(chunk.css ?? []), ...(chunk.assets ?? [])]) if (f) files.add(`/${f.replace(/^\/+/, '')}`);
    for (const k of [...(chunk.imports ?? []), ...(chunk.dynamicImports ?? [])]) visit(k);
  };
  visit('index.html');
  const index = assetsIn(indexHtml);
  for (const f of index) files.add(f);

  const skipped = [];
  const kept = [];
  for (const file of [...files].sort()) {
    const bytes = sizeOf(file.slice(1));
    if (/\.map$/i.test(file)) skipped.push({ file, reason: 'source map' });
    else if (CODE.test(file) || FONT.test(file)) kept.push({ file, bytes });
    else if (PICTURE.test(file) && bytes <= MEDIA_MAX_BYTES) kept.push({ file, bytes });
    else skipped.push({ file, reason: PICTURE.test(file) ? 'large picture' : 'media' });
  }

  const dropped = [];
  let total = kept.reduce((n, f) => n + f.bytes, 0);
  if (total > budget) {
    for (const f of kept.filter((k) => OPTIONAL.some((re) => re.test(k.file)) && !index.includes(k.file))) {
      if (total <= budget) break;
      dropped.push(f.file);
      total -= f.bytes;
    }
  }
  const list = kept.filter((k) => !dropped.includes(k.file)).map((k) => k.file);
  // Fix round 1 (M4): the shell opens only with every file index.html loads — one left out (a large picture, say) stops the build.
  const left = index.filter((f) => !list.includes(f));
  if (left.length) throw new Error(`write-precache: index.html loads files the list would leave out: ${left.join(', ')}`);
  const build = createHash('sha256').update(String(indexHtml)).update('\n').update(list.join('\n')).digest('hex').slice(0, 16);
  return { build, files: list, index, bytes: total, skipped, dropped };
}

/** Reads dist's build manifest and index.html, writes dist/sw-precache.json, removes dist/.vite. Returns the list. */
export function writePrecache(dist, { budget = BUDGET_BYTES } = {}) {
  const manifestFile = path.join(dist, '.vite', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const indexHtml = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  const sizeOf = (rel) => {
    try {
      return fs.statSync(path.join(dist, rel)).size;
    } catch {
      return 0;
    }
  };
  const list = precacheList({ manifest, indexHtml, sizeOf, budget });
  const absent = [...list.files, ...list.index].filter((f) => !fs.existsSync(path.join(dist, f.slice(1))));
  if (absent.length) throw new Error(`write-precache: index.html or the manifest names files the build lacks: ${absent.join(', ')}`);
  fs.writeFileSync(path.join(dist, 'sw-precache.json'), `${JSON.stringify({ build: list.build, files: list.files, index: list.index, bytes: list.bytes })}\n`);
  fs.rmSync(path.join(dist, '.vite'), { recursive: true, force: true });
  return list;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const dist = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist'));
  const list = writePrecache(dist);
  const mb = (list.bytes / 1024 / 1024).toFixed(2);
  console.log(`✔ sw-precache.json: ${list.files.length} files, ${mb} MB, build ${list.build}`);
  if (list.dropped.length) console.log(`  over ${BUDGET_BYTES / 1024 / 1024} MB: left out ${list.dropped.join(', ')}`);
  if (list.skipped.length) console.log(`  not kept: ${list.skipped.map((s) => `${s.file} (${s.reason})`).join(', ')}`);
}
