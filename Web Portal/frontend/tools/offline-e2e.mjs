/* global process, console, fetch, setTimeout, Buffer, window, document, navigator, history, localStorage, indexedDB, caches, Blob, Event, EventTarget, PopStateEvent */
// The offline installed app (Task 17 of the offline-app plan), end to end in a real Chrome against a local server:
// install-mode, sign in and sync, reading with no connection, offline changes of every kind (task fields, status,
// checklist, comments, a photo, meeting notes, action items, attendance), still waiting after the tab is closed,
// sent exactly once when the connection is back (rows counted in the database), clashes (Keep mine / Keep theirs /
// Keep both), a flaky connection during sending, a refused change, the approval-board rule, online-only pages,
// sign-out wipe, a second person on the same device, the admin time limit, and a normal tab that keeps nothing.
//
// The same style as the web portal's other browser checks (drawer-e2e.mjs, chat-e2e.mjs, meetings-e2e.mjs in the
// audit tools): Playwright driving Chrome, the API for set-up and for "the other person", numbered PASS/FAIL lines.
//
//   node "Web Portal/frontend/tools/offline-e2e.mjs" --base http://localhost:4510 \
//        --db mysql://mico:mico@127.0.0.1:3316/offline_e2e [--engine MySQL] [--with-task16] [--headed] [--blocks C,E]
//
// - The server must serve the built website (WEB_ROOT) and the API on --base, on a database seeded with
//   `prisma/seed.ts` (demo people omar / sara / zara, project MICO). The demo password comes from the seed.
// - Installed mode: Chrome 158 ignores `Emulation.setEmulatedMedia` for display-mode (tried first, and reported),
//   so the page's matchMedia answers "(display-mode: standalone)" as true, the exact query lib/offline/mode.ts uses
//   (install-app.ts browserInstallWorld). Everything else is the real app.
// - "No connection" is Network.emulateNetworkConditions (Playwright's context.setOffline).
// - Checks that need the service worker's app shell (Task 16: a reload or a fresh open with no connection) print
//   SKIPPED-PENDING-16 unless --with-task16 is given.
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one (channel 'chrome').
// - Output (screens, the Chrome profile): OFFLINE_E2E_OUT, default C:/mico-dev/tmp/offline-e2e/out.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4510').replace(/\/+$/, '');
const DB_URL = arg('db', process.env.OFFLINE_E2E_DB || 'mysql://mico:mico@127.0.0.1:3316/offline_e2e');
const ENGINE = arg('engine', /3317/.test(DB_URL) ? 'MariaDB' : 'MySQL');
const WITH16 = flag('with-task16');
const OUT = path.resolve(process.env.OFFLINE_E2E_OUT || 'C:/mico-dev/tmp/offline-e2e/out', ENGINE.toLowerCase());
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);

// The demo accounts' password comes from the seed, never written here.
const SEED = path.resolve(here, '../../backend/prisma/seed.ts');
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(SEED, 'utf8'))[1];

// Rows are counted with SQL through the backend's own Prisma client.
const backendRequire = createRequire(path.resolve(here, '../../backend/package.json'));
const { PrismaClient } = backendRequire('@prisma/client');
const { PrismaMariaDb } = backendRequire('@prisma/adapter-mariadb'); // Prisma 7: a driver adapter (MariaDB and MySQL 8)
const prisma = new PrismaClient({ adapter: new PrismaMariaDb(DB_URL) });
const sql = (q, ...params) => prisma.$queryRawUnsafe(q, ...params);
const count = async (q, ...params) => Number((await sql(q, ...params))[0]?.n ?? 0);

// ─────────────────────────────────────────── checks ───────────────────────────────────────────
const results = [];
let pass = 0;
let fail = 0;
let skipped = 0;
const check = (n, name, ok, detail = '') => {
  if (ok) pass++;
  else fail++;
  results.push({ n, name, status: ok ? 'PASS' : 'FAIL', detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${n}. ${name}${detail && !ok ? ` — ${detail}` : detail ? ` (${detail})` : ''}`);
  return ok;
};
const pending16 = (n, name) => {
  skipped++;
  results.push({ n, name, status: 'SKIPPED-PENDING-16', detail: 'needs the service-worker app shell (Task 16)' });
  console.log(`SKIPPED-PENDING-16 ${n}. ${name}`);
};
/** A block of checks: an exception fails the check it was on and the ones after it in the block. */
// --blocks A,C,E: run only these blocks (A, the sign-in, always runs) — for working on one part.
const ONLY = arg('blocks', null)?.split(',').map((s) => s.trim().toUpperCase());
async function block(title, fn, rest = []) {
  const letter = title[0];
  if (ONLY && letter !== 'A' && !ONLY.includes(letter)) return;
  console.log(`\n── ${title}`);
  // Every block starts connected, with no harness routes left over from the one before.
  await context.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
  await context.setOffline(false).catch(() => {});
  // …and with no panel or dialog left open over the page.
  for (let i = 0; i < 2; i++) await page?.keyboard.press('Escape').catch(() => {});
  const done = new Set();
  const ck = (n, name, ok, detail) => {
    done.add(n);
    return check(n, name, ok, detail);
  };
  try {
    await fn(ck);
  } catch (e) {
    const msg = String(e?.message ?? e).split('\n')[0].slice(0, 300);
    console.log(`  harness error: ${msg}`);
    await page?.screenshot({ path: path.join(OUT, `error-${letter}.png`) }).catch(() => {});
    for (const [n, name] of rest) if (!done.has(n)) check(n, name, false, `not reached: ${msg}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, { timeout = 20000, every = 400 } = {}) {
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
const api = async (session, method, p, body) => {
  const r = await fetch(`${BASE}/api/v1${p}`, {
    method,
    headers: { authorization: `Bearer ${session.accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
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

// ─────────────────────────────────────────── set-up ───────────────────────────────────────────
const stamp = Date.now().toString(36);
const omar = await login('omar');
const sara = await login('sara');
const project = (await api(omar, 'GET', '/projects')).body.data.find((p) => p.code === 'MICO');
if (!project) throw new Error('No MICO project visible to omar — seed the database with prisma/seed.ts.');
const P = project.id;
const columns = must(await api(omar, 'GET', `/projects/${P}/columns`), 'columns').filter((c) => c.enabled !== false).sort((a, b) => a.position - b.position);
const colOf = (cat) => columns.find((c) => c.category === cat);
const TODO = colOf('TODO');
const INPROG = colOf('IN_PROGRESS');
const newTask = async (who, title, assignees, extra = {}) =>
  must(await api(who, 'POST', '/tasks', { title, projectId: P, columnId: TODO.id, assigneeIds: assignees.map((s) => s.user.id), ...extra }), `task ${title}`);

const T = {
  main: await newTask(omar, `Contoso pump check ${stamp}`, [omar]),
  mine: await newTask(omar, `Fabrikam valve ${stamp}`, [omar, sara]),
  theirs: await newTask(omar, `Northwind gauge ${stamp}`, [omar, sara]),
  flaky: await newTask(omar, `Acme flaky link ${stamp}`, [omar]),
  gone: await newTask(sara, `Contoso removed ${stamp}`, [sara]),
  approval: await newTask(omar, `Fabrikam sign-off ${stamp}`, [omar]),
  wipe: await newTask(omar, `Northwind wipe ${stamp}`, [omar]),
};
must(await api(omar, 'POST', `/tasks/${T.main.id}/checklist`, { text: 'Check seals' }), 'checklist');
must(await api(sara, 'POST', `/tasks/${T.main.id}/comments`, { body: `Sara says hi ${stamp}` }), 'comment');
await sql('UPDATE tasks SET needsApproval = 1 WHERE id = ?', T.approval.id);

const M = must(
  await api(omar, 'POST', '/meetings', { title: `Fabrikam site weekly ${stamp}`, projectId: P, startAt: new Date(Date.now() - 1800e3).toISOString(), attendees: [{ userId: sara.user.id, isOrganizer: true }] }),
  'meeting',
);
must(await api(omar, 'PUT', `/meetings/${M.id}`, { status: 'IN_PROGRESS' }), 'meeting started');
must(await api(sara, 'POST', `/meetings/${M.id}/notes`, { body: `Sara opening note ${stamp}`, format: 'PLAIN' }), 'sara note');
const omarNote = must(await api(omar, 'POST', `/meetings/${M.id}/notes`, { body: `Omar note ${stamp}`, format: 'PLAIN' }), 'omar note');
const AI = must(await api(omar, 'POST', `/meetings/${M.id}/action-items`, { description: `Order spare valve ${stamp}` }), 'action item');
const PRIVATE = must(await api(omar, 'POST', '/meetings', { title: `Contoso private review ${stamp}`, startAt: new Date(Date.now() + 86400e3).toISOString() }), 'private meeting');
const saraSeesPrivate = (await api(sara, 'GET', `/meetings/${PRIVATE.id}`)).status;
console.log(`${ENGINE} — tasks ${Object.values(T).map((t) => t.key).join(' ')}; meeting ${M.id}; stamp ${stamp}`);

// ─────────────────────────────────────────── the browser ───────────────────────────────────────────
const PROFILE = path.join(OUT, 'profile');
const context = await chromium.launchPersistentContext(PROFILE, { channel: 'chrome', headless: !flag('headed'), viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
// Installed mode: exactly the query mode.ts / install-app.ts ask (any of standalone, fullscreen, minimal-ui,
// window-controls-overlay; standalone is enough). Set before any of the app's scripts run.
await context.addInitScript(() => {
  localStorage.setItem('mico360.theme', 'light');
  const real = window.matchMedia.bind(window);
  window.matchMedia = (q) => {
    if (/display-mode:\s*standalone/.test(q)) {
      const mql = new EventTarget();
      return Object.assign(mql, { matches: true, media: q, onchange: null, addListener() {}, removeListener() {} });
    }
    return real(q);
  };
});
let page = context.pages()[0] ?? (await context.newPage());
const watch = (pg) => {
  pg.on('pageerror', (e) => console.log('  PAGE ERROR:', e.message.slice(0, 200)));
  return pg;
};
watch(page);
const shot = (name, pg = page) => pg.screenshot({ path: path.join(OUT, `${name}.png`) }).catch(() => {});
const offline = (on) => context.setOffline(on);
const bodyText = (pg = page) => pg.evaluate(() => document.body.innerText);
/** Go to a page inside the app without loading it again (what a tap on a link does). */
const spaGo = (to, pg = page) =>
  pg.evaluate((p) => {
    history.pushState({}, '', p);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, to);
const chip = (pg = page) => pg.locator('[data-offline-chip]').getAttribute('aria-label', { timeout: 3000 }).catch(() => null);

/** The names of the offline databases on this device. */
const offlineDbs = (pg = page) => pg.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).filter((n) => n?.startsWith('mico360-offline')));
/** One store of a person's offline database (never creates it). */
const idbRead = (userId, store, pg = page) =>
  pg.evaluate(
    async ({ name, store }) => {
      if (!(await indexedDB.databases()).some((d) => d.name === name)) return null;
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open(name);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      try {
        if (!db.objectStoreNames.contains(store)) return [];
        return await new Promise((res) => {
          const tx = db.transaction(store, 'readonly');
          const out = [];
          const c = tx.objectStore(store).openCursor();
          c.onsuccess = () => {
            const cur = c.result;
            if (!cur) return res(out);
            out.push({ key: cur.key, value: cur.value instanceof Blob ? `[blob ${cur.value.size}]` : cur.value?.blob instanceof Blob ? { ...cur.value, blob: `[blob ${cur.value.blob.size}]` } : cur.value });
            cur.continue();
          };
          c.onerror = () => res(out);
        });
      } finally {
        db.close();
      }
    },
    { name: `mico360-offline:${userId}`, store },
  );
const outbox = async (userId, pg = page) => ((await idbRead(userId, 'outbox', pg)) ?? []).map((r) => r.value);
const metaOf = async (userId, pg = page) => Object.fromEntries(((await idbRead(userId, 'meta', pg)) ?? []).map((r) => [r.key, r.value]));
const legacyQueue = (pg = page) => pg.evaluate(() => localStorage.getItem('mico360.syncQueue'));

async function signIn(who, pg = page) {
  await pg.goto(`${BASE}/login`);
  await pg.locator('#identifier').waitFor();
  await pg.fill('#identifier', who);
  await pg.fill('#password', PASSWORD);
  await pg.getByRole('button', { name: 'Sign in', exact: true }).click();
  await pg.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 });
}
const openPanel = async (pg = page) => {
  if (!(await pg.locator('[data-sync-panel]').isVisible().catch(() => false))) await pg.locator('[data-offline-chip]').click();
  const panel = pg.locator('[data-sync-panel]');
  await panel.waitFor({ timeout: 5000 });
  return panel;
};
const closePanel = async (pg = page) => {
  if (await pg.locator('[data-sync-panel]').isVisible().catch(() => false)) await pg.keyboard.press('Escape');
};
/** "Sync now" in the Sync panel, then wait for the snapshot to be read and the time to show. */
async function syncNow(pg = page, timeout = 30000) {
  const panel = await openPanel(pg);
  // A busy answer (the previous page's sync still being built on the server) is passing: the app asks again by
  // itself after the server's wait; the answer that counts is the one after it.
  const answered = pg.waitForResponse(async (r) => r.url().includes('/offline/snapshot') && !(r.status() === 429 && (await r.json().catch(() => ({})))?.error?.details?.busy === true), { timeout });
  await panel.getByRole('button', { name: 'Sync now' }).click();
  const r = await answered;
  await until(async () => /Last synced/.test(await panel.innerText()), { timeout: 30000 });
  await closePanel(pg);
  // The device copy is saved at most every 20 s, and at once when the page is hidden or closed (final review I6).
  await pg.evaluate(() => window.dispatchEvent(new Event('pagehide'))).catch(() => {});
  await sleep(1500);
  return r.status();
}
const drawer = (pg = page) => pg.getByRole('dialog', { name: /^Task / });
async function openTaskOnline(id, pg = page) {
  await pg.goto(`${BASE}/my-tasks?task=${id}`);
  await drawer(pg).waitFor({ timeout: 20000 });
}
async function openTaskSpa(id, pg = page) {
  await spaGo(`/my-tasks?task=${id}`, pg);
  await drawer(pg).waitFor({ timeout: 15000 });
}

/** Which board column a card sits in (the column whose header is nearest to its left). */
async function columnOf(key, pg = page) {
  const card = await pg.locator(`[aria-label^="${key}:"]`).first().boundingBox().catch(() => null);
  if (!card) return null;
  let best = null;
  for (const c of columns) {
    const h = await pg.getByRole('button', { name: `Collapse ${c.name}`, exact: true }).boundingBox().catch(() => null);
    // The collapse button sits at the right end of its column's header.
    if (h && h.x >= card.x + card.width / 2 && (!best || h.x < best.x)) best = { x: h.x, name: c.name };
  }
  return best?.name ?? null;
}
/** Drag a card (by mouse, as a person does) into another column. */
async function dragCard(key, columnName, pg = page) {
  const card = pg.locator(`[aria-label^="${key}:"]`).first();
  await card.scrollIntoViewIfNeeded();
  const from = await card.boundingBox();
  const head = await pg.getByRole('button', { name: `Collapse ${columnName}`, exact: true }).boundingBox();
  const to = { x: head.x - 90, y: head.y + 110 };
  await pg.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await pg.mouse.down();
  await pg.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2 + 12, { steps: 4 });
  for (let i = 1; i <= 15; i++) await pg.mouse.move(from.x + (to.x - from.x) * (i / 15), from.y + (to.y - from.y) * (i / 15), { steps: 3 });
  await sleep(300);
  await pg.mouse.up();
  await sleep(1200);
}
/** Whether the row showing `text` (its nearest block of up to a few levels) carries the given waiting words. */
const rowMarked = (text, words = /Waiting to (send|upload)/, pg = page) =>
  pg.evaluate(
    ({ text, src }) => {
      const re = new RegExp('^(' + src + ')$');
      // Every mark on the page; from each, up a few levels: does that block hold the row's text (and not much more)?
      const marks = [...document.querySelectorAll('body *')].filter((e) => e.children.length === 0 && re.test(e.textContent.trim()));
      return marks.some((m) => {
        let el = m;
        for (let i = 0; el && i < 7; i++, el = el.parentElement) if (el.textContent.includes(text)) return el.textContent.length < text.length + 600;
        return false;
      });
    },
    { text, src: words.source },
  );
const waitingMarks = (scope) => scope.locator('[data-offline-waiting]').count();
const tinyPng = (seed) => {
  // A 1×1 PNG with a few bytes after IEND that make every file different (the browser still reads the picture).
  const b = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  return Buffer.concat([b, Buffer.from(seed)]);
};

// ══════════════════════════════════════════ A. install mode, sign in, sync ══════════════════════════════════════════
let omarId = omar.user.id;
await block(
  'A. Installed mode, sign in, sync',
  async (ck) => {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'display-mode', value: 'standalone' }] }).catch(() => {});
    await page.goto(`${BASE}/login`);
    const native = await page.evaluate(() => window.matchMedia('(display-mode: browser)').matches);
    ck(1, 'installed mode: the app’s own check (matchMedia display-mode: standalone) says installed', await page.evaluate(() => window.matchMedia('(display-mode: standalone)').matches), native ? 'Emulation.setEmulatedMedia display-mode is ignored by this Chrome; matchMedia answered by the harness' : 'Emulation honoured');
    await page.locator('#identifier').waitFor();
    ck(2, 'the installed app’s sign-in has no “Keep me signed in” box', (await page.getByText('Keep me signed in').count()) === 0);
    const snapshots = [];
    page.on('request', (r) => r.url().includes('/offline/snapshot') && snapshots.push(Date.now()));
    const t0 = Date.now();
    const answers = [];
    page.on('response', async (r) => {
      if (!r.url().includes('/offline/snapshot')) return;
      const at = `${((Date.now() - t0) / 1000).toFixed(1)}s ${r.status()}${r.url().includes('page=') ? ' (page)' : ''}`;
      const why = r.status() === 429 ? await r.json().then((b) => ` ${b.error?.details?.busy ? 'busy' : b.error?.code ?? ''}`, () => '') : '';
      answers.push(at + why);
    });
    await signIn('omar');
    ck(3, 'signing in reaches the app, with the offline chip in the top bar', !!(await until(() => chip(), { timeout: 15000 })), String(await chip()));
    const dbs = await until(async () => ((await offlineDbs()).includes(`mico360-offline:${omarId}`) ? await offlineDbs() : null), { timeout: 15000 });
    ck(4, 'a database of omar’s own is made on the device (mico360-offline:<id>)', !!dbs, JSON.stringify(dbs));
    await until(async () => snapshots.length > 0, { timeout: 25000 });
    ck(5, 'the first sync runs by itself after signing in (snapshot read within 25 s)', snapshots.length > 0, `snapshot requests: ${snapshots.length}; chip "${await chip()}"`);
    // Warm the pages (their scripts load once, as a person would have opened them) before going offline.
    await openTaskOnline(T.main.id);
    await page.goto(`${BASE}/meetings/${M.id}`);
    await page.getByText(`Order spare valve ${stamp}`).first().waitFor({ timeout: 20000 });
    await page.goto(`${BASE}/board`);
    await page.getByText(T.main.title).first().waitFor({ timeout: 20000 });
    await page.goto(`${BASE}/settings`);
    await sleep(1500);
    await page.goto(`${BASE}/my-tasks`);
    await page.getByText(T.main.title).first().waitFor({ timeout: 20000 });
    // Task 16: the installed app's page asks the service worker for the whole app shell (mico360-app-<build>, its
    // completion marker written last). Going offline before it is complete would test nothing.
    const shell = await until(
      () =>
        page.evaluate(async () => {
          for (const name of await caches.keys()) {
            if (!name.startsWith('mico360-app-')) continue;
            if (await (await caches.open(name)).match('/__mico360-complete__')) return `${name}: ${(await (await caches.open(name)).keys()).length} files`;
          }
          return null;
        }),
      { timeout: 60000, every: 1000 },
    );
    ck(93, 'the installed app keeps the whole app shell (mico360-app-<build> complete) after one online open', !!shell, String(shell));
    const status = await syncNow(page, 45000); // check 6: a busy answer first can mean a 15–30 s wait (final re-review)
    ck(6, '“Sync now” in the Sync panel reads the snapshot; the chip then says “Last synced <time>”', status === 200 && /Last synced \d/.test((await chip()) ?? ''), `${status} / ${await chip()} — snapshot answers since sign-in: ${answers.join(', ')}`);
    const meta = await metaOf(omarId);
    ck(7, 'the device keeps the sync time, cursor and sync token', !!meta.lastSyncAt && !!meta.cursor && !!meta.syncToken, Object.keys(meta).join(','));
    const copy = JSON.stringify((await idbRead(omarId, 'queries')) ?? []);
    ck(8, 'the saved copy holds omar’s task, its checklist and comment, the meeting and its note', [T.main.title, 'Check seals', `Sara says hi ${stamp}`, M.title, `Sara opening note ${stamp}`].every((s) => copy.includes(s)), `copy ${copy.length} chars`);
    ck(9, 'meta: the server check time and the admin limit (7 days) are on the device', !!meta.lastServerCheckAt && meta.maxDays === 7, `maxDays ${meta.maxDays}`);
    // 12 Dec 2026: the Dashboard's badge says the device is safe to take on site, with the last sync time.
    await page.goto(`${BASE}/dashboard`);
    const readyBadge = await until(async () => {
      const t = await page.locator('[data-offline-ready]').first().innerText({ timeout: 1000 }).catch(() => null);
      return t && /^Offline ready · synced \d/.test(t.trim()) ? t.trim() : null;
    }, { timeout: 20000 });
    ck(105, 'the Dashboard shows “Offline ready · synced <time>” after a sync', !!readyBadge, String(readyBadge ?? (await page.locator('[data-offline-ready]').first().innerText().catch(() => 'no badge'))));
  },
  [
    [1, 'installed mode'], [2, 'no Keep me signed in'], [3, 'sign in'], [4, 'own database'], [5, 'first sync by itself'],
    [93, 'app shell'], [6, 'Sync now'], [7, 'meta kept'], [8, 'copy holds data'], [9, 'limit meta'], [105, 'dashboard Offline ready'],
  ],
);

// ══════════════════════════════════════════ B. reading with no connection ══════════════════════════════════════════
await block(
  'B. Reading offline',
  async (ck) => {
    await offline(true);
    await sleep(800);
    ck(10, 'no connection: the chip says “Offline · last synced <time>”', /Offline · last synced \d/.test((await until(async () => ((await chip()) ?? '').includes('Offline') && chip(), { timeout: 8000 })) || ''), String(await chip()));
    await spaGo('/my-tasks');
    ck(11, 'My Tasks lists omar’s task with no connection', !!(await page.getByText(T.main.title).first().waitFor({ timeout: 10000 }).then(() => true, () => false)));
    await openTaskSpa(T.main.id);
    const d = await drawer().innerText();
    ck(12, 'the task opens with no connection: its checklist and comments are there', d.includes('Check seals') && d.includes(`Sara says hi ${stamp}`), d.slice(0, 200));
    // The Assigned part: the avatar's initials, then the name (Unassigned when nobody).
    const assigned = d.match(/Assigned\n+((?:[A-Z]{1,3}\n+)?[^\n]*)/)?.[1]?.replace(/\n+/g, ' ') ?? '';
    ck(97, 'the task opens with no connection showing its assignee (Omar Ahmed), before any change', /Omar Ahmed/.test(assigned), `Assigned: "${assigned}"`);
    await page.keyboard.press('Escape');
    await spaGo(`/meetings/${M.id}`);
    const seen = await until(async () => {
      const t = await bodyText();
      return t.includes(`Sara opening note ${stamp}`) && t.includes(`Order spare valve ${stamp}`) && t;
    }, { timeout: 12000 });
    ck(13, 'the meeting opens with no connection: notes and action items are there', !!seen);
    const people = String(seen || await bodyText());
    ck(98, 'the meeting opens with no connection showing its people (Sara Ahmed), organizer and note authors', /Sara Ahmed/.test(people) && !/Nobody yet/.test(people) && !/Organizer: —/.test(people) && !/Someone/.test(people), ['Nobody yet', 'Organizer: —', 'Someone'].filter((w) => people.includes(w)).join(' / '));
    await spaGo('/board');
    ck(14, 'the board shows the project’s tasks with no connection', !!(await page.getByText(T.main.title).first().waitFor({ timeout: 10000 }).then(() => true, () => false)));
    await shot('b-board-offline');
    if (!WITH16) {
      pending16(15, 'reload with no connection: My Tasks shows the synced tasks');
      pending16(16, 'reload with no connection: the task opens with checklist and comments');
      pending16(17, 'reload with no connection: the meeting shows its notes and action items');
      pending16(18, 'reload with no connection: the board shows the project’s tasks');
    } else {
      const reloaded = async (to, text) => {
        await page.goto(`${BASE}${to}`).catch(() => {});
        return page.getByText(text).first().waitFor({ timeout: 15000 }).then(() => true, () => false);
      };
      ck(15, 'reload with no connection: My Tasks shows the synced tasks', await reloaded('/my-tasks', T.main.title));
      ck(16, 'reload with no connection: the task opens with checklist and comments', await reloaded(`/my-tasks?task=${T.main.id}`, 'Check seals'));
      ck(17, 'reload with no connection: the meeting shows its notes and action items', await reloaded(`/meetings/${M.id}`, `Order spare valve ${stamp}`));
      const boardOk = await reloaded('/board', T.main.title);
      ck(18, 'reload with no connection: the board shows the project’s tasks', boardOk, boardOk ? '' : ((await bodyText()).match(/Couldn.t load the board[^\n]*/)?.[0] ?? (await bodyText()).slice(0, 120)));
    }
  },
  [[10, 'offline chip'], [11, 'My Tasks offline'], [12, 'task offline'], [97, 'assignee offline'], [13, 'meeting offline'], [98, 'meeting people'], [14, 'board offline']],
);

// ══════════════════════════════════════════ C. changes with no connection ══════════════════════════════════════════
const OFF = {
  title: `Contoso pump check ${stamp} (offline)`,
  item: `Offline seal check ${stamp}`,
  comment: `Offline comment ${stamp}`,
  photo: `offline-photo-${stamp}.png`,
  note: `Offline note ${stamp}`,
  action: `Offline action ${stamp}`,
};
/** What block C managed to change offline (the status and attendance need controls the page may not offer). */
const MADE = { move: false, attend: false };
await block(
  'C. Changes made offline',
  async (ck) => {
    await offline(true);
    await spaGo('/my-tasks');
    await openTaskSpa(T.main.id);
    const d = drawer();
    // Title
    await d.getByRole('button', { name: 'Edit title' }).click();
    await d.getByRole('textbox', { name: 'Title' }).fill(OFF.title);
    const titleAt = Date.now();
    await d.getByRole('textbox', { name: 'Title' }).press('Enter');
    // Final test (19 Dec 2026): read until it shows (up to 3 s) and say how long it took, instead of one read after a fixed
    // 800 ms — the change is shown only once it is kept on this device (IndexedDB), which a busy machine can make slower.
    const titleShown = await until(async () => {
      const text = await d.innerText();
      return text.includes(OFF.title) && /Waiting to send/.test(text);
    }, { timeout: 3000, every: 100 });
    const titleMs = Date.now() - titleAt;
    ck(19, `title changed offline: shown at once and marked “Waiting to send” (${titleMs} ms)`, !!titleShown, `not both shown after ${titleMs} ms`);
    // Priority and status
    await d.getByRole('combobox', { name: 'Priority' }).selectOption('URGENT');
    await sleep(500);
    ck(20, 'priority changed offline stays as chosen', (await d.getByRole('combobox', { name: 'Priority' }).inputValue()) === 'URGENT');
    // The panel's Status box (task.move from the panel). Offline it should still be a choice of the project's statuses.
    const statusBox = await d.getByRole('combobox', { name: 'Status' }).count();
    let statusValue = '';
    ck(94, 'the task panel still offers its Status choices offline', statusBox === 1, statusBox ? '' : `Status shows as plain text: "${(await d.innerText()).match(/Status\n[^\n]*/)?.[0]?.replace('\n', ': ')}" — no select`);
    if (statusBox) {
      await d.getByRole('combobox', { name: 'Status' }).selectOption({ label: INPROG.name });
      await sleep(800);
      statusValue = await d.getByRole('combobox', { name: 'Status' }).inputValue().catch(() => '');
    }
    const assignedLine = (await d.innerText()).match(/Assigned\n+([^\n]*)/)?.[1] ?? '';
    ck(95, 'the task panel shows its assignee offline (Omar Ahmed)', /Omar Ahmed/.test(await d.innerText()) && !/Unassigned/.test(assignedLine), `Assigned: "${assignedLine}"`);
    // Checklist: add and tick
    await d.getByRole('textbox', { name: /^Add an item to/ }).first().fill(OFF.item);
    await d.getByRole('button', { name: 'Add item' }).first().click();
    await sleep(600);
    await d.getByRole('checkbox', { name: /Check seals/ }).first().check({ force: true }).catch(async () => d.getByText('Check seals').first().click());
    await sleep(600);
    ck(99, 'the new checklist item is marked “Waiting to send”', await rowMarked(OFF.item));
    ck(21, 'checklist item added and another ticked offline', (await d.innerText()).includes(OFF.item) && (await d.getByRole('checkbox', { name: /Check seals/ }).first().isChecked().catch(() => false)));
    // Comment
    await d.getByRole('textbox', { name: 'Add a comment' }).fill(OFF.comment);
    await d.getByRole('button', { name: 'Comment', exact: true }).click();
    await sleep(800);
    const ctext = await d.innerText();
    ck(22, 'comment added offline: shown as mine, the comment itself marked “Waiting to send”', ctext.includes(OFF.comment) && (await rowMarked(OFF.comment)));
    // Photo
    await d.locator('input[type=file][aria-label="Attach files"]').setInputFiles({ name: OFF.photo, mimeType: 'image/png', buffer: tinyPng(`main-${stamp}`) });
    await until(async () => (await d.innerText()).includes(OFF.photo), { timeout: 8000 });
    // It shows first as an upload in progress (0%), then in the file list with its mark: wait for the mark.
    const photoMarked = !!(await until(() => rowMarked(OFF.photo, /Waiting to upload/), { timeout: 8000 }));
    const ptext = await d.innerText();
    const near = await page.evaluate((name) => [...document.querySelectorAll('body *')].filter((e) => e.children.length === 0 && e.textContent.includes(name)).map((h) => { let el = h; for (let i = 0; i < 4 && el.parentElement; i++) el = el.parentElement; return `${h.tagName}: ${el.textContent.slice(0, 160)}`; }), OFF.photo);
    ck(23, 'photo attached offline: listed at once, marked “Waiting to upload”', ptext.includes(OFF.photo) && photoMarked, photoMarked ? '' : JSON.stringify(near));
    ck(24, 'the panel marks the waiting parts (data-offline-waiting)', (await waitingMarks(d)) >= 1, `${await waitingMarks(d)} marks`);
    await shot('c-task-offline');
    await page.keyboard.press('Escape');

    // Meeting: note, action item add + status, attendance
    await spaGo(`/meetings/${M.id}`);
    await page.getByText(`Order spare valve ${stamp}`).first().waitFor({ timeout: 10000 });
    const composer = page.getByRole('textbox', { name: 'New note' }).or(page.locator('[contenteditable=true][aria-label="New note"]')).first();
    await composer.click();
    await page.keyboard.type(OFF.note);
    await page.getByRole('button', { name: 'Add note' }).click();
    await sleep(800);
    ck(25, 'meeting note added offline: shown, marked “Waiting to send”', (await bodyText()).includes(OFF.note) && (await rowMarked(OFF.note)));
    await page.getByRole('textbox', { name: 'New action item' }).fill(OFF.action);
    await page.getByRole('textbox', { name: 'New action item' }).press('Enter');
    await sleep(800);
    if (!(await bodyText()).includes(OFF.action)) {
      // Enter didn't add it: the form's own Add button (the one after the field).
      await page.getByRole('textbox', { name: 'New action item' }).locator('xpath=following::button[normalize-space()="Add"][1]').click();
      await sleep(800);
    }
    ck(26, 'action item added offline is shown, marked “Waiting to send”', (await bodyText()).includes(OFF.action) && (await rowMarked(OFF.action)));
    await page.getByRole('button', { name: `Status for Order spare valve ${stamp}: Open` }).click();
    await page.getByRole('option', { name: 'Completed' }).or(page.getByRole('menuitemradio', { name: 'Completed' })).first().click();
    await sleep(800);
    ck(27, 'an action item’s status changed offline stays changed, marked “Waiting to send”', (await page.getByRole('button', { name: new RegExp(`^Status for Order spare valve ${stamp}: Completed`) }).count()) === 1 && (await rowMarked(`Order spare valve ${stamp}`)));
    const attendanceBox = page.getByRole('button', { name: /^Attendance for Sara Ahmed/ });
    let attended = false;
    if (await attendanceBox.count()) {
      attended = true;
      await attendanceBox.click();
      await page.getByRole('option', { name: 'Present' }).or(page.getByRole('menuitemradio', { name: 'Present' })).first().click();
      await sleep(800);
      ck(28, 'attendance recorded offline (Sara: Present) stays recorded', (await page.getByRole('button', { name: /^Attendance for Sara Ahmed: Present/ }).count()) === 1);
    } else ck(28, 'attendance recorded offline (Sara: Present) stays recorded', false, 'no attendance control: the offline meeting page lists nobody under People');
    await shot('c-meeting-offline', page);
    let boardNote = '';
    if (!statusBox) {
      // Status from the board instead: drag the card to In Progress.
      await spaGo('/board');
      const onBoard = await page.locator(`[aria-label^="${T.main.key}:"]`).first().waitFor({ timeout: 10000 }).then(() => true, () => false);
      if (onBoard) {
        await dragCard(T.main.key, INPROG.name);
        await shot('c-board-move');
      } else {
        boardNote = (await bodyText()).match(/Couldn.t load the board[^\n]*/)?.[0] ?? 'card not on the board';
        await shot('c-board-offline');
      }
    }
    ck(96, 'status changed offline (the panel, else a board drag to In Progress)', statusBox ? statusValue === INPROG.id : !boardNote && (await columnOf(T.main.key)) === INPROG.name, boardNote || String(statusBox ? `panel: ${statusValue}` : await columnOf(T.main.key)));

    const items = await outbox(omarId);
    const kinds = new Set(items.map((i) => i.kind));
    MADE.move = !!(statusBox || !boardNote);
    MADE.attend = attended;
    // Every kind of change this block could make (a status move and attendance only when the page offered them: 94/96, 28).
    const want = ['task.update', ...(statusBox || !boardNote ? ['task.move'] : []), 'checklist.add', 'checklist.update', 'comment.add', 'file.upload', 'note.add', 'actionItem.add', 'actionItem.update', ...(attended ? ['attendance.set'] : [])];
    ck(29, 'every change waits in the outbox on the device (one entry per kind, all pending)', want.every((k) => kinds.has(k)) && items.every((i) => i.state === 'pending'), `${items.length} items: ${[...kinds].join(', ')}; missing ${want.filter((k) => !kinds.has(k)).join(',') || 'none'}`);
    ck(30, 'the photo itself waits on the device (blobs store)', ((await idbRead(omarId, 'blobs')) ?? []).length >= 1);
    const label = (await chip()) ?? '';
    ck(31, `the chip counts what is waiting (“${items.length} waiting to send”)`, label.includes(`${items.length} waiting to send`), label);
    const panel = await openPanel();
    // The panel reads the outbox a moment after it opens: wait for its list.
    const ptxt = (await until(async () => { const t = await panel.innerText(); return /Waiting to send/i.test(t) && t.includes(T.main.key) && t; }, { timeout: 8000 })) || (await panel.innerText());
    ck(32, 'the Sync panel lists them under “Waiting to send”, saying what and where', /Waiting to send/i.test(ptxt) && ptxt.includes(T.main.key), ptxt.slice(0, 300));
    await shot('c-sync-panel');
    await closePanel();
    const row = (await sql('SELECT title, priority FROM tasks WHERE id = ?', T.main.id))[0];
    const nothing = row.title === T.main.title && (await count('SELECT COUNT(*) n FROM task_comments WHERE body = ?', OFF.comment)) === 0 && (await count('SELECT COUNT(*) n FROM meeting_notes WHERE body LIKE ?', `%${OFF.note}%`)) === 0;
    ck(33, 'nothing reached the server while offline (database unchanged)', nothing, JSON.stringify(row));
  },
  [[19, 'title'], [20, 'priority'], [94, 'status box'], [99, 'checklist mark'], [95, 'assignee shown'], [96, 'status moved'], [21, 'checklist'], [22, 'comment'], [23, 'photo'], [24, 'marks'], [25, 'note'], [26, 'action add'], [27, 'action status'], [28, 'attendance'], [29, 'outbox'], [30, 'blob'], [31, 'chip count'], [32, 'panel'], [33, 'server unchanged']],
);

// ══════════════════════════════════════════ D. close the tab, open again ══════════════════════════════════════════
let waitingBefore = 0;
await block(
  'D. Closed and opened again',
  async (ck) => {
    waitingBefore = (await outbox(omarId)).length;
    await page.close();
    // Opened again with the server out of reach (the API refused at the network), while Task 16's app shell is not
    // in this build: the page itself loads, every API call fails as with no signal.
    await offline(false);
    await context.route('**/api/**', (r) => r.abort('internetdisconnected'));
    await context.route('**/socket.io/**', (r) => r.abort('internetdisconnected'));
    page = watch(await context.newPage());
    await page.goto(`${BASE}/my-tasks?task=${T.main.id}`);
    await drawer().waitFor({ timeout: 20000 });
    const d = await until(async () => {
      const t = await drawer().innerText();
      return t.includes(OFF.title) && t;
    }, { timeout: 15000 });
    ck(34, 'opened again (server unreachable): the task shows my offline title, still “Waiting to send”', !!d && /Waiting to send/.test(d), String(d).slice(0, 160));
    const items = await outbox(omarId);
    ck(35, 'nothing was lost or sent: the same changes still wait', items.length === waitingBefore && items.every((i) => i.state === 'pending' || i.state === 'sending'), `${items.length} of ${waitingBefore}: ${items.map((i) => `${i.kind}=${i.state}${i.lastError ? ` (${i.lastError})` : ''}`).join(', ')}`);
    const reopenedChip = await until(async () => { const c = (await chip()) ?? ''; return c.includes('waiting to send') && c; }, { timeout: 15000 });
    ck(36, 'the chip still counts them (server unreachable)', String(reopenedChip).includes(`${waitingBefore} waiting to send`), String(await chip()));
    await context.unroute('**/api/**');
    await context.unroute('**/socket.io/**');
    if (!WITH16) pending16(37, 'tab closed and opened again with no connection at all: the app opens, the changes still wait');
    else {
      await offline(true);
      await page.close();
      page = watch(await context.newPage());
      await page.goto(`${BASE}/my-tasks?task=${T.main.id}`).catch(() => {});
      const opened = await drawer().waitFor({ timeout: 20000 }).then(async () => (await drawer().innerText()).includes(OFF.title), () => false);
      ck(37, 'tab closed and opened again with no connection at all: the app opens and shows my waiting change', opened && (await outbox(omarId)).length === waitingBefore);
      const offChip = await until(async () => { const c = (await chip()) ?? ''; return c.includes('waiting to send') && c; }, { timeout: 15000 });
      ck(100, 'opened with no connection: the chip counts the waiting changes', String(offChip).includes(`${waitingBefore} waiting to send`), String(await chip()));
      await page.keyboard.press('Escape');
      // Task 18 (found on Android): an offline open's refetches fail through their retries (~7 s) into errors; the
      // pages then said "Couldn't load" and those queries left the saved copy. Open offline twice, wait past the
      // retries each time, and compare the copy.
      const copyKeys = async () => new Set(((await idbRead(omarId, 'queries')) ?? []).flatMap((r) => (r.value?.state?.queries ?? []).map((q) => JSON.stringify(q.queryKey))));
      const listsOffline = async () => {
        await page.getByText(OFF.title).first().waitFor({ timeout: 15000 }).catch(() => {});
        await sleep(10000);
        const txt = await bodyText();
        return { ok: txt.includes(OFF.title) && !/Couldn.t load your tasks/.test(txt), why: txt.match(/Couldn.t load[^\n]*/)?.[0] ?? '' };
      };
      // The copy must be older than the 30 s a read stays fresh (as on any later open): only then do the pages ask
      // again on opening — the refetch that failed into an error on the phone.
      await sleep(35000);
      await page.goto(`${BASE}/my-tasks`).catch(() => {});
      const keysA = await copyKeys();
      const first = await listsOffline();
      ck(102, 'opened offline, 10 s later: My Tasks still lists the tasks (no “Couldn’t load your tasks”)', first.ok, first.why);
      const keysB = await copyKeys();
      const lost = [...keysA].filter((k) => !keysB.has(k));
      ck(103, 'the saved copy keeps everything it had across an offline open (nothing dropped)', keysA.size > 0 && lost.length === 0, `${keysA.size} keys before, ${keysB.size} after${lost.length ? `; dropped: ${lost.slice(0, 8).join(' ')}` : ''}`);
      await page.goto(`${BASE}/my-tasks`).catch(() => {});
      const second = await listsOffline();
      ck(104, 'opened offline a second time: My Tasks still lists the tasks from the copy', second.ok, second.why);
      await page.goto(`${BASE}/my-tasks`).catch(() => {});
      await offline(false);
    }
  },
  [[34, 'reopen shows waiting'], [35, 'outbox kept'], [36, 'chip kept'], ...(WITH16 ? [[102, 'My Tasks offline after 10 s'], [103, 'copy kept across an offline open'], [104, 'second offline open']] : [])],
);

// ══════════════════════════════════════════ E. back online: sent exactly once ══════════════════════════════════════════
await block(
  'E. Back online: each change reaches the server once',
  async (ck) => {
    // The connection comes back (an 'online' event, as the browser sends it).
    await offline(true);
    await sleep(500);
    await offline(false);
    const drained = await until(async () => (await outbox(omarId)).length === 0, { timeout: 60000 });
    ck(38, 'back online: the outbox empties by itself', !!drained, JSON.stringify((await outbox(omarId)).map((i) => `${i.kind}:${i.state}:${i.lastError ?? ''}`)));
    const t = (await sql('SELECT title, priority, columnId FROM tasks WHERE id = ?', T.main.id))[0];
    ck(39, 'task: title, priority and status are the offline ones', t.title === OFF.title && t.priority === 'URGENT' && t.columnId === INPROG.id, `${MADE.move ? '' : 'the status could not be changed offline (94, 96); '}${JSON.stringify(t)}`);
    ck(40, 'comment: exactly one row', (await count('SELECT COUNT(*) n FROM task_comments WHERE body = ? AND deletedAt IS NULL', OFF.comment)) === 1);
    ck(41, 'checklist: the new item once, and “Check seals” ticked', (await count('SELECT COUNT(*) n FROM task_checklists WHERE taskId = ? AND text = ? AND deletedAt IS NULL', T.main.id, OFF.item)) === 1 && (await count('SELECT COUNT(*) n FROM task_checklists WHERE taskId = ? AND text = ? AND done = 1', T.main.id, 'Check seals')) === 1);
    ck(42, 'photo: uploaded exactly once', (await count('SELECT COUNT(*) n FROM task_attachments WHERE taskId = ? AND filename = ?', T.main.id, OFF.photo)) === 1);
    ck(43, 'meeting note: exactly one row', (await count('SELECT COUNT(*) n FROM meeting_notes WHERE meetingId = ? AND body LIKE ? AND deletedAt IS NULL', M.id, `%${OFF.note}%`)) === 1);
    ck(44, 'action item: the new one once; the old one Completed', (await count('SELECT COUNT(*) n FROM action_items WHERE meetingId = ? AND description = ?', M.id, OFF.action)) === 1 && (await count("SELECT COUNT(*) n FROM action_items WHERE id = ? AND status = 'COMPLETED'", AI.id)) === 1);
    ck(45, 'attendance: Sara is Present', (await count("SELECT COUNT(*) n FROM meeting_attendees WHERE meetingId = ? AND userId = ? AND attendance = 'PRESENT'", M.id, sara.user.id)) === 1, MADE.attend ? '' : 'attendance could not be recorded offline (28)');
    const offlineLines = await count('SELECT COUNT(*) n FROM task_activity WHERE taskId = ? AND sentAt IS NOT NULL', T.main.id);
    ck(46, 'history records the changes as made offline (sentAt kept)', offlineLines >= 1, `${offlineLines} lines with sentAt`);
    ck(47, 'the photo’s copy on the device is removed once uploaded', ((await idbRead(omarId, 'blobs')) ?? []).length === 0);
    const panel = await openPanel();
    const ptxt = await panel.innerText();
    ck(48, 'the Sync panel shows them under “Sent recently”; nothing waits', /Sent recently/i.test(ptxt) && !/Waiting to send/i.test(ptxt), ptxt.slice(0, 200));
    await closePanel();
    const label = (await chip()) ?? '';
    ck(49, 'the chip no longer counts anything waiting', !/waiting|review/.test(label), label);
    await shot('e-sent');
  },
  [[38, 'drained'], [39, 'task row'], [40, 'comment once'], [41, 'checklist once'], [42, 'photo once'], [43, 'note once'], [44, 'action items'], [45, 'attendance'], [46, 'history offline'], [47, 'blob removed'], [48, 'sent recently'], [49, 'chip clear']],
);

// ══════════════════════════════════════════ F. a flaky connection while sending ══════════════════════════════════════════
const FL = { comment: `Flaky comment ${stamp}`, photo: `flaky-photo-${stamp}.png`, title: `Acme flaky link ${stamp} (offline)` };
await block(
  'F. Flaky connection: answers lost mid-send, sent again, never twice',
  async (ck) => {
    await offline(true);
    await spaGo('/my-tasks');
    await openTaskSpa(T.flaky.id);
    const d = drawer();
    await d.getByRole('button', { name: 'Edit title' }).click();
    await d.getByRole('textbox', { name: 'Title' }).fill(FL.title);
    await d.getByRole('textbox', { name: 'Title' }).press('Enter');
    await sleep(500);
    await d.getByRole('textbox', { name: 'Add a comment' }).fill(FL.comment);
    await d.getByRole('button', { name: 'Comment', exact: true }).click();
    await sleep(500);
    await d.locator('input[type=file][aria-label="Attach files"]').setInputFiles({ name: FL.photo, mimeType: 'image/png', buffer: tinyPng(`flaky-${stamp}`) });
    await sleep(800);
    await page.keyboard.press('Escape');
    ck(50, 'three changes wait (title, comment, photo)', (await outbox(omarId)).length === 3, String((await outbox(omarId)).length));
    // The first send of each reaches the server, then the connection drops before the answer comes back.
    const timers = [];
    const lost = new Set();
    const replays = [];
    const cut = async (route) => {
      const req = route.request();
      const kind = req.method() === 'PUT' ? 'title' : req.url().includes('/comments') ? 'comment' : 'photo';
      if (lost.has(kind)) {
        const res = await route.fetch();
        if (res.headers()['idempotent-replay'] === 'true' || res.status() === 200) replays.push(`${kind}:${res.status()}`);
        return route.fulfill({ response: res });
      }
      lost.add(kind);
      await route.fetch(); // the server does it…
      await offline(true); // …and the signal goes
      await route.abort('internetdisconnected');
      timers.push(sleep(1500).then(() => offline(false))); // …and comes back
    };
    await context.route(`**/api/v1/tasks/${T.flaky.id}`, (r) => (r.request().method() === 'PUT' ? cut(r) : r.fallback()));
    await context.route(`**/api/v1/tasks/${T.flaky.id}/comments`, (r) => (r.request().method() === 'POST' ? cut(r) : r.fallback()));
    await context.route(`**/api/v1/tasks/${T.flaky.id}/attachments`, (r) => (r.request().method() === 'POST' ? cut(r) : r.fallback()));
    await offline(false);
    // Each lost answer cuts the line again; keep bringing it back until all three are through.
    const drained = await until(async () => {
      if ((await outbox(omarId)).length === 0) return true;
      await offline(true);
      await sleep(300);
      await offline(false);
      return false;
    }, { timeout: 90000, every: 2500 });
    await Promise.all(timers);
    await context.unroute(`**/api/v1/tasks/${T.flaky.id}`);
    await context.unroute(`**/api/v1/tasks/${T.flaky.id}/comments`);
    await context.unroute(`**/api/v1/tasks/${T.flaky.id}/attachments`);
    ck(51, 'every first answer was lost on the way (the server did the work, the app never heard)', lost.size === 3, [...lost].join(','));
    ck(52, 'after the drops the outbox empties', !!drained, JSON.stringify((await outbox(omarId)).map((i) => `${i.kind}:${i.state}`)));
    ck(53, 'the resends were answered from the first time (same Idempotency-Key / client id)', replays.length >= 3, replays.join(', '));
    ck(54, 'the comment is on the server once', (await count('SELECT COUNT(*) n FROM task_comments WHERE body = ? AND deletedAt IS NULL', FL.comment)) === 1);
    ck(55, 'the offline photo is uploaded exactly once after the flaky toggle', (await count('SELECT COUNT(*) n FROM task_attachments WHERE taskId = ? AND filename = ?', T.flaky.id, FL.photo)) === 1);
    ck(56, 'the title change is applied once (one history line for it)', (await count("SELECT COUNT(*) n FROM task_activity WHERE taskId = ? AND action = 'UPDATED'", T.flaky.id)) === 1 && (await sql('SELECT title FROM tasks WHERE id = ?', T.flaky.id))[0].title === FL.title);
  },
  [[50, 'queued'], [51, 'answers lost'], [52, 'drained'], [53, 'replayed'], [54, 'comment once'], [55, 'photo once'], [56, 'title once']],
);

// ══════════════════════════════════════════ G. clashes ══════════════════════════════════════════
await block(
  'G. Clashes: Keep mine, Keep theirs, Keep both',
  async (ck) => {
    await offline(true);
    const editTitle = async (id, title) => {
      await spaGo('/my-tasks');
      await openTaskSpa(id);
      const d = drawer();
      await d.getByRole('button', { name: 'Edit title' }).click();
      await d.getByRole('textbox', { name: 'Title' }).fill(title);
      await d.getByRole('textbox', { name: 'Title' }).press('Enter');
      await sleep(600);
      await page.keyboard.press('Escape');
    };
    await editTitle(T.mine.id, `Mine ${stamp} A`);
    await editTitle(T.theirs.id, `Mine ${stamp} B`);
    // The note: omar edits his own note offline.
    await spaGo(`/meetings/${M.id}`);
    await page.getByText(`Omar note ${stamp}`).first().waitFor({ timeout: 10000 });
    const noteRow = page.locator('li, article, [data-note-id]').filter({ hasText: `Omar note ${stamp}` }).last();
    await noteRow.getByRole('button', { name: 'Edit note' }).click();
    const editor = page.locator('[contenteditable=true]').filter({ hasText: `Omar note ${stamp}` }).first();
    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' (mine)');
    await page.getByRole('button', { name: /^Save/ }).first().click();
    await sleep(800);
    const queued = (await outbox(omarId)).map((i) => i.kind);
    ck(57, 'three edits wait offline (two titles, one note)', queued.filter((k) => k === 'task.update').length === 2 && queued.includes('note.edit'), queued.join(','));
    // Meanwhile Sara changes the same things online.
    const s1 = await api(sara, 'PUT', `/tasks/${T.mine.id}`, { title: `Theirs ${stamp} A` });
    const s2 = await api(sara, 'PUT', `/tasks/${T.theirs.id}`, { title: `Theirs ${stamp} B` });
    const s3 = await api(sara, 'PATCH', `/meetings/${M.id}/notes/${omarNote.id}`, { body: `Omar note ${stamp} (theirs)`, format: 'PLAIN' });
    ck(58, 'Sara’s changes to the same fields are saved online (her own token)', [s1, s2, s3].every((r) => r.status === 200), [s1, s2, s3].map((r) => `${r.status}${r.status >= 300 ? ` ${JSON.stringify(r.body).slice(0, 120)}` : ''}`).join(' '));
    await offline(false);
    const reviewed = await until(async () => /3 need your review/.test((await chip()) ?? ''), { timeout: 45000 });
    ck(59, 'back online: all three come back for review (“3 need your review”)', !!reviewed, String(await chip()));
    const panel = await openPanel();
    // The panel reads the outbox a moment after it opens: wait for its list.
    const ptxt = (await until(async () => { const t = await panel.innerText(); return /Needs your review/i.test(t) && t.includes(`Mine ${stamp} A`) && t; }, { timeout: 8000 })) || (await panel.innerText());
    await shot('g-review');
    ck(60, 'each shows the field, Yours and Theirs, and “Changed by Sara Ahmed”', /Needs your review/i.test(ptxt) && ptxt.includes(`Mine ${stamp} A`) && ptxt.includes(`Theirs ${stamp} A`) && /Changed by Sara Ahmed/.test(ptxt), ptxt.slice(0, 400));
    const entry = (text) => panel.locator('li').filter({ hasText: text }).first();
    await entry(`Mine ${stamp} A`).getByRole('button', { name: 'Keep mine' }).click();
    await sleep(1500);
    await entry(`Mine ${stamp} B`).getByRole('button', { name: 'Keep theirs' }).click();
    await sleep(1500);
    await entry('(mine)').getByRole('button', { name: 'Keep both' }).click();
    const settled = await until(async () => (await outbox(omarId)).length === 0, { timeout: 45000 });
    ck(61, 'after the choices nothing is left waiting or held', !!settled, JSON.stringify((await outbox(omarId)).map((i) => `${i.kind}:${i.state}`)));
    ck(62, 'Keep mine: the server has my title', (await sql('SELECT title FROM tasks WHERE id = ?', T.mine.id))[0].title === `Mine ${stamp} A`);
    ck(63, 'Keep theirs: the server keeps Sara’s title, mine is dropped', (await sql('SELECT title FROM tasks WHERE id = ?', T.theirs.id))[0].title === `Theirs ${stamp} B`);
    const notes = (await sql('SELECT body FROM meeting_notes WHERE meetingId = ? AND deletedAt IS NULL AND body LIKE ?', M.id, `%Omar note ${stamp}%`)).map((r) => r.body);
    ck(64, 'Keep both: Sara’s note stays and mine is added as a new note (each once)', notes.filter((b) => b.includes('(theirs)')).length === 1 && notes.filter((b) => b.includes('(mine)')).length === 1, JSON.stringify(notes));
    await closePanel();
  },
  [[57, 'queued'], [58, 'sara saves'], [59, 'review count'], [60, 'review shows both'], [61, 'settled'], [62, 'keep mine'], [63, 'keep theirs'], [64, 'keep both']],
);

// ══════════════════════════════════════════ H. refused change, approvals, online-only pages ══════════════════════════════════════════
await block(
  'H. Refused change: “Couldn’t send”',
  async (ck) => {
    await offline(true);
    await spaGo('/my-tasks');
    await openTaskSpa(T.gone.id);
    const d = drawer();
    await d.getByRole('combobox', { name: 'Priority' }).selectOption('HIGH');
    await sleep(600);
    await page.keyboard.press('Escape');
    // Employees can't delete through the API (the delete rule), so Sara's delete is recorded as the Recycle Bin does.
    await sql('UPDATE tasks SET deletedAt = NOW(3), deletedById = ? WHERE id = ?', sara.user.id, T.gone.id);
    ck(65, 'the task is deleted on the server meanwhile (by Sara)', (await api(sara, 'GET', `/tasks/${T.gone.id}`)).status >= 400);
    await offline(false);
    const failed = await until(async () => (await outbox(omarId)).some((i) => i.state === 'failed') && (await outbox(omarId)), { timeout: 45000 });
    const it = (failed || []).find((i) => i.state === 'failed');
    ck(66, 'the refused change is kept as failed, with plain words why', !!it && /deleted|no longer/i.test(it.lastError ?? ''), it ? it.lastError : JSON.stringify(await outbox(omarId)));
    let panel = await openPanel();
    let shownAt = await panel.getByText(/Couldn’t send/i).first().waitFor({ timeout: 10000 }).then(() => 'at once', () => '');
    if (!shownAt) {
      // Not there yet: closed and opened again once (recorded in the detail).
      await closePanel();
      panel = await openPanel();
      shownAt = await panel.getByText(/Couldn’t send/i).first().waitFor({ timeout: 10000 }).then(() => 'only after the panel was opened again', () => '');
    }
    const ptxt = await panel.innerText();
    ck(67, 'the Sync panel shows it under “Couldn’t send” with Retry and Discard', /Couldn’t send/i.test(ptxt) && (await panel.getByRole('button', { name: 'Retry' }).count()) >= 1 && (await panel.getByRole('button', { name: 'Discard' }).count()) >= 1, shownAt || ptxt.slice(0, 300));
    ck(68, 'the chip says it needs review', /need your review/.test((await chip()) ?? ''), String(await chip()));
    await shot('h-couldnt-send');
    await panel.getByRole('button', { name: 'Discard' }).first().click();
    ck(69, 'Discard removes it from the device', !!(await until(async () => (await outbox(omarId)).length === 0, { timeout: 10000 })));
    await closePanel();
  },
  [[65, 'deleted'], [66, 'failed'], [67, 'panel'], [68, 'chip'], [69, 'discard']],
);

await block(
  'I. An approval task dragged on the board offline',
  async (ck) => {
    await offline(true);
    await spaGo('/board');
    const card = page.locator(`[aria-label^="${T.approval.key}:"]`).first();
    await card.waitFor({ timeout: 10000 });
    const before = { box: (await outbox(omarId)).length, legacy: await legacyQueue() };
    await dragCard(T.approval.key, INPROG.name);
    const txt = await bodyText();
    ck(70, 'the board says only “Needs internet” (not “the move was saved”)', /Needs internet/.test(txt) && !/move was saved/i.test(txt), txt.match(/.{0,60}(Needs internet|move was saved).{0,60}/)?.[0] ?? 'no notice');
    ck(71, 'nothing is queued (new outbox or the older queue)', (await outbox(omarId)).length === before.box && (await legacyQueue()) === before.legacy);
    const col = await columnOf(T.approval.key);
    ck(72, 'the card stays in its column (To Do)', col === TODO.name, String(col));
    await shot('i-approval-drag');
    await offline(false);
    await sleep(1500);
    ck(73, 'the server still has it in To Do', (await sql('SELECT columnId FROM tasks WHERE id = ?', T.approval.id))[0].columnId === TODO.id);
  },
  [[70, 'needs internet'], [71, 'nothing queued'], [72, 'card stays'], [73, 'server unchanged']],
);

await block(
  'J. Online-only pages',
  async (ck) => {
    await offline(true);
    await spaGo('/my-tasks');
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
    const card = await page.getByText('This page needs internet. You’re offline — it opens when you’re back online.').first().waitFor({ timeout: 10000 }).then(() => true, () => false);
    ck(74, 'Settings (from the account menu) opens the online-only card while offline', card);
    await shot('j-settings-offline');
    await offline(false);
    const back = await page.getByText('This page needs internet.').first().waitFor({ state: 'detached', timeout: 15000 }).then(() => true, () => false);
    ck(75, 'back online the Settings page opens', back);
  },
  [[74, 'settings card'], [75, 'settings online']],
);

// ══════════════════════════════════════════ K. sign out, second person ══════════════════════════════════════════
await block(
  'K. Sign-out wipe and a second person on the same device',
  async (ck) => {
    await offline(true);
    await spaGo('/my-tasks');
    await openTaskSpa(T.wipe.id);
    await drawer().getByRole('textbox', { name: 'Add a comment' }).fill(`Unsent ${stamp}`);
    await drawer().getByRole('button', { name: 'Comment', exact: true }).click();
    await sleep(800);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('menuitem', { name: /Log out|Sign out/ }).click();
    const warn = await page.getByText("1 change hasn't been sent. Sign out anyway?").first().waitFor({ timeout: 8000 }).then(() => true, () => false);
    ck(76, 'signing out with an unsent change asks first (“1 change hasn’t been sent. Sign out anyway?”)', warn);
    await page.getByRole('button', { name: 'Sign out anyway' }).click();
    await page.waitForURL(/\/login/, { timeout: 15000 }).catch(() => {});
    const gone = await until(async () => !(await offlineDbs()).includes(`mico360-offline:${omarId}`), { timeout: 15000 });
    ck(77, 'signing out removes omar’s offline database from the device', !!gone, JSON.stringify(await offlineDbs()));
    ck(78, 'the unsent comment was not sent behind the person’s back', (await count('SELECT COUNT(*) n FROM task_comments WHERE body = ?', `Unsent ${stamp}`)) === 0);
    await offline(false);
    await signIn('sara');
    const saraId = sara.user.id;
    await until(async () => (await offlineDbs()).includes(`mico360-offline:${saraId}`), { timeout: 15000 });
    await syncNow();
    const dbs = await offlineDbs();
    ck(79, 'a second person gets a database of her own; omar’s is not there', dbs.includes(`mico360-offline:${saraId}`) && !dbs.some((n) => n.includes(omarId)), JSON.stringify(dbs));
    const copy = JSON.stringify((await idbRead(saraId, 'queries')) ?? []);
    ck(80, 'her copy has nothing of omar’s private meeting (the server refuses it to her too)', !copy.includes(PRIVATE.title) && saraSeesPrivate >= 400, `server answers her ${saraSeesPrivate}`);
    ck(81, 'nothing of omar’s waits in her outbox, and her chip counts nothing', (await outbox(saraId)).length === 0 && !/waiting|review/.test((await chip()) ?? ''), String(await chip()));
  },
  [[76, 'asks'], [77, 'wiped'], [78, 'not sent'], [79, 'second db'], [80, 'isolation'], [81, 'empty outbox']],
);

// ══════════════════════════════════════════ L. the admin time limit ══════════════════════════════════════════
await block(
  'L. Locked after the admin’s time limit',
  async (ck) => {
    // Whoever is signed in on the device now (Sara after K; omar when K was skipped or stopped early).
    const saraId = (await offlineDbs()).find((n) => n.startsWith('mico360-offline:'))?.slice('mico360-offline:'.length) ?? sara.user.id;
    await sql("INSERT INTO system_settings (`key`, value, updatedAt) VALUES ('offline.maxDays', '1', NOW(3)) ON DUPLICATE KEY UPDATE value = '1', updatedAt = NOW(3)");
    const cfg = await (await fetch(`${BASE}/api/v1/config`)).json();
    ck(82, 'the admin limit is now 1 day (/config says so)', cfg.data?.offline?.maxDays === 1, JSON.stringify(cfg.data?.offline));
    // The app checks with the server when the connection comes back: it learns the limit then.
    await offline(true);
    await sleep(400);
    await offline(false);
    await until(async () => (await metaOf(saraId)).maxDays === 1, { timeout: 15000 });
    ck(83, 'the device learns the 1-day limit at its next check', (await metaOf(saraId)).maxDays === 1, JSON.stringify(await metaOf(saraId)));
    await spaGo('/my-tasks');
    await page.getByText(T.mine.title.replace(/.*/, `Mine ${stamp} A`)).first().waitFor({ timeout: 15000 }).catch(() => {});
    // Two days later, with no connection. Playwright's page clock replaces window.Date, but the guard keeps the
    // Date.now it took at start (guard.ts `deps.now ?? Date.now`), so a page clock can't age the copy. The copy is
    // aged instead: its last server check (and the latest time seen) two days back — what the device holds after
    // two days without a connection. Then the app is opened again with no connection (the app shell, Task 16).
    await offline(true);
    await sleep(800);
    const twoDaysAgo = Date.now() - (2 * 86400e3 + 3600e3);
    await page.evaluate(
      async ({ name, t }) => {
        const db = await new Promise((res, rej) => {
          const r = indexedDB.open(name);
          r.onsuccess = () => res(r.result);
          r.onerror = () => rej(r.error);
        });
        await new Promise((res, rej) => {
          const tx = db.transaction('meta', 'readwrite');
          tx.objectStore('meta').put(t, 'lastServerCheckAt');
          tx.objectStore('meta').put(t, 'lastSeenAt');
          tx.oncomplete = res;
          tx.onerror = () => rej(tx.error);
        });
        db.close();
      },
      { name: `mico360-offline:${saraId}`, t: twoDaysAgo },
    );
    if (WITH16) await page.reload().catch(() => {});
    else await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const locked = await page.getByText('Your offline copy is locked — connect to the internet to keep working.').first().waitFor({ timeout: 15000 }).then(() => true, () => false);
    ck(84, 'past the limit with no connection: “Your offline copy is locked — connect to the internet to keep working.”', locked);
    const txt = await bodyText();
    ck(85, 'nothing from the copy is shown while locked', !txt.includes(`Mine ${stamp} A`) && !txt.includes(`Contoso pump check ${stamp}`), txt.slice(0, 200));
    await shot('l-locked');
    ck(86, 'the copy itself stays on the device (locked, not wiped)', (await offlineDbs()).includes(`mico360-offline:${saraId}`));
    const seenReq = [];
    const onReq = (r) => { if (/\/(config|users\/me|auth)/.test(r.url())) seenReq.push(r.url().replace(BASE, '')); };
    page.on('request', onReq);
    const onFail = (q) => { if (/\/(config|users\/me)/.test(q.url())) seenReq.push(`FAILED ${q.url().replace(BASE, '')} ${q.failure()?.errorText}`); };
    const onResp = (q) => { if (/\/(config|users\/me)/.test(q.url())) seenReq.push(`${q.status()} ${q.url().replace(BASE, '')}${q.fromServiceWorker() ? ' (service worker)' : ''}`); };
    page.on('requestfailed', onFail);
    page.on('response', onResp);
    await offline(false);
    const t0 = Date.now();
    const open = await page.getByText('Your offline copy is locked').first().waitFor({ state: 'detached', timeout: 20000 }).then(() => true, () => false);
    page.off('request', onReq);
    page.off('requestfailed', onFail);
    page.off('response', onResp);
    ck(87, 'back online (the server takes the session): unlocked again', open, open ? `${Date.now() - t0} ms` : `requests after going online: ${JSON.stringify(seenReq)}; navigator.onLine ${await page.evaluate(() => navigator.onLine)}`);
    if (open) ck(101, '“Try again” on the lock screen (not needed: unlocked by itself)', true);
    else {
      await page.getByRole('button', { name: 'Try again' }).click().catch(() => {});
      const again = await page.getByText('Your offline copy is locked').first().waitFor({ state: 'detached', timeout: 15000 }).then(() => true, () => false);
      ck(101, '“Try again” on the lock screen unlocks it once online', again);
    }
  },
  [[82, 'limit set'], [83, 'device learns'], [84, 'locked'], [85, 'nothing shown'], [86, 'copy kept'], [87, 'unlocked'], [101, 'try again']],
);
await sql("UPDATE system_settings SET value = '7', updatedAt = NOW(3) WHERE `key` = 'offline.maxDays'").catch(() => {});
await context.close();

// ══════════════════════════════════════════ M. a normal browser tab ══════════════════════════════════════════
const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
await block(
  'M. A normal tab keeps nothing offline',
  async (ck) => {
    const tab = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const pg = watch(await tab.newPage());
    await pg.goto(`${BASE}/login`);
    await pg.locator('#identifier').waitFor();
    ck(88, 'a normal tab still offers “Keep me signed in”', (await pg.getByText('Keep me signed in').count()) === 1);
    await signIn('zara', pg);
    await sleep(4000);
    ck(89, 'no offline chip in a tab (the old sync status stays)', (await pg.locator('[data-offline-chip]').count()) === 0);
    await tab.setOffline(true);
    await sleep(1500);
    ck(90, 'offline in a tab: no offline database is made', (await offlineDbs(pg)).length === 0, JSON.stringify(await offlineDbs(pg)));
    const snap = [];
    pg.on('request', (r) => r.url().includes('/offline/snapshot') && snap.push(1));
    await tab.setOffline(false);
    await sleep(4000);
    ck(91, 'a tab never reads the offline snapshot', snap.length === 0);
    if (!WITH16) pending16(92, 'a tab reloaded with no connection shows the full-page “You’re offline” card and keeps nothing');
    else {
      await tab.setOffline(true);
      await pg.reload().catch(() => {});
      ck(92, 'a tab reloaded with no connection shows the full-page “You’re offline” card and keeps nothing', /You’re offline/.test(await pg.evaluate(() => document.body.innerText).catch(() => '')) && (await offlineDbs(pg)).length === 0);
    }
    await tab.close();
  },
  [[88, 'keep box in tab'], [89, 'no chip'], [90, 'no db'], [91, 'no snapshot']],
);
await browser.close();
await prisma.$disconnect();

console.log(`\n${ENGINE}: ${pass} passed, ${fail} failed, ${skipped} skipped (pending Task 16)`);
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ engine: ENGINE, base: BASE, stamp, pass, fail, skipped, results }, null, 2));
process.exit(fail ? 1 : 0);
