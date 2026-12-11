import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { precacheList, writePrecache, type ViteManifest } from '../../scripts/write-precache.mjs';

// Offline app (Task 16): the build writes /sw-precache.json — the files the installed app needs to open with no
// internet (its start files and every page's lazy chunk), never source maps or large media.
const MANIFEST: ViteManifest = {
  'index.html': { file: 'assets/index-AAA.js', isEntry: true, src: 'index.html', css: ['assets/index-AAA.css'], imports: ['_vendor-react.js', '_vendor.js'], dynamicImports: ['src/pages/BoardPage.tsx', 'src/pages/CalendarPage.tsx', 'src/pages/MeetingDetailPage.tsx', 'src/pages/TaskPage.tsx', 'src/components/offline/SyncPanel.tsx'], assets: ['assets/inter-AAA.woff2', 'assets/hero-AAA.png', 'assets/intro-AAA.mp4'] },
  '_vendor-react.js': { file: 'assets/vendor-react-AAA.js' },
  '_vendor.js': { file: 'assets/vendor-AAA.js' },
  '_vendor-editor.js': { file: 'assets/vendor-editor-AAA.js' },
  'src/pages/BoardPage.tsx': { file: 'assets/BoardPage-AAA.js', isDynamicEntry: true, imports: ['_vendor.js'], css: ['assets/BoardPage-AAA.css'] },
  'src/pages/CalendarPage.tsx': { file: 'assets/CalendarPage-AAA.js', isDynamicEntry: true },
  'src/pages/MeetingDetailPage.tsx': { file: 'assets/MeetingDetailPage-AAA.js', isDynamicEntry: true, dynamicImports: ['src/components/RichNote.tsx'] },
  'src/components/RichNote.tsx': { file: 'assets/RichNote-AAA.js', isDynamicEntry: true, imports: ['_vendor-editor.js'] },
  'src/pages/TaskPage.tsx': { file: 'assets/TaskPage-AAA.js', isDynamicEntry: true },
  'src/components/offline/SyncPanel.tsx': { file: 'assets/SyncPanel-AAA.js', isDynamicEntry: true },
  // Not reachable from the page: never listed.
  'src/unused.ts': { file: 'assets/unused-AAA.js' },
};
const INDEX = '<script type="module" src="/assets/index-AAA.js"></script><link rel="stylesheet" href="/assets/index-AAA.css">';
const KB = 1024;
const sizeOf = (file: string) => (file.endsWith('.mp4') ? 5000 * KB : file.endsWith('.png') ? 900 * KB : file.includes('vendor-editor') ? 400 * KB : 100 * KB);

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('the precache list (scripts/write-precache.mjs)', () => {
  it('lists the start files and every lazy page chunk the page can load — Board, Calendar, task, meeting and Sync panel included', () => {
    const list = precacheList({ manifest: MANIFEST, indexHtml: INDEX, sizeOf });
    for (const f of ['index-AAA.js', 'index-AAA.css', 'vendor-react-AAA.js', 'vendor-AAA.js', 'BoardPage-AAA.js', 'BoardPage-AAA.css', 'CalendarPage-AAA.js', 'MeetingDetailPage-AAA.js', 'RichNote-AAA.js', 'vendor-editor-AAA.js', 'TaskPage-AAA.js', 'SyncPanel-AAA.js', 'inter-AAA.woff2']) {
      expect(list.files, f).toContain(`/assets/${f}`);
    }
    expect(list.files).not.toContain('/assets/unused-AAA.js');
    expect(new Set(list.files).size).toBe(list.files.length);
    expect(list.index).toEqual(['/assets/index-AAA.js', '/assets/index-AAA.css']);
    expect(list.bytes).toBe(list.files.reduce((n, f) => n + sizeOf(f.slice(1)), 0));
  });

  it('never lists source maps or large media', () => {
    const withMaps: ViteManifest = { ...MANIFEST, 'src/pages/CalendarPage.tsx': { file: 'assets/CalendarPage-AAA.js', isDynamicEntry: true, assets: ['assets/CalendarPage-AAA.js.map'] } };
    const list = precacheList({ manifest: withMaps, indexHtml: INDEX, sizeOf });
    expect(list.files.filter((f) => f.endsWith('.map'))).toEqual([]);
    expect(list.files).not.toContain('/assets/intro-AAA.mp4');
    expect(list.files).not.toContain('/assets/hero-AAA.png');
    expect(list.skipped.map((s) => s.file).sort()).toEqual(['/assets/CalendarPage-AAA.js.map', '/assets/hero-AAA.png', '/assets/intro-AAA.mp4']);
  });

  it('build id: the same build gives the same id; any change to index.html or the files gives a new one', () => {
    const a = precacheList({ manifest: MANIFEST, indexHtml: INDEX, sizeOf });
    expect(a.build).toMatch(/^[0-9a-f]{16}$/);
    expect(precacheList({ manifest: MANIFEST, indexHtml: INDEX, sizeOf }).build).toBe(a.build);
    expect(precacheList({ manifest: MANIFEST, indexHtml: `${INDEX}<!-- new -->`, sizeOf }).build).not.toBe(a.build);
    const renamed: ViteManifest = { ...MANIFEST, 'src/pages/TaskPage.tsx': { file: 'assets/TaskPage-BBB.js', isDynamicEntry: true } };
    expect(precacheList({ manifest: renamed, indexHtml: INDEX, sizeOf }).build).not.toBe(a.build);
  });

  it('over the size budget: the optional editor chunk is dropped first; the pages that work offline stay', () => {
    const full = precacheList({ manifest: MANIFEST, indexHtml: INDEX, sizeOf });
    const list = precacheList({ manifest: MANIFEST, indexHtml: INDEX, sizeOf, budget: full.bytes - 1 });
    expect(list.dropped).toEqual(['/assets/vendor-editor-AAA.js']);
    expect(list.files).not.toContain('/assets/vendor-editor-AAA.js');
    for (const f of ['BoardPage-AAA.js', 'CalendarPage-AAA.js', 'MeetingDetailPage-AAA.js', 'TaskPage-AAA.js', 'SyncPanel-AAA.js']) expect(list.files).toContain(`/assets/${f}`);
  });

  // Fix round 1 (M4): the shell is useless without every file index.html loads — a list that leaves one out stops the build.
  it('stops the build when a file index.html loads would be left out of the list', () => {
    const big = `${INDEX}<link rel="icon" href="/assets/hero-AAA.png">`;
    expect(() => precacheList({ manifest: MANIFEST, indexHtml: big, sizeOf })).toThrow(/hero-AAA\.png/);
  });

  it('writePrecache: writes dist/sw-precache.json from the build and removes the build manifest (never served)', () => {
    const dist = mkdtempSync(join(tmpdir(), 'mico360-precache-'));
    dirs.push(dist);
    const put = (rel: string, bytes: number) => {
      mkdirSync(dirname(join(dist, rel)), { recursive: true });
      writeFileSync(join(dist, rel), Buffer.alloc(bytes, 1));
    };
    for (const entry of Object.values(MANIFEST)) {
      put(entry.file, 2 * KB);
      for (const f of [...(entry.css ?? []), ...(entry.assets ?? [])]) put(f, 2 * KB);
    }
    put('assets/index-AAA.js.map', 50 * KB);
    writeFileSync(join(dist, 'index.html'), INDEX);
    mkdirSync(join(dist, '.vite'), { recursive: true });
    writeFileSync(join(dist, '.vite', 'manifest.json'), JSON.stringify(MANIFEST));
    const summary = writePrecache(dist);
    const written = JSON.parse(readFileSync(join(dist, 'sw-precache.json'), 'utf8')) as { build: string; files: string[]; index: string[]; bytes: number };
    expect(written.build).toBe(summary.build);
    expect(written.files).toContain('/assets/BoardPage-AAA.js');
    expect(written.files).not.toContain('/assets/index-AAA.js.map');
    expect(written.index).toEqual(['/assets/index-AAA.js', '/assets/index-AAA.css']);
    expect(written.bytes).toBe(summary.bytes);
    expect(existsSync(join(dist, '.vite'))).toBe(false);
  });

  it('writePrecache: an index.html naming a file the list lacks stops the build', () => {
    const dist = mkdtempSync(join(tmpdir(), 'mico360-precache-'));
    dirs.push(dist);
    mkdirSync(join(dist, '.vite'), { recursive: true });
    writeFileSync(join(dist, '.vite', 'manifest.json'), JSON.stringify({ 'index.html': { file: 'assets/index-AAA.js', isEntry: true } }));
    mkdirSync(join(dist, 'assets'));
    writeFileSync(join(dist, 'assets', 'index-AAA.js'), 'x');
    writeFileSync(join(dist, 'index.html'), '<script type="module" src="/assets/index-AAA.js"></script><link rel="stylesheet" href="/assets/missing.css">');
    expect(() => writePrecache(dist)).toThrow(/missing\.css/);
  });
});
