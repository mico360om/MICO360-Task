/* global process, console, fetch, setTimeout, Buffer, window, document, indexedDB, localStorage, EventTarget, FormData, Blob, getComputedStyle */
// Files on meetings (owner, 12 Dec 2026), end to end in a real Chrome against a local server: a file and a photo
// added to a meeting note on the page, thumbnails and the picture viewer, the page's Files section (newest first,
// a link to the note), private links, who may add and remove, History, the minutes PDF's "Attachments", removing
// with the "Delete?" check, a phone-sized screen (Take photo, 44px targets), and the installed app without a
// connection (kept on the device, "Waiting to upload", uploaded exactly once when the connection is back).
//
// The same style as the web portal's other browser checks (offline-e2e.mjs here; meetings-e2e.mjs, drawer-e2e.mjs
// in the audit tools): Playwright driving Chrome, the API for set-up and for "the other person", numbered PASS/FAIL.
//
//   node "Web Portal/frontend/tools/meeting-files-e2e.mjs" --base http://localhost:4541 \
//        --db mysql://root@127.0.0.1:3341/mf_dev [--headed]
//
// - The server must serve the built website (WEB_ROOT) and the API on --base, on a database seeded with
//   `prisma/seed.ts` (demo people omar / sara / zara, project MICO). The demo password comes from the seed.
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one (channel 'chrome').
// - Output (screens): MEETING_FILES_E2E_OUT, default C:/mico-dev/tmp/mf-e2e/out.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4541').replace(/\/+$/, '');
const DB_URL = arg('db', process.env.MEETING_FILES_E2E_DB || 'mysql://root@127.0.0.1:3341/mf_dev');
const OUT = path.resolve(process.env.MEETING_FILES_E2E_OUT || 'C:/mico-dev/tmp/mf-e2e/out');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);

const SEED = path.resolve(here, '../../backend/prisma/seed.ts');
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(SEED, 'utf8'))[1];

const backendRequire = createRequire(path.resolve(here, '../../backend/package.json'));
const { PrismaClient } = backendRequire('@prisma/client');
const { PrismaMariaDb } = backendRequire('@prisma/adapter-mariadb'); // Prisma 7: a driver adapter (MariaDB and MySQL 8)
const prisma = new PrismaClient({ adapter: new PrismaMariaDb(DB_URL) });
const count = async (q, ...params) => Number((await prisma.$queryRawUnsafe(q, ...params))[0]?.n ?? 0);
// The minutes PDF's words, read with the backend's own PDF reader (its tests use it too).
const { tsImport } = await import(pathToFileURL(backendRequire.resolve('tsx/esm/api')).href);
const { inspectPdf } = await tsImport(pathToFileURL(path.resolve(here, '../../backend/src/lib/pdf-inspect.ts')).href, import.meta.url);

// ─────────────────────────────────────────── checks ───────────────────────────────────────────
let pass = 0;
let fail = 0;
const check = (n, name, ok, detail = '') => {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${n}. ${name}${detail && !ok ? ` — ${detail}` : ''}`);
  return ok;
};
async function block(title, fn) {
  console.log(`\n── ${title}`);
  try {
    await fn();
  } catch (e) {
    fail++;
    console.log(`FAIL ${title}: ${e?.message?.slice(0, 300) ?? e}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, { timeout = 10000, every = 200 } = {}) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn().catch(() => undefined);
    if (last) return last;
    await sleep(every);
  }
  return last;
}

// ─────────────────────────────────────────── the API ───────────────────────────────────────────
async function login(identifier) {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: PASSWORD }) });
  if (!r.ok) throw new Error(`API sign-in as ${identifier} failed (${r.status}) — is the server at ${BASE} running?`);
  return (await r.json()).data;
}
const api = async (session, method, p, body, extra = {}) => {
  const r = await fetch(`${BASE}/api/v1${p}`, {
    method,
    headers: { authorization: `Bearer ${session.accessToken}`, ...(body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(extra.headers ?? {}) },
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
  if (extra.raw) return { status: r.status, buffer: Buffer.from(await r.arrayBuffer()) };
  const text = await r.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: r.status, body: json };
};
const must = (r, what) => {
  if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
  return r.body.data;
};
const tinyPng = (seed) => Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'), Buffer.from(seed)]);
const tinyPdf = (seed) => Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%${seed}\n%%EOF\n`);
const formWith = (name, type, buffer) => {
  const f = new FormData();
  f.append('file', new Blob([buffer], { type }), name);
  return f;
};

// ─────────────────────────────────────────── set-up ───────────────────────────────────────────
const stamp = Date.now().toString(36);
const omar = await login('omar');
const sara = await login('sara');
const zara = await login('zara');
const project = (await api(omar, 'GET', '/projects')).body.data.find((p) => p.code === 'MICO');
if (!project) throw new Error('No MICO project visible to omar — seed the database with prisma/seed.ts.');
const M = must(
  await api(omar, 'POST', '/meetings', { title: `Contoso site weekly ${stamp}`, projectId: project.id, startAt: new Date(Date.now() - 1800e3).toISOString(), attendees: [{ userId: sara.user.id }] }),
  'meeting',
);
must(await api(omar, 'PUT', `/meetings/${M.id}`, { status: 'IN_PROGRESS' }), 'meeting started');
const decision = must(await api(omar, 'POST', `/meetings/${M.id}/notes`, { body: `Use the north gate for deliveries ${stamp}`, type: 'DECISION', format: 'PLAIN' }), 'decision');
const saraNote = must(await api(sara, 'POST', `/meetings/${M.id}/notes`, { body: `Scaffold on level 3 needs a check ${stamp}`, type: 'ISSUE', format: 'PLAIN' }), 'sara note');
const F = { plan: `gate-plan-${stamp}.pdf`, photo: `north-gate-${stamp}.png`, sara: `scaffold-${stamp}.png`, offline: `offline-site-${stamp}.png` };
const filesOn = (noteId, name) => count('SELECT COUNT(*) n FROM meeting_note_attachments WHERE noteId = ? AND fileName = ?', noteId, name);
console.log(`meeting ${M.id}; stamp ${stamp}`);

const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const shot = (pg, name) => pg.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true }).catch(() => {});
async function signIn(pg, who) {
  await pg.goto(`${BASE}/login`);
  await pg.locator('#identifier').waitFor();
  await pg.fill('#identifier', who);
  await pg.fill('#password', PASSWORD);
  await pg.getByRole('button', { name: 'Sign in', exact: true }).click();
  await pg.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 });
}
const noteRow = (pg, noteId) => pg.locator(`#note-${noteId}`);

// A normal browser tab, a laptop screen.
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
await ctx.addInitScript(() => localStorage.setItem('mico360.theme', 'light'));
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('  PAGE ERROR:', e.message.slice(0, 200)));

// ══════════════════════════════════════════ A. add files on the page ══════════════════════════════════════════
await block('A. adding files to a note on the meeting page', async () => {
  await signIn(page, 'omar');
  await page.goto(`${BASE}/meetings/${M.id}`);
  const row = noteRow(page, decision.id);
  await row.waitFor({ timeout: 20000 });
  check(1, 'each note has “Add files” for its organizer', await row.getByRole('button', { name: 'Add files', exact: true }).isVisible());
  check(2, 'no “Take photo” on a computer (Add files picks a file)', !(await row.getByRole('button', { name: 'Take photo', exact: true }).isVisible()));
  await row.locator('input[type=file][aria-label="Add files to this note"]').setInputFiles([
    { name: F.plan, mimeType: 'application/pdf', buffer: tinyPdf(stamp) },
    { name: F.photo, mimeType: 'image/png', buffer: tinyPng(stamp) },
  ]);
  const both = await until(async () => (await filesOn(decision.id, F.plan)) === 1 && (await filesOn(decision.id, F.photo)) === 1, { timeout: 15000 });
  check(3, 'two files picked at once: both saved on the note (one row each)', !!both);
  const thumb = row.getByRole('img', { name: F.photo });
  check(4, 'the picture shows on the note as a thumbnail', !!(await until(() => thumb.isVisible(), { timeout: 8000 })));
  check(5, 'the thumbnail loads through its private link', !!(await until(() => thumb.evaluate((img) => img.complete && img.naturalWidth > 0), { timeout: 8000 })));
  check(6, 'the PDF shows by name and size', (await row.innerText()).includes(F.plan));
  await row.getByRole('button', { name: `Open ${F.photo}` }).click();
  const viewer = page.getByRole('dialog', { name: `Preview of ${F.photo}` });
  check(7, 'tapping the picture opens it larger in the viewer', await viewer.isVisible());
  await page.keyboard.press('Escape');
  check(8, 'Escape closes the viewer', !!(await until(async () => !(await viewer.isVisible()), { timeout: 3000 })));
  const other = noteRow(page, saraNote.id);
  check(9, 'the files are only on their own note', !(await other.innerText()).includes(F.plan));
  await shot(page, 'a-note-files');
});

// ══════════════════════════════════════════ B. the Files section ══════════════════════════════════════════
await block('B. the meeting’s Files section', async () => {
  must(await api(sara, 'POST', `/meetings/${M.id}/notes/${saraNote.id}/files`, formWith(F.sara, 'image/png', tinyPng(`sara-${stamp}`))), 'sara file');
  const section = page.getByRole('region', { name: /^Files/ });
  const list = section.getByRole('list', { name: 'Meeting files' });
  const got = await until(async () => ((await list.innerText()).includes(F.sara) ? list.innerText() : null), { timeout: 15000 });
  check(10, 'a file someone else adds shows without reloading (live)', !!got);
  const items = await list.locator(':scope > li').allInnerTexts();
  check(11, 'newest first', items[0]?.includes(F.sara) && items.findIndex((t) => t.includes(F.sara)) < items.findIndex((t) => t.includes(F.plan)), items.map((t) => t.split('\n')[0]).join(' | '));
  const link = list.locator(':scope > li').filter({ hasText: F.plan }).getByRole('link', { name: /On Decision: Use the north gate/ });
  check(12, 'each file names its note, with a link to it', (await link.getAttribute('href')) === `#note-${decision.id}`);
  check(13, 'the section counts them', /3/.test(await section.getByRole('heading').innerText()));
  await shot(page, 'b-files-section');
});

// ══════════════════════════════════════════ C. who may, private links ══════════════════════════════════════════
await block('C. who may add and remove; private links', async () => {
  const list = must(await api(omar, 'GET', `/meetings/${M.id}/files`), 'list');
  const plan = list.find((f) => f.filename === F.plan);
  check(14, 'the list never gives out where a file is stored', list.every((f) => !('storageKey' in f)));
  const signed = await fetch(`${BASE}${plan.url}`);
  check(15, 'a file opens with its signed link', signed.status === 200);
  const bare = await fetch(`${BASE}${plan.url.split('?')[0]}`);
  check(16, 'the same file without its signature is refused', bare.status >= 400, String(bare.status));
  const zaraAdd = await api(zara, 'POST', `/meetings/${M.id}/notes/${decision.id}/files`, formWith(`zara-${stamp}.png`, 'image/png', tinyPng(`z-${stamp}`)));
  check(17, 'someone not invited can’t add a file', zaraAdd.status === 403 || zaraAdd.status === 404, String(zaraAdd.status));
  const zaraDel = await api(zara, 'DELETE', `/meetings/${M.id}/files/${plan.id}`);
  check(18, 'someone not invited can’t remove one', (zaraDel.status === 403 || zaraDel.status === 404) && (await filesOn(decision.id, F.plan)) === 1, String(zaraDel.status));
  const exe = await api(sara, 'POST', `/meetings/${M.id}/notes/${saraNote.id}/files`, formWith(`run-${stamp}.exe`, 'application/x-msdownload', Buffer.from('MZ fake')));
  check(19, 'a file type tasks refuse is refused here too', exe.status === 400, String(exe.status));
  const big = await api(sara, 'POST', `/meetings/${M.id}/notes/${saraNote.id}/files`, formWith(`huge-${stamp}.pdf`, 'application/pdf', Buffer.alloc(11 * 1024 * 1024, 0x25)));
  check(20, 'a file over the size limit is refused', big.status === 400 || big.status === 413, String(big.status));
});

// ══════════════════════════════════════════ D. History and the minutes PDF ══════════════════════════════════════════
await block('D. History and the minutes PDF', async () => {
  const history = must(await api(omar, 'GET', `/meetings/${M.id}/history`), 'history');
  const entries = Array.isArray(history) ? history : (history.entries ?? history.items ?? []);
  check(21, 'History records each file added, with its name', [F.plan, F.photo, F.sara].every((n) => entries.some((e) => e.action === 'file.added' && e.newValue?.filename === n)));
  await page.getByRole('button', { name: 'Show history' }).click();
  const words = await until(async () => ((await page.locator('body').innerText()).includes(`added the file “${F.plan}” to a decision`) ? true : null), { timeout: 8000 });
  check(22, 'History says so in plain words', !!words);
  const pdf = await api(omar, 'GET', `/meetings/${M.id}/minutes.pdf`, null, { raw: true });
  const text = inspectPdf(pdf.buffer).pages.flat().join('\n');
  check(23, 'the minutes PDF has an “Attachments” list', pdf.status === 200 && text.includes('Attachments'));
  check(24, 'it names each file under its note', text.includes(F.plan) && text.includes('Decision: Use the north gate') && text.includes('Issue: Scaffold on level 3'));
});

// ══════════════════════════════════════════ E. removing ══════════════════════════════════════════
await block('E. removing a file', async () => {
  const row = noteRow(page, decision.id);
  await row.getByRole('button', { name: `Delete file ${F.plan}` }).click();
  check(25, 'Delete asks first (nothing removed yet)', (await row.getByRole('group', { name: `Confirm: Delete file ${F.plan}` }).isVisible()) && (await filesOn(decision.id, F.plan)) === 1);
  await row.getByRole('button', { name: 'Delete', exact: true }).click();
  check(26, 'confirmed: the file is gone from the note and the database', !!(await until(async () => (await filesOn(decision.id, F.plan)) === 0 && !(await row.innerText()).includes(F.plan), { timeout: 8000 })));
  const history = must(await api(omar, 'GET', `/meetings/${M.id}/history`), 'history');
  const entries = Array.isArray(history) ? history : (history.entries ?? history.items ?? []);
  check(27, 'History records the removal', entries.some((e) => e.action === 'file.removed' && e.oldValue?.filename === F.plan));
  const sees = await page.locator('body').innerText();
  check(28, 'the Files section drops it too', !(await page.getByRole('list', { name: 'Meeting files' }).innerText()).includes(F.plan) && sees.includes(F.photo));
});

// ══════════════════════════════════════════ F. the invited employee, a phone screen ══════════════════════════════════════════
await block('F. an invited employee on a phone', async () => {
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  const pg = await phone.newPage();
  await signIn(pg, 'sara');
  await pg.goto(`${BASE}/meetings/${M.id}`);
  const mine = noteRow(pg, saraNote.id);
  await mine.waitFor({ timeout: 20000 });
  const take = mine.getByRole('button', { name: 'Take photo', exact: true });
  check(29, 'a phone offers “Take photo” on the note', await take.isVisible());
  const camera = mine.locator('input[type=file][aria-label="Take a photo for this note"]');
  check(30, 'it opens the camera (pictures only, back camera)', (await camera.getAttribute('accept')) === 'image/*' && (await camera.getAttribute('capture')) === 'environment');
  const heights = await Promise.all([take, mine.getByRole('button', { name: 'Add files', exact: true })].map((b) => b.evaluate((el) => Math.max(el.getBoundingClientRect().height, parseFloat(getComputedStyle(el, '::after').height) || 0))));
  // Phone app (15 Dec 2026): on a phone the button keeps its drawn size; its tap target (a ::after box) is 44px.
  check(31, 'Add files and Take photo are 44px tall to tap', heights.every((h) => h >= 44), heights.join(','));
  const theirs = noteRow(pg, decision.id);
  check(32, 'an invited employee may add files to the organizer’s decision too (they can edit the notes)', await theirs.getByRole('button', { name: 'Add files', exact: true }).isVisible());
  await camera.setInputFiles({ name: `phone-${stamp}.png`, mimeType: 'image/png', buffer: tinyPng(`phone-${stamp}`) });
  check(33, 'a photo from the phone is saved on the note', !!(await until(async () => (await filesOn(saraNote.id, `phone-${stamp}.png`)) === 1, { timeout: 15000 })));
  const overflow = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(34, 'nothing is wider than the phone screen', overflow <= 1, String(overflow));
  await shot(pg, 'f-phone');
  await phone.close();
});

// ══════════════════════════════════════════ G. the installed app without a connection ══════════════════════════════════════════
await block('G. the installed app without a connection', async () => {
  const inst = await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce' });
  await inst.addInitScript(() => {
    localStorage.setItem('mico360.theme', 'light');
    const real = window.matchMedia.bind(window);
    window.matchMedia = (q) => (/display-mode:\s*standalone/.test(q) ? Object.assign(new EventTarget(), { matches: true, media: q, onchange: null, addListener() {}, removeListener() {} }) : real(q));
  });
  const pg = await inst.newPage();
  pg.on('pageerror', (e) => console.log('  PAGE ERROR:', e.message.slice(0, 200)));
  await signIn(pg, 'omar');
  // The device copy is made after sign-in (the offline database for this person).
  const synced = await until(() => pg.evaluate(async () => (await indexedDB.databases()).some((d) => d.name?.startsWith('mico360-offline'))), { timeout: 30000 });
  check(35, 'installed: the offline copy is made', !!synced);
  await pg.goto(`${BASE}/meetings/${M.id}`);
  const row = noteRow(pg, decision.id);
  await row.waitFor({ timeout: 20000 });
  await sleep(1500);
  await inst.setOffline(true);
  await row.locator('input[type=file][aria-label="Add files to this note"]').setInputFiles({ name: F.offline, mimeType: 'image/png', buffer: tinyPng(`off-${stamp}`) });
  const marked = await until(async () => ((await row.innerText()).includes(F.offline) && (await row.innerText()).includes('Waiting to upload') ? true : null), { timeout: 8000 });
  check(36, 'added offline: on the note at once, “Waiting to upload”', !!marked);
  const outbox = await pg.evaluate(async (id) => {
    const name = `mico360-offline:${id}`;
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open(name);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const all = await new Promise((res) => {
      const out = [];
      const c = db.transaction('outbox', 'readonly').objectStore('outbox').openCursor();
      c.onsuccess = () => (c.result ? (out.push(c.result.value), c.result.continue()) : res(out));
    });
    db.close();
    return all;
  }, omar.user.id);
  check(37, 'it waits in the outbox as a meeting-note file', outbox.some((i) => i.kind === 'noteFile.upload' && i.target?.id === decision.id && i.payload?.meetingId === M.id), JSON.stringify(outbox.map((i) => i.kind)));
  check(38, 'nothing reached the server yet', (await filesOn(decision.id, F.offline)) === 0);
  await shot(pg, 'g-offline-waiting');
  await inst.setOffline(false);
  const sent = await until(async () => ((await filesOn(decision.id, F.offline)) === 1 ? true : null), { timeout: 30000 });
  check(39, 'connection back: uploaded', !!sent);
  await sleep(3000);
  check(40, 'exactly once', (await filesOn(decision.id, F.offline)) === 1);
  const unmarked = await until(async () => ((await row.innerText()).includes(F.offline) && !(await row.innerText()).includes('Waiting to upload') ? true : null), { timeout: 10000 });
  check(41, 'the mark goes; the server’s file shows in its place', !!unmarked);
  const history = must(await api(omar, 'GET', `/meetings/${M.id}/history`), 'history');
  const entries = Array.isArray(history) ? history : (history.entries ?? history.items ?? []);
  check(42, 'History records the file added offline', entries.some((e) => e.action === 'file.added' && e.newValue?.filename === F.offline));
  await inst.close();
});

await browser.close();
await prisma.$disconnect();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
