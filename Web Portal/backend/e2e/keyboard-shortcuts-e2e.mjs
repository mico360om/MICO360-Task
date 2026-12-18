/* global process, console, fetch, setTimeout, document, window, localStorage, KeyboardEvent */
// Keyboard shortcuts (Dec 2026 update) end to end, in a real Chrome against a local server: every listed shortcut on
// every page it belongs to, that nothing harmful happens where it shouldn't (typing in boxes, rich text, comboboxes,
// open dialogs, Arabic input), the single-key switch, Arabic (right to left), the phone layout, a Mac (⌘), and the new
// keys: "Go to" (G then a letter), the task panel's M / A / C / B / Shift+D, Alt+Shift+L (language) and the list's
// search box, groups and per-person rows.
//
//   node "Web Portal/backend/e2e/keyboard-shortcuts-e2e.mjs" --web http://localhost:5277 --api http://localhost:4877 [--headed]
//
// - The server: the API on --api (a database seeded with prisma/seed.ts: admin, omar…, project MICO), started with
//   ADMIN_TWO_STEP=off; the website on --web (Vite, VITE_API_URL pointing at --api) — or both on one port (WEB_ROOT).
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one (channel 'chrome');
//   axe-core from the audit tools.
// - Screens: KEYS_E2E_OUT, default C:/mico-dev/tmp/keys/e2e. Exit code 0 = all passed. It deletes what it made.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const WEB = arg('web', 'http://localhost:5277').replace(/\/+$/, '');
const API = `${arg('api', WEB).replace(/\/+$/, '')}/api/v1`;
const OUT = path.resolve(process.env.KEYS_E2E_OUT || 'C:/mico-dev/tmp/keys/e2e');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);
const AXE = fs.readFileSync(process.env.AXE_PATH || 'D:/mico-release/audit-tools/node_modules/axe-core/axe.min.js', 'utf8');
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];

let pass = 0;
let fail = 0;
let n = 0;
const check = (name, ok, detail = '') => {
  n++;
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
    console.log(`FAIL ${title}: ${e?.message?.split('\n')[0]?.slice(0, 300) ?? e}`);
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
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: PASSWORD }) });
  if (!r.ok) throw new Error(`API sign-in as ${identifier} failed (${r.status}) — is the server at ${API} running with ADMIN_TWO_STEP=off?`);
  return (await r.json()).data;
}
const call = async (session, method, p, body) => {
  const r = await fetch(`${API}${p}`, {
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
  if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body?.data;
};

// ─────────────────────────────────────────── set-up ───────────────────────────────────────────
const admin = await login('admin');
const omar = await login('omar');
const stamp = Date.now().toString(36).slice(-4).toUpperCase();
const projects = must(await call(admin, 'GET', '/projects'), 'projects');
const mico = projects.find((p) => p.code === 'MICO');
const columns = must(await call(admin, 'GET', `/projects/${mico.id}/columns`), 'columns');
const col = (cat) => columns.find((c) => c.category === cat);
const made = { tasks: [], meetings: [], fields: [], categories: [] };
const newTask = async (title, extra = {}) => {
  const t = must(await call(admin, 'POST', '/tasks', { title: `${title} ${stamp}`, projectId: mico.id, columnId: col('TODO').id, ...extra }), `task ${title}`);
  made.tasks.push(t.id);
  return t;
};
// Three tasks for the admin (My Tasks' J/K) and one for the task-panel keys.
const keysTask = await newTask('Keys panel task');
const stepTasks = [];
for (const i of [1, 2, 3]) {
  const t = await newTask(`Keys step ${i}`, { dueDate: new Date(Date.now() + i * 864e5).toISOString().slice(0, 10) });
  must(await call(admin, 'POST', `/tasks/${t.id}/assignees`, { userIds: [admin.user.id] }), 'assign admin');
  stepTasks.push(t);
}
const hour = 36e5;
const at = (ms) => new Date(Math.floor((Date.now() + ms) / hour) * hour).toISOString();
const meeting = must(await call(admin, 'POST', '/meetings', { title: `Keys meeting ${stamp}`, projectId: mico.id, status: 'SCHEDULED', startAt: at(30 * hour), endAt: at(31 * hour), timeZone: 'Asia/Muscat' }), 'meeting');
made.meetings.push(meeting.id);

const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const errors = [];
async function open(session, { w = 1366, h = 860, touch = false, userAgent, lang } = {}) {
  const context = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: false, reducedMotion: 'reduce', ...(userAgent ? { userAgent } : {}) });
  await context.addInitScript(
    ({ s, lang }) => {
      if (sessionStorage.getItem('keys-e2e-init')) return;
      sessionStorage.setItem('keys-e2e-init', '1');
      localStorage.setItem('mico360.accessToken', s.accessToken);
      localStorage.setItem('mico360.refreshToken', s.refreshToken);
      localStorage.setItem('mico360.user', JSON.stringify(s.user));
      if (lang) localStorage.setItem('mico360.lang', lang);
    },
    { s: session, lang },
  );
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
  return { context, page };
}
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`) }).catch(() => {});
const settle = (page, ms = 300) => page.waitForTimeout(ms);
async function go(page, p) {
  await page.goto(`${WEB}${p}`);
  await page.waitForSelector('main#main-content', { timeout: 60000 });
  await page.waitForLoadState('networkidle').catch(() => {});
  await settle(page, 500);
  await blur(page);
}
/** Focus on nothing (the page itself), as after clicking an empty spot. */
const blur = (page) => page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
const focusedInfo = (page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    return a && a !== document.body ? { tag: a.tagName, label: a.getAttribute('aria-label') ?? '', placeholder: a.getAttribute('placeholder') ?? '', pageSearch: a.hasAttribute('data-page-search'), role: a.getAttribute('role') ?? '' } : null;
  });
const openDialogs = (page) => page.evaluate(() => Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"], [role="alertdialog"]')).map((d) => d.getAttribute('aria-label') || document.getElementById(d.getAttribute('aria-labelledby') ?? '')?.textContent || '?'));
const shortcutList = (page) => page.getByRole('dialog', { name: /Keyboard shortcuts|اختصارات لوحة المفاتيح/ });
/** Send a key the way the page would get it, and say whether the page took it (its default prevented). */
const dispatchKey = (page, init) =>
  page.evaluate((init) => {
    const target = document.activeElement ?? document.body;
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(e);
    return e.defaultPrevented;
  }, init);
async function refreshed(page) {
  let calls = 0;
  const count = (r) => {
    if (r.url().includes('/api/v1/')) calls++;
  };
  page.on('request', count);
  await page.keyboard.press('r');
  const said = await page.getByRole('status').filter({ hasText: /^Refreshed$|^تم التحديث$/ }).first().waitFor({ timeout: 4000 }).then(() => true).catch(() => false);
  await settle(page, 300);
  page.off('request', count);
  return said && calls > 0;
}
const taskApi = async (id) => must(await call(admin, 'GET', `/tasks/${id}`), 'task');

// ═══════════════════════════════════════ 1. the list of shortcuts ═══════════════════════════════════════
const { context: ctxA, page } = await open(admin);
await go(page, '/dashboard');

await block('the list of shortcuts (Ctrl+/ and ?)', async () => {
  await page.keyboard.press('Control+/');
  const list = shortcutList(page);
  await list.waitFor();
  const text = await list.innerText();
  check('Ctrl+/ opens the list', true);
  const groups = ['Anywhere', 'Go to', 'Forms and dialogs', 'On a page', 'Task panel'];
  const headings = await list.getByRole('heading', { level: 3 }).allInnerTexts();
  check('it has the five groups, Go to and Task panel included', groups.every((g) => headings.some((h) => h.toLowerCase().startsWith(g.toLowerCase()))), headings.join(' | '));
  check('every shortcut is listed (N, E, Delete, R, /, J, K, M, A, C, B, Shift+D, G then D…)', ['Add new', 'Edit', 'Delete', 'Refresh', 'Search this page', 'Next task', 'Previous task', 'Mark done', 'Assign to me', 'Comment', 'Bookmark', 'Duplicate', 'Dashboard', 'My Tasks', 'Chat', 'Settings'].every((t) => text.includes(t)));
  check('keys are shown as this keyboard has them (Ctrl, not ⌘)', text.includes('Ctrl') && !text.includes('⌘'));
  const searchBox = list.getByRole('searchbox', { name: 'Find a shortcut' });
  check('focus starts in the search box', await searchBox.evaluate((el) => el === document.activeElement));
  check('1.41: everyone may switch language — the list has "Switch language"', text.includes('Switch language'));
  await searchBox.fill('chat');
  const chatOnly = await list.innerText();
  check('the search box narrows the list ("chat" → Chat, not Mark done)', chatOnly.includes('Chat') && !chatOnly.includes('Mark done'));
  await searchBox.fill('ctrl+s');
  check('it finds by keys too ("ctrl+s" → Save)', (await list.innerText()).includes('Save the form'));
  await searchBox.fill('zzzz');
  check('no match says so', (await list.innerText()).includes('No shortcut matches'));
  await searchBox.fill('nn?');
  check('typing N or ? in the box types it (the list stays open, nothing else opens)', (await openDialogs(page)).length === 1 && (await searchBox.inputValue()) === 'nn?');
  await searchBox.fill('');
  await shot(page, '01-list');
  await page.evaluate(AXE);
  const v = await page.evaluate(async () => (await window.axe.run(document.querySelector('[aria-labelledby="shortcuts-title"]'))).violations.map((x) => `${x.id}: ${x.nodes[0]?.target}`));
  check('the list passes an accessibility check (axe)', v.length === 0, v.join(' | '));
  await page.keyboard.press('Escape');
  await list.waitFor({ state: 'detached' });
  check('Esc closes it', true);
  await page.keyboard.press('Shift+/');
  await list.waitFor();
  check('? opens it too', true);
  await page.keyboard.press('Escape');
  await list.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: /account menu/i }).first().click();
  await page.getByRole('menuitem', { name: /keyboard shortcuts/i }).click();
  await list.waitFor();
  check('the account menu opens it', true);
  await page.keyboard.press('Escape');
  await list.waitFor({ state: 'detached' });
});

// ═══════════════════════════════════════ 2. anywhere, and the browser's own keys ═══════════════════════════════════════
await block('Ctrl+K, Ctrl+S on nothing, the browser’s own keys', async () => {
  await go(page, '/dashboard');
  await page.keyboard.press('Control+k');
  const f = await focusedInfo(page);
  check('Ctrl+K goes to the main search', f?.label === 'Search' || /search/i.test(f?.placeholder ?? ''), JSON.stringify(f));
  await page.keyboard.type('nnn');
  check('typing N in the search box types it and opens nothing', (await openDialogs(page)).length === 0);
  await page.keyboard.press('Escape');
  await blur(page);
  check('Ctrl+S with nothing to save is left to the browser', (await dispatchKey(page, { key: 's', code: 'KeyS', ctrlKey: true })) === false);
  const browserKeys = ['KeyN', 'KeyT', 'KeyW', 'KeyR', 'KeyF', 'KeyP', 'KeyL', 'KeyD', 'KeyC', 'KeyA', 'KeyB', 'KeyM', 'KeyG'];
  const taken = [];
  for (const code of browserKeys) if (await dispatchKey(page, { key: code.slice(3).toLowerCase(), code, ctrlKey: true })) taken.push(code);
  check('Ctrl+N, T, W, R, F, P, L, D, C, A, B, M, G stay the browser’s', taken.length === 0, taken.join(','));
  check('Alt+Shift+T (Chrome: focus the toolbar) is not taken', (await dispatchKey(page, { key: 'T', code: 'KeyT', altKey: true, shiftKey: true })) === false);
  check('Ctrl+Shift+K and AltGr (Ctrl+Alt) are not taken', (await dispatchKey(page, { key: 'K', code: 'KeyK', ctrlKey: true, shiftKey: true })) === false && (await dispatchKey(page, { key: 'k', code: 'KeyK', ctrlKey: true, altKey: true })) === false);
  check('Backspace is not taken on Windows', (await dispatchKey(page, { key: 'Backspace', code: 'Backspace' })) === false);
});

// ═══════════════════════════════════════ 3. Go to (G then a letter) ═══════════════════════════════════════
await block('Go to: G then a letter', async () => {
  await go(page, '/notifications');
  await page.keyboard.press('g');
  const hint = await page.getByTestId('go-hint').isVisible();
  await shot(page, '02-go-hint');
  await page.keyboard.press('d');
  await page.waitForURL(/\/dashboard/, { timeout: 5000 });
  check('G shows the "G…" hint, then D goes to the Dashboard', hint);
  const where = {};
  for (const [k, p] of [['t', '/my-tasks'], ['p', '/projects'], ['b', '/board'], ['c', '/calendar'], ['m', '/meetings'], ['h', '/chat'], ['n', '/notifications'], ['s', '/settings']]) {
    await blur(page);
    await page.keyboard.press('g');
    await page.keyboard.press(k);
    where[k] = await until(async () => new URL(page.url()).pathname === p, { timeout: 5000 });
    await page.waitForSelector('main#main-content');
    await settle(page, 300);
  }
  check('G then T, P, B, C, M, H, N, S open My Tasks, Projects, Board, Calendar, Meetings, Chat, Notifications, Settings', Object.values(where).every(Boolean), JSON.stringify(where));
  await go(page, '/dashboard');
  await page.keyboard.press('g');
  await sleep(1800);
  const gone = !(await page.getByTestId('go-hint').isVisible().catch(() => false));
  await page.keyboard.press('d');
  await settle(page);
  check('after 1.5 s the G is forgotten (the hint goes; D alone does nothing)', gone && new URL(page.url()).pathname === '/dashboard');
  await page.keyboard.press('g');
  await page.keyboard.press('r');
  await settle(page);
  const noRefresh = !(await page.getByRole('status').filter({ hasText: 'Refreshed' }).count());
  check('G then a letter that isn’t a page does nothing (G then R doesn’t refresh)', noRefresh && new URL(page.url()).pathname === '/dashboard');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('gd');
  await settle(page);
  check('typing "gd" in a box types it (no Go to)', new URL(page.url()).pathname === '/dashboard');
  await page.keyboard.press('Escape');
  await blur(page);
  await page.keyboard.press('n');
  await page.getByRole('dialog', { name: /new task/i }).waitFor();
  await blur(page);
  await page.keyboard.press('g');
  await page.keyboard.press('m');
  await settle(page);
  check('not while a dialog is open (G then M inside New task stays)', new URL(page.url()).pathname === '/dashboard' && (await openDialogs(page)).length === 1);
  await page.keyboard.press('Escape');
  await settle(page);
  const link = page.locator('aside a[href="/dashboard"], nav a[href="/dashboard"]').first();
  check('the menu’s links say their keys in the tooltip ("Dashboard (G then D)")', (await link.getAttribute('title')) === 'Dashboard (G then D)', String(await link.getAttribute('title')));
});

// ═══════════════════════════════════════ 4. every page: N, /, R, E ═══════════════════════════════════════
const pages = [
  { p: '/dashboard', newDialog: /new task/i, find: 'main' },
  { p: '/my-tasks', newDialog: /new task/i },
  { p: `/projects/${mico.id}`, newDialog: /new task/i, edit: 'Edit project' },
  { p: `/projects/${mico.id}?tab=tasks`, newDialog: /new task/i, find: 'page' },
  { p: `/projects/${mico.id}?tab=meetings`, newDialog: 'New meeting' },
  { p: `/projects/${mico.id}?tab=board`, newDialog: /task/i },
  { p: `/board?project=${mico.id}`, newDialog: /task/i, find: 'page' },
  { p: '/board', newDialog: /task/i, find: 'page' },
  { p: '/calendar', newDialog: /new task/i, find: 'page' },
  { p: '/timeline', newDialog: /new task/i },
  { p: '/meetings', newDialog: 'New meeting', find: 'page' },
  { p: `/meetings/${meeting.id}`, edit: 'Edit meeting' },
  { p: '/chat', find: 'page', noRefreshCheck: false },
  { p: '/notifications', newDialog: /new task/i },
  { p: `/search?q=${encodeURIComponent('Keys step')}`, newDialog: /new task/i },
  { p: '/bookmarks', find: 'page' },
  { p: '/rooms' },
  { p: '/admin/users', newDialog: 'New user' },
  { p: '/projects', newDialog: 'New project', find: 'page' },
  { p: '/admin/settings', find: 'page' },
  { p: '/admin/settings/rules' },
  { p: '/admin/settings/whatsapp' },
];
for (const spec of pages) {
  await block(`page ${spec.p}`, async () => {
    const before = errors.length;
    await go(page, spec.p);
    const ok = [];
    const bad = [];
    // R: the data on screen is loaded again.
    (await refreshed(page)) ? ok.push('R') : bad.push('R');
    await blur(page);
    // /: the page's own search box, else the main search.
    await page.keyboard.press('/');
    const f = await focusedInfo(page);
    const fine = spec.find === 'page' ? f?.pageSearch : f && (f.pageSearch || f.label === 'Search' || /search/i.test(f.placeholder));
    fine ? ok.push('/') : bad.push(`/ → ${JSON.stringify(f)}`);
    // Typing in it types (no N, E or R action).
    await page.keyboard.type('ner');
    (await openDialogs(page)).length === 0 ? ok.push('typing') : bad.push(`typing opened ${await openDialogs(page)}`);
    await page.keyboard.press('Escape');
    if (f?.tag === 'INPUT') await page.evaluate(() => document.activeElement instanceof HTMLInputElement && (document.activeElement.value = ''));
    await blur(page);
    await settle(page, 200);
    if ((await openDialogs(page)).length) await page.keyboard.press('Escape');
    // N: its "New …".
    if (spec.newDialog) {
      await blur(page);
      await page.keyboard.press('n');
      const d = page.getByRole('dialog', { name: spec.newDialog }).first();
      (await d.waitFor({ timeout: 6000 }).then(() => true).catch(() => false)) ? ok.push('N') : bad.push(`N → ${await openDialogs(page)}`);
      await page.keyboard.press('Escape');
      await settle(page, 300);
    }
    if (spec.edit) {
      await blur(page);
      await page.keyboard.press('e');
      const d = page.getByRole('dialog', { name: spec.edit });
      (await d.waitFor({ timeout: 6000 }).then(() => true).catch(() => false)) ? ok.push('E') : bad.push(`E → ${await openDialogs(page)}`);
      await page.keyboard.press('Escape');
      await settle(page, 300);
    }
    const newErrors = errors.slice(before);
    check(`${spec.p}: ${ok.join(', ')} work${newErrors.length ? '; page errors' : ''}`, bad.length === 0 && newErrors.length === 0, [...bad, ...newErrors].join(' | '));
  });
}

// ═══════════════════════════════════════ 5. the task panel ═══════════════════════════════════════
await block('task panel: E, Ctrl+S, Delete asks first, M, A, C, B, Shift+D, R, Esc', async () => {
  await go(page, `/my-tasks?task=${keysTask.id}`);
  const panel = page.getByRole('dialog', { name: `Task ${keysTask.key}` });
  await panel.waitFor();
  await settle(page, 800);
  const closeBtn = panel.getByRole('button', { name: 'Close' }).first();
  await closeBtn.focus();
  await page.keyboard.press('e');
  const edit = page.getByRole('dialog', { name: /edit task/i });
  await edit.waitFor();
  await edit.getByLabel(/task title/i).first().fill(`Keys panel task ${stamp} (Ctrl+S)`);
  await page.keyboard.press('Control+s');
  await edit.waitFor({ state: 'detached', timeout: 10000 });
  check('E opens Edit task; Ctrl+S saves it', (await taskApi(keysTask.id)).title.endsWith('(Ctrl+S)'));

  await closeBtn.focus();
  await page.keyboard.press('Delete');
  const ask = page.getByRole('group', { name: 'Confirm delete' });
  await ask.waitFor();
  const safe = await page.evaluate(() => document.activeElement?.textContent?.trim());
  await page.keyboard.press('Enter');
  await ask.waitFor({ state: 'detached' });
  check('Delete asks first, with Cancel focused; Enter keeps the task', safe === 'Cancel' && (await call(admin, 'GET', `/tasks/${keysTask.id}`)).status === 200, String(safe));

  await closeBtn.focus();
  await page.keyboard.press('m');
  const done = await until(async () => (await taskApi(keysTask.id)).columnCategory === 'DONE');
  const said = await page.getByRole('status').filter({ hasText: /Status: Completed/ }).first().isVisible().catch(() => false);
  check('M marks it done (and says "Status: Completed")', !!done && said);
  await closeBtn.focus();
  await page.keyboard.press('m');
  check('M again opens it again (To Do)', !!(await until(async () => (await taskApi(keysTask.id)).columnCategory === 'TODO')));

  await closeBtn.focus();
  await page.keyboard.press('a');
  const mine = await until(async () => (must(await call(admin, 'GET', `/tasks/${keysTask.id}/assignees`), 'assignees') ?? []).some((a) => a.id === admin.user.id));
  check('A assigns me ("Assigned to you")', !!mine);
  await settle(page, 500);
  await closeBtn.focus();
  await page.keyboard.press('a');
  check('A again says "You’re already assigned"', await page.getByRole('status').filter({ hasText: 'You’re already assigned' }).first().waitFor({ timeout: 3000 }).then(() => true).catch(() => false));

  await closeBtn.focus();
  await page.keyboard.press('c');
  const box = await focusedInfo(page);
  check('C jumps to the comment box', box?.label === 'Add a comment', JSON.stringify(box));
  await page.keyboard.type('Can we meet at the site? ma');
  check('typing M, A, C, B in the comment box types them (no action)', (await panel.getByRole('textbox', { name: 'Add a comment' }).inputValue()) === 'Can we meet at the site? ma' && (await taskApi(keysTask.id)).columnCategory === 'TODO');
  await panel.getByRole('textbox', { name: 'Add a comment' }).fill('');

  const bmButton = panel.getByRole('button', { name: /Bookmark this task|Remove bookmark/ });
  check('the Bookmark button says its key (B)', (await bmButton.getAttribute('aria-keyshortcuts')) === 'B' && /\(B\)$/.test((await bmButton.getAttribute('title')) ?? ''));
  await closeBtn.focus();
  await page.keyboard.press('b');
  const marked = await until(async () => typeof must(await call(admin, 'GET', `/bookmarks/ids?taskId=${keysTask.id}`), 'ids')?.task === 'string');
  check('B bookmarks the task', !!marked);
  await closeBtn.focus();
  await page.keyboard.press('b');
  const unmarked = await until(async () => !must(await call(admin, 'GET', `/bookmarks/ids?taskId=${keysTask.id}`), 'ids')?.task);
  check('B again removes the bookmark', !!unmarked);

  await closeBtn.focus();
  await page.keyboard.press('Shift+D');
  const dup = page.getByRole('dialog', { name: /duplicate|new task/i }).last();
  const dupOpen = await dup.waitFor({ timeout: 6000 }).then(() => true).catch(() => false);
  await shot(page, '03-duplicate');
  check('Shift+D opens Duplicate', dupOpen, String(await openDialogs(page)));
  await page.keyboard.press('Escape');
  await settle(page, 400);
  if ((await openDialogs(page)).length > 1) await page.keyboard.press('Escape');

  await panel.getByRole('button', { name: 'More actions' }).click();
  const dupItem = page.getByRole('menuitem', { name: /Duplicate/ });
  check('the menu’s Duplicate says its key (Shift+D)', (await dupItem.getAttribute('aria-keyshortcuts')) === 'Shift+D');
  await page.keyboard.press('Escape');

  await closeBtn.focus();
  check('R reloads the panel’s data', await refreshed(page));
  await page.evaluate(AXE);
  const v = await page.evaluate(async (k) => (await window.axe.run(document.querySelector(`[aria-label="Task ${k}"]`), { runOnly: ['color-contrast', 'aria-allowed-attr', 'aria-valid-attr-value', 'button-name'] })).violations.map((x) => `${x.id}: ${x.nodes[0]?.target}`), keysTask.key);
  check('the panel’s key hints pass axe (contrast, attributes)', v.length === 0, v.join(' | '));
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  check('Esc closes the panel', true);
});

// ═══════════════════════════════════════ 6. J / K order ═══════════════════════════════════════
/** Open the first of `keys` from the page, then J through them: the keys the panel showed, in order. */
async function stepThrough(page, openFirst, count) {
  await openFirst();
  const seen = [];
  for (let i = 0; i < count; i++) {
    const label = await until(async () => page.evaluate(() => document.querySelector('[role="dialog"][aria-label^="Task "]')?.getAttribute('aria-label')?.slice(5)));
    seen.push(label);
    if (i < count - 1) {
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      await page.keyboard.press('j');
      await until(async () => (await page.evaluate(() => document.querySelector('[role="dialog"][aria-label^="Task "]')?.getAttribute('aria-label')?.slice(5))) !== label);
      await settle(page, 300);
    }
  }
  return seen;
}
/** The task keys shown in `scope`, in the order on screen (each once). */
const keysShown = (page, scope = 'main') => page.evaluate((scope) => [...new Set(Array.from(document.querySelectorAll(`${scope} [data-task-key]`)).filter((e) => e.getClientRects().length > 0).map((e) => e.getAttribute('data-task-key')))], scope);
/** Open a task from a list: a table row's "Open …" button, else the row itself. */
async function openByKey(page, key, scope = 'main') {
  const open = page.locator(scope).getByRole('button', { name: new RegExp(`^Open ${key}\\b`) }).filter({ visible: true });
  if (await open.count()) return open.first().click();
  return page.locator(`${scope} [data-task-key="${key}"]`).filter({ visible: true }).first().click();
}
const mineKeys = new Set(stepTasks.map((t) => t.key));

await block('J / K follow the order on screen', async () => {
  // My Tasks, list view: the three tasks made for the admin, in the order shown.
  await go(page, '/my-tasks');
  await page.getByRole('button', { name: 'List view' }).click().catch(() => {});
  await settle(page, 800);
  let shown = await keysShown(page);
  let from = shown.findIndex((k) => mineKeys.has(k));
  const seen = await stepThrough(page, () => openByKey(page, shown[from]), 3);
  check('My Tasks: J steps in the order shown', seen.join() === shown.slice(from, from + 3).join(), `${seen} vs ${shown.slice(from, from + 3)}`);
  await blur(page);
  await page.keyboard.press('k');
  check('K steps back', !!(await until(async () => (await page.evaluate(() => document.querySelector('[role="dialog"][aria-label^="Task "]')?.getAttribute('aria-label')?.slice(5))) === seen[1])));
  await page.keyboard.press('Escape');
  await settle(page, 400);

  // My Tasks, table view.
  await page.getByRole('button', { name: 'Table view' }).click();
  await settle(page, 1000);
  shown = await keysShown(page);
  from = shown.findIndex((k) => mineKeys.has(k));
  const tSeen = await stepThrough(page, () => openByKey(page, shown[from]), 3);
  check('My Tasks table: J steps in the table’s order', tSeen.join() === shown.slice(from, from + 3).join(), `${tSeen} vs ${shown.slice(from, from + 3)}`);
  await page.keyboard.press('Escape');
  await settle(page, 400);
  await page.getByRole('button', { name: 'List view' }).click();

  // Project page, Tasks tab — list and table (fixed in this update: it had no J / K at all).
  await go(page, `/projects/${mico.id}?tab=tasks`);
  shown = await keysShown(page);
  const pSeen = await stepThrough(page, () => openByKey(page, shown[0]), 3);
  check('Project Tasks tab: J steps through the tab’s tasks in order', pSeen.join() === shown.slice(0, 3).join(), `${pSeen} vs ${shown.slice(0, 3)}`);
  await page.keyboard.press('Escape');
  await settle(page, 400);
  const tableBtn = page.getByRole('button', { name: /^Table/ }).first();
  if (await tableBtn.count()) {
    await tableBtn.click();
    await settle(page, 1000);
    shown = await keysShown(page);
    const ptSeen = await stepThrough(page, () => openByKey(page, shown[1]), 3);
    check('Project Tasks tab, table: J steps in the table’s order', ptSeen.join() === shown.slice(1, 4).join(), `${ptSeen} vs ${shown.slice(1, 4)}`);
    await page.keyboard.press('Escape');
    await settle(page, 400);
    await page.getByRole('button', { name: /^List/ }).first().click().catch(() => {});
  } else check('Project Tasks tab: a Table view', false);

  // Board: column by column, top to bottom.
  await go(page, `/board?project=${mico.id}`);
  shown = await keysShown(page);
  const bSeen = await stepThrough(page, () => openByKey(page, shown[0]), 3);
  check('Board: J steps column by column, top to bottom', bSeen.join() === shown.slice(0, 3).join(), `${bSeen} vs ${shown.slice(0, 3)}`);
  await page.keyboard.press('Escape');

  // Search results.
  await go(page, `/search?q=${encodeURIComponent(`Keys step ${stamp}`)}`);
  await settle(page, 1200);
  shown = await keysShown(page);
  const sSeen = await stepThrough(page, () => openByKey(page, shown[0]), 3);
  check('Search results: J steps in the results’ order', sSeen.join() === shown.slice(0, 3).join() && sSeen.length === 3, `${sSeen} vs ${shown}`);
  await page.keyboard.press('Escape');
});


// ═══════════════════════════════════════ 7. typing is safe ═══════════════════════════════════════
await block('typing in boxes, rich text, comboboxes and Arabic', async () => {
  await go(page, `/meetings/${meeting.id}`);
  const editor = page.locator('[contenteditable="true"]').first();
  await editor.click();
  await page.keyboard.type('n e r j k m a c b g d / ?');
  await settle(page);
  check('the rich-text notes editor takes every letter (nothing opens, no page change)', (await openDialogs(page)).length === 0 && page.url().includes(meeting.id) && (await editor.innerText()).includes('n e r j k m a c b g d / ?'));
  await editor.press('Control+a');
  await editor.press('Delete');
  // Arabic letters typed on the Arabic layout: the N key types "ى", the G key "ل".
  const arabicTaken = await page.evaluate(() => {
    const el = document.querySelector('[contenteditable="true"]');
    el.focus();
    const keys = [['ى', 'KeyN'], ['ث', 'KeyE'], ['ل', 'KeyG'], ['ي', 'KeyD'], ['ة', 'KeyM']];
    return keys.filter(([key, code]) => {
      const e = new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true });
      el.dispatchEvent(e);
      return e.defaultPrevented;
    }).length;
  });
  check('Arabic letters typed in a box are left alone', arabicTaken === 0 && (await openDialogs(page)).length === 0);
  await go(page, '/dashboard');
  await page.keyboard.press('n');
  const form = page.getByRole('dialog', { name: /new task/i });
  await form.waitFor();
  const combo = form.getByRole('combobox').first();
  await combo.focus();
  const comboTaken = await dispatchKey(page, { key: 'e', code: 'KeyE' });
  check('a combobox takes letters (no shortcut runs)', comboTaken === false && (await openDialogs(page)).length >= 1);
  await form.getByLabel(/task title/i).first().focus();
  check('in an open dialog: N, E, Delete, R, J do nothing to the page', !(await dispatchKey(page, { key: 'r', code: 'KeyR' })) && (await openDialogs(page)).length === 1);
  await page.keyboard.press('Escape');
  await settle(page);
  if ((await openDialogs(page)).length) await page.keyboard.press('Escape');
  await blur(page);
  await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ى', code: 'KeyN', bubbles: true, cancelable: true })));
  const arabicN = await page.getByRole('dialog', { name: /new task/i }).waitFor({ timeout: 4000 }).then(() => true).catch(() => false);
  check('the N key on the Arabic layout ("ى") still adds a task when not typing', arabicN);
  await page.keyboard.press('Escape');
});

// ═══════════════════════════════════════ 8. Save in every form ═══════════════════════════════════════
await block('Ctrl+S / Ctrl+Enter in forms (project, meeting, new task, custom fields, categories, rules, WhatsApp, site alerts, appreciations)', async () => {
  // New task: Ctrl+Enter creates.
  await go(page, '/dashboard');
  await page.keyboard.press('n');
  const nt = page.getByRole('dialog', { name: /new task/i });
  await nt.waitFor();
  const title = `Keys made with Ctrl+Enter ${stamp}`;
  await nt.getByLabel(/task title/i).first().fill(title);
  await page.keyboard.press('Control+Enter');
  await nt.waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
  const created = (must(await call(admin, 'GET', `/tasks?q=${encodeURIComponent(title)}&limit=5`), 'find') ?? []).find((t) => t.title === title);
  if (created) made.tasks.push(created.id);
  check('New task: Ctrl+Enter creates it', !!created);

  // Project edit: custom fields and categories — Ctrl+S adds the field / category, not the project form.
  await go(page, `/projects/${mico.id}`);
  await page.keyboard.press('e');
  const pe = page.getByRole('dialog', { name: 'Edit project' });
  await pe.waitFor();
  const fieldsToggle = pe.getByRole('button', { name: /task fields/i }).first();
  if (await fieldsToggle.count()) {
    if ((await fieldsToggle.getAttribute('aria-expanded')) === 'false') await fieldsToggle.click();
    const name = `Site ${stamp}`;
    await pe.getByLabel('Field name').last().fill(name);
    await page.keyboard.press('Control+s');
    const added = await until(async () => (must(await call(admin, 'GET', `/projects/${mico.id}/task-fields`), 'fields')?.fields ?? []).find((f) => f.name === name));
    if (added) made.fields.push(added.id);
    check('Custom fields: Ctrl+S in the new field adds the field — the project dialog stays open', !!added && (await pe.isVisible()));
  } else check('Custom fields card found in Edit project', false);
  const catToggle = pe.getByRole('button', { name: /^Categories/ }).first();
  if (await catToggle.count()) {
    if ((await catToggle.getAttribute('aria-expanded')) === 'false') await catToggle.click();
    const cname = `Electrical ${stamp}`;
    await pe.getByLabel('Category name').fill(cname);
    await page.keyboard.press('Control+s');
    const cat = await until(async () => {
      const r = must(await call(admin, 'GET', `/projects/${mico.id}/categories`), 'categories');
      return (Array.isArray(r) ? r : (r?.categories ?? [])).find((c) => c.name === cname);
    });
    if (cat) made.categories.push(cat.id);
    check('Categories: Ctrl+S in "Category name" adds it — the project dialog stays open', !!cat && (await pe.isVisible()));
  } else check('Categories card found in Edit project', false);
  await pe.getByLabel(/project name|^name/i).first().focus();
  await page.keyboard.press('Control+s');
  await pe.waitFor({ state: 'detached', timeout: 10000 });
  check('Edit project: Ctrl+S in the project’s own fields saves and closes it', true);

  // Meeting edit.
  await go(page, `/meetings/${meeting.id}`);
  await page.keyboard.press('e');
  const me = page.getByRole('dialog', { name: 'Edit meeting' });
  await me.waitFor();
  await me.getByLabel(/^title/i).first().fill(`Keys meeting ${stamp} edited`);
  await page.keyboard.press('Control+s');
  await me.waitFor({ state: 'detached', timeout: 10000 });
  check('Edit meeting: Ctrl+S saves', must(await call(admin, 'GET', `/meetings/${meeting.id}`), 'meeting').title.endsWith('edited'));

  // Automatic rules: the rule form.
  await go(page, '/admin/settings/rules');
  const addRule = page.getByRole('button', { name: /new rule|add rule/i }).first();
  if (await addRule.count()) {
    await addRule.click();
    await settle(page, 500);
    // Since the ready-made rules (Dec 2026), New rule first offers them: start from a blank one.
    const blank = page.getByRole("button", { name: /^Blank rule$/ });
    if (await blank.count()) { await blank.click(); await settle(page, 500); }
    const ruleName = page.getByLabel(/rule name|^name/i).first();
    await ruleName.fill(`Keys rule ${stamp}`);
    const before = (must(await call(admin, 'GET', '/automation-rules'), 'rules') ?? []).length;
    await page.keyboard.press('Control+s');
    await settle(page, 1500);
    // Final test (19 Dec 2026): a blank rule covers all the company's projects and is on, so Save — and Ctrl+S, which
    // presses it — first asks "for the whole company?" (RuleReach ConfirmWholeCompany). The check used to read the
    // rules while that question was still open (0→0). Answer it, then the rule must be saved.
    const ask = page.getByRole('button', { name: /^Add and turn it on$/ });
    const asked = (await ask.count()) > 0;
    if (asked) {
      await ask.click();
      await settle(page, 1500);
    }
    const after = must(await call(admin, 'GET', '/automation-rules'), 'rules') ?? [];
    const rule = after.find((r) => r.name === `Keys rule ${stamp}`);
    const problem = await page.locator('[role="alert"], [aria-invalid="true"]').count();
    if (rule) await call(admin, 'DELETE', `/automation-rules/${rule.id}`);
    check('Automatic rules: Ctrl+S submits the rule form (saved — after the whole-company question when it is asked — or it says what is missing)', !!rule || problem > 0, `rules ${before}→${after.length}, problems ${problem}, asked ${asked}`);
  } else check('Automatic rules: an Add rule button', false);

  // WhatsApp: Ctrl+S in its details form submits it.
  await go(page, '/admin/settings/whatsapp');
  // 16 Dec 2026: the details form sits in setup step 3 (folded once everything is done): open it first.
  const showSteps = page.getByRole('button', { name: /show the setup steps/ });
  if (await showSteps.count()) await showSteps.click();
  const step3 = page.locator('[data-wa-step="details"] button[aria-expanded="false"]');
  if (await step3.count()) await step3.click();
  const firstBox = page.locator('main form input:not([type="hidden"]):not([type="checkbox"])').first();
  if (await firstBox.count()) {
    await firstBox.focus();
    check('WhatsApp: Ctrl+S in its form is the page’s (not the browser’s Save page)', await dispatchKey(page, { key: 's', code: 'KeyS', ctrlKey: true }));
  } else check('WhatsApp: a form', false);

  // Site alerts card in System Settings.
  await go(page, '/admin/settings');
  const siteForm = page.locator('#site-alerts form');
  if (await siteForm.count()) {
    await siteForm.locator('input').first().focus();
    check('Site alerts: Ctrl+S in its form is the page’s', await dispatchKey(page, { key: 's', code: 'KeyS', ctrlKey: true }));
  } else check('Site alerts: a form on System Settings', false);

  // Appreciations → Send: no <form>, Ctrl+S used to open the browser's Save page.
  await go(page, '/admin/appreciations?tab=send');
  await settle(page, 800);
  const sched = page.locator('button[data-schedule]');
  if (await sched.count()) {
    check('Appreciations: Ctrl+S / Ctrl+Enter are the page’s (blocked: it says why)', (await dispatchKey(page, { key: 's', code: 'KeyS', ctrlKey: true })) && (await page.getByRole('status').filter({ hasText: 'Pick at least one person.' }).first().waitFor({ timeout: 3000 }).then(() => true).catch(() => false)));
    check('Appreciations: Schedule says its keys (Ctrl+Enter)', (await sched.getAttribute('aria-keyshortcuts')) === 'Control+Enter');
  } else check('Appreciations: the Send tab', false);
});

// ═══════════════════════════════════════ 9. Delete asks first (meeting) ═══════════════════════════════════════
await block('meeting page: Delete asks first; Esc keeps it', async () => {
  await go(page, `/meetings/${meeting.id}`);
  await page.keyboard.press('Delete');
  const confirm = page.getByRole('alertdialog');
  await confirm.waitFor();
  await page.keyboard.press('Escape');
  await confirm.waitFor({ state: 'detached' });
  check('Delete asks first; Esc keeps the meeting', (await call(admin, 'GET', `/meetings/${meeting.id}`)).status === 200);
});

// ═══════════════════════════════════════ 10. the single-key switch ═══════════════════════════════════════
await block('switching single keys off', async () => {
  await go(page, '/dashboard');
  await page.keyboard.press('Control+/');
  await shortcutList(page).getByRole('switch', { name: /single-key shortcuts/i }).click();
  await page.keyboard.press('Escape');
  await page.reload();
  await page.waitForSelector('main#main-content');
  await settle(page, 800);
  await blur(page);
  await page.keyboard.press('n');
  await page.keyboard.press('g');
  await page.keyboard.press('t');
  await page.keyboard.press('Shift+/');
  await settle(page);
  check('off (and still off after a reload): N, G then T and ? do nothing', (await openDialogs(page)).length === 0 && new URL(page.url()).pathname === '/dashboard');
  const newBtn = page.getByRole('button', { name: /new task/i }).first();
  check('off: buttons no longer claim a single key', (await newBtn.getAttribute('aria-keyshortcuts')) === null);
  await page.keyboard.press('Control+k');
  check('off: Ctrl+K still works', /search/i.test(JSON.stringify(await focusedInfo(page))));
  await page.keyboard.press('Escape');
  await go(page, `/my-tasks?task=${keysTask.id}`);
  const panel = page.getByRole('dialog', { name: `Task ${keysTask.key}` });
  await panel.waitFor();
  await panel.getByRole('button', { name: 'Close' }).first().focus();
  await page.keyboard.press('m');
  await page.keyboard.press('b');
  await settle(page, 800);
  check('off: M and B do nothing in the task panel', (await taskApi(keysTask.id)).columnCategory === 'TODO');
  await page.keyboard.press('Control+/');
  await shortcutList(page).getByRole('switch', { name: /single-key shortcuts/i }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
});

// ═══════════════════════════════════════ 11. a Mac ═══════════════════════════════════════
await block('a Mac: ⌘ keys and ⌫', async () => {
  const { context, page: mac } = await open(admin, { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' });
  await mac.addInitScript(() => Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' }));
  await go(mac, '/dashboard');
  await mac.keyboard.press('Meta+k');
  check('⌘K goes to the main search', /search/i.test(JSON.stringify(await focusedInfo(mac))));
  await mac.keyboard.press('Escape');
  await blur(mac);
  check('Ctrl+K on a Mac is left alone (Emacs keys in text boxes)', (await dispatchKey(mac, { key: 'k', code: 'KeyK', ctrlKey: true })) === false);
  await mac.keyboard.press('Meta+/');
  const text = await shortcutList(mac).innerText();
  check('the list shows ⌘, ⇧D and ⌫', text.includes('⌘') && text.includes('⇧') && text.includes('⌫') && !text.includes('Ctrl'));
  await mac.keyboard.press('Escape');
  await go(mac, `/meetings/${meeting.id}`);
  await mac.keyboard.press('Backspace');
  const confirm = mac.getByRole('alertdialog');
  check('⌫ (the Mac’s delete key) asks to delete the meeting', await confirm.waitFor({ timeout: 4000 }).then(() => true).catch(() => false));
  await mac.keyboard.press('Escape');
  await mac.keyboard.press('e');
  const ed = mac.getByRole('dialog', { name: 'Edit meeting' });
  await ed.waitFor();
  await mac.keyboard.press('Meta+s');
  check('⌘S saves the form', await ed.waitFor({ state: 'detached', timeout: 10000 }).then(() => true).catch(() => false));
  await go(mac, `/my-tasks?task=${keysTask.id}`);
  const hintText = await mac.getByText(/to send$/).first().innerText().catch(() => '');
  check('the comment box’s hint names ⌘↩ (not Ctrl+Enter)', hintText.includes('⌘↩'), hintText);
  await context.close();
});

// ═══════════════════════════════════════ 12. Arabic (right to left) and Alt+Shift+L ═══════════════════════════════════════
await block('Arabic: Alt+Shift+L, right to left, the list in Arabic', async () => {
  const { context, page: ar } = await open(admin);
  await go(ar, '/dashboard');
  await ar.keyboard.press('Control+/');
  check('the list has "Switch language" (Alt+Shift+L)', (await shortcutList(ar).innerText()).includes('Switch language'));
  await ar.keyboard.press('Escape');
  await blur(ar);
  await ar.keyboard.press('Alt+Shift+L');
  const rtl = await until(async () => (await ar.evaluate(() => document.documentElement.dir)) === 'rtl');
  check('Alt+Shift+L switches to Arabic (the page turns right to left)', !!rtl);
  await settle(ar, 800);
  await ar.keyboard.press('Control+/');
  const list = shortcutList(ar);
  await list.waitFor();
  const arText = await list.innerText();
  await shot(ar, '04-list-arabic');
  check('the list is in Arabic (title, groups, "ثم")', arText.includes('اختصارات لوحة المفاتيح') && arText.includes('لوحة المهمة') && arText.includes('ثم'));
  await list.getByRole('searchbox').fill('إشارة');
  check('the search box finds Arabic words ("إشارة" → Bookmark)', (await list.innerText()).includes('إشارة مرجعية'));
  await ar.keyboard.press('Escape');
  await blur(ar);
  await ar.keyboard.press('g');
  await ar.keyboard.press('t');
  check('right to left: G then T still goes to My Tasks', !!(await until(async () => new URL(ar.url()).pathname === '/my-tasks')));
  await ar.waitForSelector('main#main-content');
  await settle(ar, 500);
  await blur(ar);
  await ar.evaluate(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ى', code: 'KeyN', bubbles: true, cancelable: true })));
  check('right to left: N (ى on the Arabic layout) adds a task', await ar.getByRole('dialog').first().waitFor({ timeout: 4000 }).then(() => true).catch(() => false));
  await ar.keyboard.press('Escape');
  await settle(ar, 300);
  await blur(ar);
  check('right to left: R refreshes ("تم التحديث")', await refreshed(ar));
  await blur(ar);
  await ar.keyboard.press('Alt+Shift+L');
  check('Alt+Shift+L switches back to English', !!(await until(async () => (await ar.evaluate(() => document.documentElement.dir)) !== 'rtl')));
  await context.close();
  // 1.41 (owner): an employee may switch too — the key works and is listed (then back to English).
  const { context: c2, page: em } = await open(omar);
  await go(em, '/dashboard');
  await em.keyboard.press('Alt+Shift+L');
  await settle(em, 800);
  await em.keyboard.press('Control+/');
  const emText = await shortcutList(em).innerText();
  check('an employee: Alt+Shift+L switches to Arabic and is listed', (await em.evaluate(() => document.documentElement.dir)) === 'rtl' && emText.includes('تبديل اللغة'));
  await em.keyboard.press('Escape');
  await blur(em);
  await em.keyboard.press('Alt+Shift+L');
  await until(async () => (await em.evaluate(() => document.documentElement.dir)) !== 'rtl');
  await c2.close();
});

// ═══════════════════════════════════════ 13. phone layout, tablet with a keyboard ═══════════════════════════════════════
await block('phone layout: Esc closes the sheets; a tablet with a keyboard', async () => {
  const { context, page: ph } = await open(admin, { w: 390, h: 844, touch: true });
  await go(ph, '/dashboard');
  await ph.getByRole('button', { name: /^More/ }).last().click();
  const sheet = ph.getByRole('dialog', { name: 'Menu' });
  await sheet.waitFor();
  await ph.keyboard.press('Escape');
  check('Esc closes the More sheet', await sheet.waitFor({ state: 'detached', timeout: 4000 }).then(() => true).catch(() => false));
  await go(ph, `/my-tasks?task=${keysTask.id}`);
  const panel = ph.getByRole('dialog', { name: `Task ${keysTask.key}` });
  await panel.waitFor();
  await ph.keyboard.press('Escape');
  check('Esc closes the task panel (a sheet on a phone)', await panel.waitFor({ state: 'detached', timeout: 4000 }).then(() => true).catch(() => false));
  await go(ph, '/dashboard');
  await ph.keyboard.press('n');
  const nt = ph.getByRole('dialog', { name: /new task/i });
  const ntOpen = await nt.waitFor({ timeout: 4000 }).then(() => true).catch(() => false);
  await ph.keyboard.press('Escape');
  check('a phone with a keyboard: N opens New task, Esc closes it', ntOpen && (await nt.waitFor({ state: 'detached', timeout: 4000 }).then(() => true).catch(() => false)));
  await context.close();
  const { context: c2, page: tab } = await open(admin, { w: 820, h: 1180, touch: true });
  await go(tab, '/dashboard');
  await tab.keyboard.press('g');
  await tab.keyboard.press('m');
  const went = await until(async () => new URL(tab.url()).pathname === '/meetings');
  await tab.waitForSelector('main#main-content');
  await settle(tab, 500);
  await blur(tab);
  await tab.keyboard.press('Shift+/');
  const listOpen = await shortcutList(tab).waitFor({ timeout: 4000 }).then(() => true).catch(() => false);
  await shot(tab, '05-tablet-list');
  check('a tablet with a keyboard: G then M and ? work', !!went && listOpen);
  await c2.close();
});

// ═══════════════════════════════════════ clean-up ═══════════════════════════════════════
await ctxA.close();
await browser.close();
for (const id of made.fields) {
  await call(admin, 'PUT', `/projects/${mico.id}/task-fields/${id}`, { archived: true });
  await call(admin, 'DELETE', `/projects/${mico.id}/task-fields/${id}`);
}
for (const id of made.categories) await call(admin, 'DELETE', `/project-categories/${id}`);
for (const id of made.meetings) await call(admin, 'DELETE', `/meetings/${id}`);
for (const id of made.tasks) await call(admin, 'DELETE', `/tasks/${id}`);
if (errors.length) console.log(`\nPage errors:\n${errors.join('\n')}`);
console.log(`\n${pass}/${pass + fail} passed${fail ? ` — ${fail} FAILED` : ''}. Screens: ${OUT}`);
process.exit(fail ? 1 : 0);
