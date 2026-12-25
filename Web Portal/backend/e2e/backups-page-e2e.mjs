/* global process, console, fetch, document, window, FormData, Blob */
// Backup and recovery (23 Dec 2026) end to end, in a real Chrome against a local server: an administrator opens
// Admin → Backups, saves the settings (and they are applied: fewer copies are kept, a "copy made" notice is sent),
// makes a copy with Back up now, checks a copy, sees a damaged copy refused, deletes a copy by hand, and restores a copy through the dialog
// (RESTORE + password): the site pauses ("The site is being restored"), the data and files made after the copy are
// gone, the ones from before are back, everyone is signed out, and administrators are told. An employee and a
// Manager can't read or do any of it. Then every width in English and Arabic, light and dark.
//
//   node "Web Portal/backend/e2e/backups-page-e2e.mjs" --base http://localhost:4710 --db mysql://… --mail <outbox dir> --backups <backup dir>
//        [--google]           the server has the stand-in Google (modules/backups/fake-google.ts) set up: connects to it and looks at its space
//        [--channel msedge]   another installed browser than Chrome
//        [--only choices]     the settings and the sizes only (no copies are damaged, deleted or restored)
//
// - The server serves the built website and the API on --base, seeded with prisma/seed.ts, EMAIL_OUTBOX_DIR = --mail,
//   BACKUP_DIR = --backups, on a database of its OWN (the restore replaces everything in it).
// - --channel msedge uses Edge instead of Chrome; --restore-minutes 30 waits longer for each restore (a busy computer);
//   --skip-everything leaves out the first, whole restore (quicker, to try the rest).
// - Screens: BACKUPS_E2E_OUT, default C:/mico-dev/tmp/bk2/shots. Exit code 0 = all passed.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const RESTORE_MS = Number(arg('restore-minutes', '10')) * 60_000;
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4710').replace(/\/+$/, '');
const DB_URL = arg('db', 'mysql://mico:mico@127.0.0.1:3594/bk2_e2e');
const MAIL = path.resolve(arg('mail', 'C:/mico-dev/tmp/bk2/srv-e2e/mail'));
const BACKUPS = path.resolve(arg('backups', 'C:/mico-dev/tmp/bk2/srv-e2e/backups'));
const uploadsDir = path.join(path.dirname(BACKUPS), 'uploads');
const OUT = path.resolve(process.env.BACKUPS_E2E_OUT || 'C:/mico-dev/tmp/bk2/shots');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);
const AXE = fs.readFileSync(process.env.AXE_PATH || 'D:/mico-release/audit-tools/node_modules/axe-core/axe.min.js', 'utf8');
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];
const backendRequire = createRequire(path.resolve(here, '../package.json'));
const { PrismaClient } = backendRequire('@prisma/client');
const { PrismaMariaDb } = backendRequire('@prisma/adapter-mariadb');
const prisma = new PrismaClient({ adapter: new PrismaMariaDb(DB_URL) });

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
    console.log(`FAIL ${title}: ${e?.message?.slice(0, 1800) ?? e}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function login(identifier) {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: PASSWORD, acceptChallenge: true }) });
  const body = await r.json();
  if (!body?.data?.accessToken) throw new Error(`API sign-in as ${identifier} failed (${r.status})`);
  return body.data;
}
const api = async (session, method, p, body) => {
  const isForm = body instanceof FormData;
  const r = await fetch(`${BASE}/api/v1${p}`, { method, headers: { ...(session ? { authorization: `Bearer ${session.accessToken}` } : {}), ...(body && !isForm ? { 'content-type': 'application/json' } : {}) }, body: body ? (isForm ? body : JSON.stringify(body)) : undefined });
  const text = await r.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  return { status: r.status, body: json };
};
const must = (r, what) => {
  if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body?.data;
};
const KB = 1024;
const only = arg('only', '') === 'choices';
const SAVED = { automatic: true, frequency: '6h', hour: 5, weekDay: 0, keepDaily: 5, keepWeekly: 2, keepManual: 2, driveCopy: true, notifySuccess: true, monthDay: 1, keepHourly: 24, keepMonthly: 0 };
const DEFAULTS = { automatic: true, frequency: 'daily', hour: 2, weekDay: 0, keepDaily: 7, keepWeekly: 4, keepManual: 3, driveCopy: true, notifySuccess: false, monthDay: 1, keepHourly: 24, keepMonthly: 0 };

// ─────────────────────────────────────────── set-up ──────────────────────────────
let admin = await login('admin');
const omar = await login('omar'); // an employee
const hana = await login('hana'); // a company Manager
const setLocale = (session, locale) => api(session, 'PUT', '/users/me/preferences', { locale });
await setLocale(admin, 'en');
// "Complete your profile" opens by itself once for each account: have it done with, so it never covers this page.
for (const s of [admin, omar, hana]) await api(s, 'POST', '/users/me/profile-setup/shown', {});
const stamp = Date.now().toString(36).slice(-4).toUpperCase();
const project = must(await api(admin, 'POST', '/projects', { name: `Contoso tower ${stamp}`, code: `BK${stamp}`, color: '#1E5A8B', status: 'ACTIVE' }), 'project');
const columns = must(await api(admin, 'GET', `/projects/${project.id}/columns`), 'columns').filter((c) => c.enabled !== false).sort((a, b) => a.position - b.position);
const newTask = async (title) => must(await api(admin, 'POST', '/tasks', { title, projectId: project.id, columnId: columns[0].id, assigneeIds: [admin.user.id] }), `task ${title}`);
const upload = async (taskId, name, bytes) => {
  const form = new FormData();
  form.append('file', new Blob([Buffer.alloc(bytes, 'a')], { type: 'text/plain' }), name);
  return must(await api(admin, 'POST', `/tasks/${taskId}/attachments`, form), `upload ${name}`);
};
const before = await newTask(`Contoso slab before the copy ${stamp}`);
await upload(before.id, `before-${stamp}.txt`, 40 * KB);
const overview = async () => must(await api(admin, 'GET', '/backups'), 'overview');
const backupNow = async () => {
  // A copy is "made" a moment before it is also in Google Drive: until then the next one is refused (409).
  let started = await api(admin, 'POST', '/backups');
  for (let i = 0; started.status === 409 && i < 60; i++) { await sleep(1000); started = await api(admin, 'POST', '/backups'); }
  must(started, 'back up now');
  for (let i = 0; i < 120; i++) { await sleep(1000); const o = await overview(); if (!o.running && !o.copies.some((c) => c.checking)) return o; }
  throw new Error('the backup did not finish');
};
const mailText = () => (fs.existsSync(MAIL) ? fs.readdirSync(MAIL, { recursive: true }).filter((f) => fs.statSync(path.join(MAIL, String(f))).isFile()).map((f) => fs.readFileSync(path.join(MAIL, String(f)), 'utf8')).join('\n') : '');
const notices = async (type) => (must(await api(admin, 'GET', '/notifications?limit=100'), 'notices') ?? []).filter((x) => x.type === type);
must(await api(admin, 'PUT', '/backups/settings', DEFAULTS), 'default settings');

const browser = await chromium.launch({ channel: arg('channel', 'chrome'), headless: !flag('headed') });
async function contextFor(session, { width = 1440, height = 900, lang = 'en', theme = 'light', phone = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', bypassCSP: true, colorScheme: theme, serviceWorkers: 'block', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  await ctx.addInitScript(({ s, l, th }) => {
    if (window !== window.top || sessionStorage.getItem('e2e.ready')) return;
    localStorage.setItem('mico360.theme', th);
    localStorage.setItem('mico360.lang', l);
    localStorage.setItem('mico360.accessToken', s.accessToken);
    localStorage.setItem('mico360.refreshToken', s.refreshToken);
    localStorage.setItem('mico360.user', JSON.stringify(s.user));
    sessionStorage.setItem('e2e.ready', '1');
  }, { s: session, l: lang, th: theme });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { ctx, page, errors };
}
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true }).catch(() => {});
const open = async (page) => {
  await page.goto(`${BASE}/admin/backups`);
  await page.locator('[data-backups-page] [data-backups-section="history"]').waitFor({ timeout: 30000 });
};
async function axeCheck(page, name, scope = 'main') {
  await page.addScriptTag({ content: AXE });
  const v = await page.evaluate(async (sel) => (await window.axe.run(document.querySelector(sel) ?? document, { resultTypes: ['violations'] })).violations.map((x) => `${x.id} (${x.impact}): ${x.nodes.slice(0, 3).map((q) => `${q.target} ${q.failureSummary?.slice(0, 120)}`).join(' ; ')}`), scope);
  check(`${name}: no accessibility problems (axe)`, v.length === 0, v.join(' | '));
}
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const region = (page, name) => page.getByRole('region', { name, exact: true });

const main = await contextFor(admin);
const page = main.page;

await block('The page', async () => {
  await page.goto(`${BASE}/dashboard`);
  const link = page.getByRole('link', { name: 'Backups', exact: true }).first();
  await link.waitFor({ timeout: 30000 });
  await link.click();
  await page.waitForURL(/\/admin\/backups$/, { timeout: 15000 });
  await page.locator('[data-backups-page] [data-backups-section="history"]').waitFor({ timeout: 30000 });
  check('the Admin menu opens Backups', page.url().endsWith('/admin/backups'));
  check('the tab title is the page', /Backups/.test(await page.title()), await page.title());
  for (const name of ['Status', 'Copies', 'Settings', 'Google Drive', 'Restore history']) check(`section "${name}" is there`, (await region(page, name).count()) === 1);
  if (!only) check('no copies yet: says so', (await region(page, 'Copies').innerText()).includes('No copies yet'));
  if (!only) check('no restore yet: says so', (await region(page, 'Restore history').innerText()).includes('No copy has been restored'));
  await shot(page, '01-empty');
  await page.goto(`${BASE}/admin/settings`);
  const card = page.getByRole('link', { name: 'Open Backups', exact: true });
  await card.waitFor({ timeout: 30000 });
  await card.click();
  await page.waitForURL(/\/admin\/backups$/, { timeout: 15000 });
  check('System Settings still leads to Backups', page.url().endsWith('/admin/backups'));
});

await block('Settings: saved and applied', async () => {
  await open(page);
  const form = region(page, 'Settings');
  await form.getByLabel('How often').selectOption('6h');
  await form.getByLabel(/^Start time/).selectOption('5');
  check('the form says when copies start', (await form.locator('[data-schedule-summary]').innerText()) === 'Every 6 hours: 05:00, 11:00, 17:00, 23:00', await form.locator('[data-schedule-summary]').innerText());
  await form.getByLabel('Daily copies').fill('5');
  await form.getByLabel('Weekly copies').fill('2');
  await form.getByLabel('Copies made with Back up now').fill('2');
  check('the space note counts the copies', /keeps up to 9 copies/.test(await form.locator('[data-space-estimate]').innerText()), await form.locator('[data-space-estimate]').innerText());
  await form.getByLabel('Tell administrators when a backup is made').check();
  await form.getByRole('button', { name: 'Save backup settings' }).click();
  await form.getByText('Backup settings saved.').waitFor({ timeout: 10000 });
  const o = await overview();
  check('the server holds the chosen settings', JSON.stringify(o.settings) === JSON.stringify(SAVED), JSON.stringify(o.settings));
  const next = new Date(o.nextRunAt);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: o.nightly.timeZone }).format(next));
  check('the next automatic backup is at one of the chosen hours', [5, 11, 17, 23].includes(hour) && next.getTime() > Date.now(), o.nextRunAt);
  await page.reload();
  await page.locator('[data-backups-section="settings"]').waitFor({ timeout: 30000 });
  check('after a reload the form shows what was saved', (await region(page, 'Settings').getByLabel('How often').inputValue()) === '6h' && (await region(page, 'Settings').getByLabel('Daily copies').inputValue()) === '5');
  check('Status shows the new schedule', (await region(page, 'Status').innerText()).includes('Every 6 hours: 05:00, 11:00, 17:00, 23:00'));
  check('a number out of range is refused by the server (400)', (await api(admin, 'PUT', '/backups/settings', { ...SAVED, keepDaily: 0 })).status === 400);
  check('an unknown setting is refused by the server (400)', (await api(admin, 'PUT', '/backups/settings', { ...SAVED, hourly: true })).status === 400);
});

await block('Every hour, once a month, and monthly copies', async () => {
  await open(page);
  const form = region(page, 'Settings');
  const save = async () => {
    const put = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/backups/settings'));
    await form.getByRole('button', { name: 'Save backup settings' }).click();
    check('… the server accepts it', (await put).status() === 200);
    await form.getByText('Backup settings saved.').waitFor({ timeout: 10000 });
    return overview();
  };
  await form.getByLabel('How often').selectOption('hourly');
  check('every hour: no start time to choose', (await form.getByLabel(/^Start time/).count()) === 0);
  check('the form says when copies start', (await form.locator('[data-schedule-summary]').innerText()) === 'Every hour, on the hour');
  await form.getByLabel('Hourly copies').fill('6');
  check('the hourly copies are counted: 6 + 5 + 2 + 0 + 2', /keeps up to 15 copies/.test(await form.locator('[data-space-estimate]').innerText()), await form.locator('[data-space-estimate]').innerText());
  let o = await save();
  const next = new Date(o.nextRunAt);
  check('the next automatic backup is at the next full hour', next.getUTCMinutes() === 0 && next.getTime() > Date.now() && next.getTime() - Date.now() <= 3_600_000, o.nextRunAt);
  check('Status shows it', (await region(page, 'Status').getByText('Every hour, on the hour').waitFor({ timeout: 10000 }).then(() => true, () => false)));
  // A page still open from the version before sends none of the new fields.
  const old = Object.fromEntries(Object.entries({ ...o.settings, keepDaily: 4 }).filter(([k]) => !['monthDay', 'keepHourly', 'keepMonthly'].includes(k)));
  must(await api(admin, 'PUT', '/backups/settings', old), 'settings from the older page');
  o = await overview();
  check('an older page can still save, and the new choices stay as saved', o.settings.keepDaily === 4 && o.settings.frequency === 'hourly' && o.settings.keepHourly === 6, JSON.stringify(o.settings));
  await page.reload();
  await page.locator('[data-backups-section="history"]').waitFor({ timeout: 30000 });
  await form.getByLabel('How often').selectOption('monthly');
  check('once a month: days 1 to 28 only', (await form.getByLabel('Day of the month').locator('option').count()) === 28);
  await form.getByLabel('Day of the month').selectOption('28');
  await form.getByLabel(/^Start time/).selectOption('23');
  await form.getByLabel('Monthly copies').fill('12');
  check('the form says when copies start', (await form.locator('[data-schedule-summary]').innerText()) === 'Once a month, on day 28 at 23:00', await form.locator('[data-schedule-summary]').innerText());
  o = await save();
  const when = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { day: 'numeric', hour: '2-digit', hourCycle: 'h23', timeZone: o.nightly.timeZone }).formatToParts(new Date(o.nextRunAt)).map((p) => [p.type, p.value]));
  check('the next automatic backup is on day 28 at 23:00', Number(when.day) === 28 && Number(when.hour) === 23, o.nextRunAt);
  await page.reload();
  await page.locator('[data-backups-section="history"]').waitFor({ timeout: 30000 });
  check('after a reload the form shows it', (await form.getByLabel('Day of the month').inputValue()) === '28' && (await form.getByLabel('Monthly copies').inputValue()) === '12');
  for (const wrong of [{ monthDay: 29 }, { keepHourly: 49 }, { keepMonthly: 25 }, { frequency: 'yearly' }]) check(`refused by the server (400): ${JSON.stringify(wrong)}`, (await api(admin, 'PUT', '/backups/settings', { ...SAVED, ...wrong })).status === 400);
  const audit = await prisma.auditLog.findFirst({ where: { module: 'backups', action: 'backup.settings' }, orderBy: { createdAt: 'desc' } });
  check('the audit log has who changed it, from what and to what', audit?.userId === admin.user.id && audit.oldValue?.frequency === 'hourly' && audit.newValue?.frequency === 'monthly' && audit.newValue?.keepMonthly === 12, JSON.stringify(audit?.newValue));
  must(await api(admin, 'PUT', '/backups/settings', SAVED), 'the settings from before');
});

if (flag('google')) {
  await block('Google Drive: the room there', async () => {
    await open(page);
    await region(page, 'Google Drive').getByRole('button', { name: 'Connect Google Drive' }).click();
    await page.getByText('Google Drive is connected. Each new copy will also go there.').waitFor({ timeout: 30000 });
    const text = (await page.locator('[data-drive-space]').innerText()).trim();
    check('used and total space are shown', text === 'Google Drive space: 3 GB of 15 GB used.', text);
  });
}

if (!only) {
let good; // the copy that is restored later
await block('Back up now, and every new copy is checked', async () => {
  const mailBefore = mailText().length;
  await open(page);
  await page.locator('[data-back-up-now]').click();
  await page.getByText('The copy is ready.').waitFor({ timeout: 120000 });
  // The page may have read the list in the very moment of the check, and then doesn't read it again by itself: once
  // the server has the result, open it afresh.
  for (let i = 0; i < 60; i++) { const [c] = (await overview()).copies; if (c?.check && !c.checking) break; await sleep(1000); }
  await open(page);
  const row = page.locator('[data-copy]').first();
  await row.locator('[data-check="ok"]').waitFor({ timeout: 60000 });
  const o = await overview();
  good = o.copies[0];
  check('one copy is kept, made with Back up now', o.copies.length === 1 && good.kind === 'manual');
  check('the new copy was checked by itself', good.check?.status === 'OK');
  check('the copy’s file is in the backup folder', fs.existsSync(path.join(BACKUPS, good.fileName)));
  check('the row says Checked', /Checked \(/.test(await row.innerText()), await row.innerText());
  check('Status shows the last backup', !(await region(page, 'Status').innerText()).includes('No copies yet'));
  let told = [];
  for (let i = 0; i < 15; i++) { told = (await notices('BACKUP')).filter((x) => x.title === 'A backup copy was made'); if (told.length) break; await sleep(1000); }
  check('"Tell administrators" is on: a bell notice says a copy was made', told.length === 1, String(told.length));
  check('and an email went to the outbox', mailText().slice(mailBefore).includes('A backup copy was made'));
  await shot(page, '02-one-copy');
});

await block('Check this copy', async () => {
  const at = good.check.at;
  await sleep(1100);
  await page.locator(`[data-copy="${good.id}"]`).getByRole('button', { name: /^Check the copy of/ }).click();
  let c = null;
  for (let i = 0; i < 60; i++) { await sleep(1000); c = (await overview()).copies.find((x) => x.id === good.id); if (c?.check && c.check.at !== at && !c.checking) break; }
  check('the copy was read back again, and passed', c?.check?.status === 'OK' && c.check.at !== at, JSON.stringify(c?.check));
  await page.locator(`[data-copy="${good.id}"] [data-check="ok"]`).waitFor({ timeout: 20000 });
  check('the row shows the new check', true);
});

// Data and a file made AFTER the copy: the restore must take them away.
const after = await newTask(`Fabrikam fit-out after the copy ${stamp}`);
await upload(after.id, `after-${stamp}.txt`, 30 * KB);
await upload(before.id, `after-on-old-task-${stamp}.txt`, 20 * KB);

await block('The keep counts are applied, and a damaged copy can’t be restored', async () => {
  await backupNow();
  const o3 = await backupNow();
  const manual = o3.copies.filter((c) => c.kind === 'manual');
  check('only the 2 newest copies made by hand are kept (the setting)', manual.length === 2, String(manual.length));
  check('the oldest copy’s file was removed from the folder', !fs.existsSync(path.join(BACKUPS, good.fileName)));
  // The copy to restore later: the older of the two (made after the "after" data — so one more is needed).
  // Damage the newest on the disk.
  const bad = manual[0];
  const file = path.join(BACKUPS, bad.fileName);
  const bytes = fs.readFileSync(file);
  for (let i = 0; i < 64; i++) bytes[Math.floor(bytes.length / 2) + i] ^= 0xff;
  fs.writeFileSync(file, bytes);
  await open(page);
  const row = page.locator(`[data-copy="${bad.id}"]`);
  await row.getByRole('button', { name: /^Check the copy of/ }).click();
  await row.locator('[data-check="damaged"]').waitFor({ timeout: 60000 });
  check('the damaged copy is marked Damaged', (await row.innerText()).includes('Damaged'));
  check('its Restore button is off', await row.getByRole('button', { name: /^Restore the copy of/ }).isDisabled());
  const refused = await api(admin, 'POST', '/backups/restore-now', { copyId: bad.id, word: 'RESTORE', password: PASSWORD });
  check('the server refuses to restore it too (409)', refused.status === 409 && /damaged/.test(refused.body?.error?.message ?? ''), `${refused.status} ${refused.body?.error?.message}`);
  await shot(page, '03-damaged');
});

await block('Delete a copy by hand, never the last good one', async () => {
  const [bad, kept] = (await overview()).copies; // the damaged newest, and the only good one
  await open(page);
  const rowOf = (c) => page.locator(`[data-copy="${c.id}"]`);
  const button = (c) => rowOf(c).getByRole('button', { name: /^Delete the copy of/ });
  check('the only good copy’s Delete is off, and says why', (await button(kept).isDisabled()) && (await button(kept).getAttribute('title')) === 'This is the only good copy, so it can’t be deleted. Make a new one first.', await button(kept).getAttribute('title'));
  const last = await api(admin, 'DELETE', `/backups/${kept.id}`);
  check('the server refuses to delete it too (409), in plain words', last.status === 409 && last.body?.error?.code === 'BACKUP_LAST_COPY', `${last.status} ${last.body?.error?.message}`);
  await setLocale(admin, 'ar');
  const lastAr = await api(admin, 'DELETE', `/backups/${kept.id}`);
  await setLocale(admin, 'en');
  check('… and in Arabic for an Arabic reader', /النسخة السليمة الوحيدة/.test(lastAr.body?.error?.message ?? ''), lastAr.body?.error?.message);
  await button(bad).click();
  const dialog = page.getByRole('alertdialog', { name: 'Delete this backup copy?' });
  await dialog.waitFor({ timeout: 10000 });
  check('it asks first: which copy, and that it can’t be undone', /\d\d:\d\d, /.test(await dialog.innerText()) && (await dialog.innerText()).includes('This can’t be undone'), await dialog.innerText());
  await axeCheck(page, 'the delete dialog', '[role="alertdialog"]');
  await shot(page, '03b-delete');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached', timeout: 5000 });
  check('Escape keeps the copy', fs.existsSync(path.join(BACKUPS, bad.fileName)));
  await button(bad).click();
  await dialog.getByRole('button', { name: 'Delete the copy' }).click();
  await page.getByText(/^The copy of .* is deleted\.$/).waitFor({ timeout: 15000 });
  await rowOf(bad).waitFor({ state: 'detached', timeout: 15000 });
  check('deleted: the row and the file are gone, the other copy stays', !fs.existsSync(path.join(BACKUPS, bad.fileName)) && fs.existsSync(path.join(BACKUPS, kept.fileName)) && (await overview()).copies.length === 1);
  check('a second delete of it: 404', (await api(admin, 'DELETE', `/backups/${bad.id}`)).status === 404);
  const audit = await prisma.auditLog.findFirst({ where: { module: 'backups', action: 'backup.delete', entityId: bad.id } });
  check('the audit log says who deleted which copy', audit?.userId === admin.user.id && JSON.stringify(audit.oldValue).includes(bad.fileName), JSON.stringify(audit));
  await page.goto(`${BASE}/admin/audit`);
  check('the Audit Logs page says it in words', await page.getByText('Deleted a backup copy').first().waitFor({ timeout: 20000 }).then(() => true, () => false), page.url());
});

await block('Who may use it, and what the server refuses', async () => {
  const anyCopy = (await overview()).copies[0].id;
  const calls = [['GET', '/backups'], ['POST', '/backups'], ['PUT', '/backups/settings', DEFAULTS], ['POST', `/backups/${anyCopy}/check`], ['POST', `/backups/${anyCopy}/download-link`], ['DELETE', `/backups/${anyCopy}`], ['POST', '/backups/restore-now', { copyId: anyCopy, word: 'RESTORE', password: PASSWORD }], ['GET', `/backups/${anyCopy}/files`], ['POST', '/backups/restore-now', { copyId: anyCopy, word: 'RESTORE', password: PASSWORD, scope: 'files', files: ['files/x'] }], ['POST', '/backups/restore-now', { copyId: anyCopy, word: 'RESTORE', password: PASSWORD, scope: 'database' }]];
  for (const [who, s] of [['an employee', omar], ['a Manager', hana]]) {
    const got = [];
    for (const [method, p, body] of calls) got.push((await api(s, method, p, body)).status);
    check(`${who} gets 403 from every backup address`, got.every((x) => x === 403), got.join(','));
  }
  const out = [];
  for (const [method, p, body] of calls) out.push((await api(null, method, p, body)).status);
  check('without signing in: 401 from every one', out.every((x) => x === 401), out.join(','));
  check('the settings were not changed by them', JSON.stringify((await overview()).settings) === JSON.stringify(SAVED));
  for (const [who, s] of [['an employee', omar], ['a Manager', hana]]) {
    const c = await contextFor(s);
    await c.page.goto(`${BASE}/admin/backups`);
    await c.page.waitForLoadState('networkidle').catch(() => {});
    await sleep(1500);
    check(`${who} who types the address doesn’t get the page`, (await c.page.locator('[data-backups-page]').count()) === 0, c.page.url());
    check(`${who} has no Backups in the menu`, (await c.page.getByRole('link', { name: 'Backups', exact: true }).count()) === 0);
    await c.ctx.close();
  }
  const word = await api(admin, 'POST', '/backups/restore-now', { copyId: anyCopy, word: 'restore', password: PASSWORD });
  check('the wrong word is refused (400)', word.status === 400, String(word.status));
  const pw = await api(admin, 'POST', '/backups/restore-now', { copyId: anyCopy, word: 'RESTORE', password: 'not my password' });
  check('the wrong password is refused (403), in plain words', pw.status === 403 && pw.body?.error?.message === 'That is not your password. Nothing was changed.', `${pw.status} ${pw.body?.error?.message}`);
  const mixed = await api(admin, 'POST', '/backups/restore-now', { copyId: anyCopy, word: 'RESTORE', password: PASSWORD, files: ['files/x'] });
  check('files without "only chosen files" are refused (400), never taken for a whole restore', mixed.status === 400, `${mixed.status} ${mixed.body?.error?.message}`);
  const gone = await api(admin, 'POST', '/backups/restore-now', { copyId: 'no-such-copy', word: 'RESTORE', password: PASSWORD });
  check('a copy that is not kept is refused (404)', gone.status === 404, String(gone.status));
  check('nothing was restored by any of that', (await overview()).restore.history.length === 0 && (await overview()).restore.current === null);
  check('the site was never paused', (await (await fetch(`${BASE}/api/v1/restore-status`)).json()).data.restoring === false);
});

// The copy that is restored: made now — it holds "before", NOT what is made after this line.
// (The "after" task above is deleted first, so the copy is from before it; it is made again after the copy.)
must(await api(admin, 'DELETE', `/tasks/${after.id}`), 'remove the after task');
const copyToRestore = (await backupNow()).copies.filter((c) => c.kind === 'manual')[0];
const late = await newTask(`Northwind handover after the copy ${stamp}`);
const lateFile = await upload(late.id, `late-${stamp}.txt`, 30 * KB);
const lateOnOld = await upload(before.id, `late-on-old-task-${stamp}.txt`, 20 * KB);
const filesOnDisk = () => fs.readdirSync(uploadsDir, { recursive: true }).filter((f) => fs.statSync(path.join(uploadsDir, String(f))).isFile()).length;
const filesBeforeRestore = filesOnDisk();

if (!flag('skip-everything')) await block('One-click Restore, through the dialog', async () => {
  const mailBefore = mailText().length;
  await open(page);
  const row = page.locator(`[data-copy="${copyToRestore.id}"]`);
  const trigger = row.getByRole('button', { name: /^Restore the copy of/ });
  await trigger.click();
  const dialog = page.getByRole('alertdialog', { name: 'Restore this copy?' });
  await dialog.waitFor({ timeout: 10000 });
  const text = await dialog.innerText();
  check('the dialog says the whole site goes back to the copy’s date', /The whole site goes back to how it was on \d{1,2} \w{3} \d{4}, \d\d:\d\d\./.test(text), text.slice(0, 200));
  check('and what is lost', text.includes('Everything added or changed after that is lost'));
  check('and that a safety backup is made first', text.includes('safety backup of today’s data is made'));
  const all = dialog.getByRole('radio', { name: 'Everything' });
  check('Everything is chosen, and focus starts there', (await all.isChecked()) && (await all.evaluate((el) => el === document.activeElement)));
  const go = dialog.getByRole('button', { name: 'Restore this copy' });
  check('the button is off until the word and the password are typed', await go.isDisabled());
  await axeCheck(page, 'the restore dialog', '[data-restore-dialog]');
  await shot(page, '04-dialog');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached', timeout: 5000 });
  check('Escape closes it and focus returns to the Restore button', await trigger.evaluate((el) => el === document.activeElement));
  await trigger.click();
  await dialog.waitFor({ timeout: 10000 });
  await dialog.getByLabel(/Type RESTORE to confirm/).fill('restore');
  await dialog.getByLabel(/Your password/).fill(PASSWORD);
  check('"restore" in small letters does not switch the button on', await go.isDisabled());
  await dialog.getByLabel(/Type RESTORE to confirm/).fill('RESTORE');
  await dialog.getByLabel(/Your password/).fill('not my password');
  await go.click();
  await dialog.getByRole('alert').waitFor({ timeout: 10000 });
  check('a wrong password is said in the dialog, which stays open', (await dialog.getByRole('alert').innerText()) === 'That is not your password. Nothing was changed.');
  await dialog.getByLabel(/Your password/).fill(PASSWORD);
  await go.click();

  // The site pauses: the full-page screen, and the API answers 503 to everything but health and the status.
  const screen = page.locator('[data-site-restoring]');
  await screen.waitFor({ timeout: 120000 });
  check('"The site is being restored" covers the page', (await screen.innerText()).includes('The site is being restored'));
  await shot(page, '05-paused');
  const during = await api(admin, 'GET', '/tasks?limit=1');
  const status = await (await fetch(`${BASE}/api/v1/restore-status`)).json();
  const health = await fetch(`${BASE}/api/v1/health`);
  if (status.data.restoring) {
    check('while paused the API answers 503 "the site is being restored"', during.status === 503 && during.body?.error?.code === 'SITE_RESTORING', `${during.status} ${during.body?.error?.code}`);
    check('the liveness check still answers', health.status === 200, String(health.status));
    check('the website’s own files are still served', (await fetch(`${BASE}/`)).status === 200);
  } else {
    check('the pause was seen by the test (the restore ended before it could ask)', false, 'the restore was too quick to probe');
  }
  // It ends by itself: the page loads again and asks to sign in.
  await page.waitForURL(/\/login/, { timeout: RESTORE_MS });
  check('when it is over the page opens again at the sign-in page (everyone was signed out)', /\/login/.test(page.url()), page.url());
  check('the pause is over', (await (await fetch(`${BASE}/api/v1/restore-status`)).json()).data.restoring === false);
  check('the administrator’s old sign-in no longer works (401)', (await api(admin, 'GET', '/tasks?limit=1')).status === 401);
  check('nor does the employee’s', (await api(omar, 'GET', '/tasks?limit=1')).status === 401);
  await shot(page, '06-signed-out');

  admin = await login('admin');
  check('the task made after the copy is gone', (await api(admin, 'GET', `/tasks/${late.id}`)).status === 404);
  const old = await api(admin, 'GET', `/tasks/${before.id}`);
  check('the task from before the copy is there', old.status === 200 && old.body?.data?.title === before.title, String(old.status));
  const files = must(await api(admin, 'GET', `/tasks/${before.id}/attachments`), 'attachments').map((a) => a.filename);
  const kept = must(await api(admin, 'GET', `/tasks/${before.id}/attachments`), 'attachments').find((a) => a.filename.startsWith('before-'));
  const got = kept ? await fetch(`${BASE}${kept.url}`) : null;
  check('the file from before the copy opens, whole', got?.status === 200 && (await got.arrayBuffer()).byteLength === 40 * KB, String(got?.status));
  check('its file from before the copy is listed, the one added after is not', files.some((f) => String(f).startsWith('before-')) && !files.some((f) => String(f).startsWith('late-on-old-task-')), files.join(', '));
  check('the files on the disk are the copy’s (the two added after are gone)', filesOnDisk() === filesBeforeRestore - 2, `${filesOnDisk()} vs ${filesBeforeRestore}`);
  const asideRoot = path.join(path.dirname(uploadsDir), '.restored-aside');
  const aside = fs.existsSync(asideRoot) ? fs.readdirSync(asideRoot, { recursive: true }).filter((f) => fs.statSync(path.join(asideRoot, String(f))).isFile()) : [];
  check('today’s files were moved aside, not deleted', aside.length >= filesBeforeRestore && aside.some((f) => String(f).includes('uploads')), `${aside.length} files aside, ${filesBeforeRestore} before`);
  void lateFile;
  void lateOnOld;
  const o = await overview();
  check('the settings in the copy are in force', JSON.stringify(o.settings) === JSON.stringify(SAVED));
  check('the restore history has it as Restored', o.restore.history[0]?.state === 'done' && o.restore.history[0]?.copyId === copyToRestore.id, JSON.stringify(o.restore.history[0]));
  const safety = o.copies.filter((c) => c.kind === 'safety');
  check('the safety backup of the data from before is in the list, checked', safety.length === 1 && safety[0].check?.status === 'OK' && fs.existsSync(path.join(BACKUPS, safety[0].fileName)), JSON.stringify(safety));
  check('the copy restored from is still in the list', o.copies.some((c) => c.id === copyToRestore.id));
  let told = [];
  for (let i = 0; i < 20; i++) { told = await notices('BACKUP_RESTORE'); if (told.some((x) => x.title === 'The restore is finished')) break; await sleep(1000); }
  check('administrators get a bell notice that the restore is finished', told.some((x) => x.title === 'The restore is finished'), told.map((x) => x.title).join(' | '));
  const mail = mailText().slice(mailBefore);
  check('and emails: it started, and it finished', mail.includes('A restore has started') && mail.includes('The restore is finished'));
  const audit = await prisma.auditLog.findMany({ where: { module: 'backups', action: { startsWith: 'backup.restore' } }, orderBy: { createdAt: 'asc' } });
  check('the audit log (in the restored data) has the restore', audit.some((a) => a.action === 'backup.restore-done'), audit.map((a) => a.action).join(','));
  check('nothing is left locked: Back up now works straight away', (await api(admin, 'POST', '/backups')).status === 202);
  for (let i = 0; i < 120; i++) { await sleep(1000); const x = await overview(); if (!x.running && !x.copies.some((c) => c.checking)) break; }
});

}

const main2 = await contextFor(admin);
if (!only && !flag('skip-everything')) await block('After the restore, on the page', async () => {
  const p = main2.page;
  await open(p);
  const history = region(p, 'Restore history');
  await history.locator('[data-restore]').first().waitFor({ timeout: 20000 });
  check('Restore history shows the restore, who started it and "Restored"', /restored/i.test(await history.innerText()) && /started by Aisha Khan/.test(await history.innerText()), (await history.innerText()).slice(0, 200));
  check('the copies list has the Safety backup', /safety backup/i.test(await region(p, 'Copies').innerText()));
  await shot(p, '07-after-restore');
  await p.goto(`${BASE}/notifications`);
  const item = p.getByText('The restore is finished').first();
  await item.waitFor({ timeout: 20000 });
  await item.click();
  await p.waitForURL(/\/admin\/backups/, { timeout: 15000 }).catch(() => {});
  check('the bell’s notice opens Backups', p.url().includes('/admin/backups'), p.url());
});

// ── Part 2 (25 Dec 2026): only part of a copy ──
const restoreOver = async () => {
  for (const end = Date.now() + RESTORE_MS; Date.now() < end; ) {
    const s = await (await fetch(`${BASE}/api/v1/restore-status`)).json().catch(() => null);
    const o = s?.data?.restoring === false ? await api(admin, 'GET', '/backups') : null;
    if (o?.status === 200 && !o.body.data.restore.current) return o.body.data;
    if (o?.status === 401) return null;
    await sleep(1000);
  }
  throw new Error('the restore did not end');
};
const openRestore = async (p, copyId, scope) => {
  await open(p);
  await p.locator(`[data-copy="${copyId}"]`).getByRole('button', { name: /^Restore the copy of/ }).click();
  const dialog = p.getByRole('alertdialog', { name: 'Restore this copy?' });
  await dialog.waitFor({ timeout: 10000 });
  await dialog.getByRole('radio', { name: scope }).check();
  return dialog;
};
const typeAndGo = async (dialog, button) => {
  await dialog.getByLabel(/Type RESTORE to confirm/).fill('RESTORE');
  await dialog.getByLabel(/Your password/).fill(PASSWORD);
  await dialog.getByRole('button', { name: button }).click();
};
const diskOf = async (id) => path.join(uploadsDir, ...(await prisma.attachment.findUniqueOrThrow({ where: { id } })).storageKey.split('/'));

if (!only) await block('Only chosen files: missing, different and the same', async () => {
  const names = ['missing', 'different', 'same'].map((k) => `contoso-${k}-${stamp}.txt`);
  const paths = [];
  for (const [i, name] of names.entries()) paths.push(await diskOf((await upload(before.id, name, (i + 1) * KB)).id));
  const copy = (await backupNow()).copies.filter((c) => c.kind === 'manual')[0];
  const later = await newTask(`Northwind made after the second copy ${stamp}`);
  fs.rmSync(paths[0]);
  fs.writeFileSync(paths[1], 'today’s version');
  const sameAt = fs.statSync(paths[2]).mtimeMs;

  const p = main2.page;
  const dialog = await openRestore(p, copy.id, 'Only chosen files');
  const text = await dialog.innerText();
  check('it says that the database is not changed and the site stays open', text.includes('The database is not changed and the site stays open.') && !text.includes('The whole site goes back'), text.slice(0, 300));
  const list = dialog.getByRole('list', { name: 'Files in this copy' });
  await list.waitFor({ timeout: 60000 });
  await dialog.getByRole('searchbox').fill(`contoso ${stamp}`);
  await dialog.getByText(/^3 files · Page 1 of 1/).waitFor({ timeout: 15000 });
  const rows = (await list.getByRole('listitem').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').toLowerCase());
  check('the search finds the three by their original names, and says how each compares', ['missing', 'different', 'same'].every((k) => rows.some((r) => r.includes(`contoso-${k}-${stamp}.txt`.toLowerCase()) && r.includes(`${k} now`))), rows.join(' | '));
  await dialog.getByRole('checkbox', { name: 'Show only files that are missing now' }).check();
  await dialog.getByText(/^1 file · Page 1 of 1/).waitFor({ timeout: 15000 });
  check('"only missing" leaves the missing one', (await list.innerText()).includes(names[0]));
  await dialog.getByRole('checkbox', { name: 'Show only files that are missing now' }).uncheck();
  await dialog.getByText(/^3 files/).waitFor({ timeout: 15000 });
  const go = dialog.getByRole('button', { name: 'Restore the chosen files' });
  await dialog.getByLabel(/Type RESTORE to confirm/).fill('RESTORE');
  await dialog.getByLabel(/Your password/).fill(PASSWORD);
  check('with nothing chosen the button is off', await go.isDisabled());
  await dialog.getByRole('button', { name: 'Choose all on this page' }).click();
  check('three files are chosen', (await dialog.locator('[data-chosen-count]').innerText()) === '3 files chosen');
  await axeCheck(p, 'the list of files', '[data-restore-dialog]');
  await shot(p, '08-files');
  let paused = false;
  const watch = setInterval(() => void fetch(`${BASE}/api/v1/restore-status`).then((r) => r.json()).then((s) => { if (s.data.restoring) paused = true; }).catch(() => {}), 200);
  await typeAndGo(dialog, 'Restore 3 files');
  await p.getByText('The chosen files are being put back. The site stays open.').waitFor({ timeout: 15000 });
  const o = await restoreOver();
  clearInterval(watch);
  const run = o?.restore.history[0];
  check('it is done: one put back, one replaced, one left alone', run?.state === 'done' && run.scope === 'files' && run.files.added === 1 && run.files.replaced === 1 && run.files.same === 1, JSON.stringify(run));
  check('the missing and the different file are the copy’s again; the same one was not touched', fs.statSync(paths[0]).size === KB && fs.statSync(paths[1]).size === 2 * KB && fs.readFileSync(paths[1]).every((b) => b === 97) && fs.statSync(paths[2]).mtimeMs === sameAt);
  const asideDir = path.join(path.dirname(uploadsDir), '.restored-aside', run.id);
  const kept = fs.readdirSync(asideDir, { recursive: true }).map((f) => path.join(asideDir, String(f))).filter((f) => fs.statSync(f).isFile());
  check('only today’s replaced version is kept aside', kept.length === 1 && fs.readFileSync(kept[0], 'utf8') === 'today’s version', kept.join(', '));
  check('the site never paused and nobody was signed out', !paused && (await api(admin, 'GET', `/tasks/${later.id}`)).status === 200);
  await region(p, 'Restore history').getByText('Files put back: 2. Already the same: 1.').waitFor({ timeout: 20000 });
  check('the history says how many files', true);
  let told = [];
  for (let i = 0; i < 20; i++) { told = await notices('BACKUP_RESTORE'); if (told.some((x) => x.title === 'Chosen files were restored')) break; await sleep(1000); }
  check('administrators are told', told.some((x) => x.title === 'Chosen files were restored'), told.map((x) => x.title).join(' | '));
  const audit = await prisma.auditLog.findMany({ where: { module: 'backups', action: { startsWith: 'backup.restore-files' } } });
  check('the audit log has who started it, which files, and how it ended — never the password', ['backup.restore-files-start', 'backup.restore-files-done'].every((a) => audit.some((x) => x.action === a)) && JSON.stringify(audit).includes('"fileCount":3') && !JSON.stringify(audit).includes(PASSWORD), audit.map((x) => x.action).join(','));

  // Names that are not the copy's own.
  const secret = path.join(path.dirname(uploadsDir), 'escaped.txt');
  must(await api(admin, 'POST', '/backups/restore-now', { copyId: copy.id, word: 'RESTORE', password: PASSWORD, scope: 'files', files: ['files/../escaped.txt'] }), 'start');
  const bad = (await restoreOver())?.restore.history[0];
  check('a name that is not in the copy is refused, nothing written', bad?.state === 'refused' && /not in this copy/.test(bad.error) && !fs.existsSync(secret), JSON.stringify(bad));
  await p.goto(`${BASE}/admin/audit`);
  check('the Audit Logs page says it in words', await p.getByText('Restored chosen files').first().waitFor({ timeout: 20000 }).then(() => true, () => false));
});

if (!only) await block('Only the database: the data goes back, no file is touched', async () => {
  const copy = (await backupNow()).copies.filter((c) => c.kind === 'manual')[0];
  const gone = await newTask(`Fabrikam made after the third copy ${stamp}`);
  const added = await diskOf((await upload(before.id, `fabrikam-late-${stamp}.txt`, 7 * KB)).id);
  const listing = () => fs.readdirSync(uploadsDir, { recursive: true }).map(String).sort().map((f) => { const s = fs.statSync(path.join(uploadsDir, f)); return s.isFile() ? `${f} ${s.size} ${s.mtimeMs}` : f; }).join('\n');
  const filesNow = listing();
  const p = main2.page;
  const dialog = await openRestore(p, copy.id, 'Only the database');
  check('it says that files may no longer match', (await dialog.innerText()).includes('Files added or deleted since the copy may no longer match.'));
  await axeCheck(p, 'the database choice', '[data-restore-dialog]');
  await shot(p, '09-database');
  await typeAndGo(dialog, 'Restore the database');
  await p.locator('[data-site-restoring]').waitFor({ timeout: 120000 });
  await p.waitForURL(/\/login/, { timeout: RESTORE_MS });
  check('the site paused, then everyone signs in again', (await api(admin, 'GET', '/tasks?limit=1')).status === 401);
  admin = await login('admin');
  check('the task made after the copy is gone', (await api(admin, 'GET', `/tasks/${gone.id}`)).status === 404);
  check('every uploaded file is as it was, the one added after the copy too', listing() === filesNow && fs.existsSync(added));
  const run = (await restoreOver())?.restore.history[0];
  check('the history has it as Only the database', run?.state === 'done' && run.scope === 'database' && run.filesKeptAside === false, JSON.stringify(run));
  check('Back up now works straight away', (await backupNow()).copies.length > 0);
});

for (const lang of ['en', 'ar']) {
  await setLocale(admin, lang);
  for (const theme of ['light', 'dark']) {
    for (const [width, height, phone] of [[390, 844, true], [768, 1024, true], [1440, 900, false], [2000, 1100, false]]) {
      const tag = `${width}-${lang}-${theme}`;
      await block(tag, async () => {
        const c = await contextFor(admin, { width, height, lang, theme, phone });
        await open(c.page);
        check(`${tag}: in the right direction`, ((await c.page.evaluate(() => document.documentElement.dir)) === 'rtl') === (lang === 'ar'));
        check(`${tag}: no sideways scroll`, await noSideways(c.page));
        if (lang === 'ar') {
          const latin = await c.page.locator('[data-backups-page] h1, [data-backups-page] h2, [data-backups-page] h3, [data-backups-page] label, [data-backups-page] dt, [data-backups-page] button, [data-backups-page] option, [data-backups-page] legend').evaluateAll((els) => els.map((e) => e.textContent.trim()).filter((s) => s && s !== 'Google Drive' && /^[A-Za-z][A-Za-z ,.'’-]+$/.test(s)));
          check(`${tag}: no English left in headings, labels and buttons`, latin.length === 0, latin.slice(0, 8).join(' | '));
        }
        if (width >= 1440) {
          const w = await c.page.evaluate(() => { const m = document.querySelector('[data-backups-page]').getBoundingClientRect(); const p = document.querySelector('main').getBoundingClientRect(); return [m.width, p.width]; });
          check(`${tag}: the page uses the full width`, w[0] >= w[1] * 0.9, w.join(' of '));
        }
        if (width === 768) {
          const small = await c.page.locator('[data-backups-page] button:visible, [data-backups-page] input:visible, [data-backups-page] select:visible, [data-backups-page] a:visible').evaluateAll((els) => els.filter((e) => { const r = e.getBoundingClientRect(); const box = e.type === 'checkbox'; return r.height > 0 && r.height < (box ? 23.5 : 43.5) && !e.closest('[data-page-header]'); }).map((e) => `${e.tagName.toLowerCase()} "${(e.textContent || e.getAttribute('aria-label') || e.id || '').trim().slice(0, 30)}" ${Math.round(e.getBoundingClientRect().height)}px`));
          check(`${tag}: every control is tall enough for a finger`, small.length === 0, small.slice(0, 8).join(' | '));
        }
        await axeCheck(c.page, tag);
        await shot(c.page, `page-${tag}`);
        // The settings with each of the new choices (chosen, looked at, not saved).
        for (const choice of ['hourly', 'monthly']) {
          const settings = c.page.locator('[data-backups-section="settings"]');
          await settings.locator('select').first().selectOption(choice);
          check(`${tag}, ${choice}: no sideways scroll, and every number has its box`, (await noSideways(c.page)) && (await settings.locator('input[type="number"]').count()) === (choice === 'hourly' ? 5 : 4));
          if (lang === 'ar') check(`${tag}, ${choice}: the settings are in Arabic`, !/[A-Za-z]{3,}/.test((await settings.innerText()).replace(/Google Drive|MB|GB|KB/g, '')), await settings.innerText());
          await axeCheck(c.page, `${tag}, ${choice}`, '[data-backups-section="settings"]');
          await settings.screenshot({ path: path.join(OUT, `settings-${choice}-${tag}.png`) });
        }
        if (!(await c.page.locator('[data-copy]').count())) { await c.ctx.close(); return; }
        // The restore dialog at this size (opened, looked at, closed — nothing is restored).
        await c.page.locator('[data-copy]').first().getByRole('button').first().click();
        const dialog = c.page.locator('[data-restore-dialog]');
        await dialog.waitFor({ timeout: 10000 });
        check(`${tag}: the restore dialog fits the screen`, await dialog.evaluate((el) => { const r = el.getBoundingClientRect(); return r.left >= -1 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1; }));
        await axeCheck(c.page, `${tag} dialog`, '[data-restore-dialog]');
        await shot(c.page, `dialog-${tag}`);
        // Only chosen files, at this size: the list, one file ticked.
        await dialog.getByRole('radio').nth(2).check();
        const list = dialog.locator('[data-restore-files] ul');
        await list.waitFor({ timeout: 60000 });
        await list.getByRole('checkbox').first().check();
        check(`${tag}: the list of files fits, with no sideways scroll`, (await noSideways(c.page)) && (await dialog.evaluate((el) => { const r = el.getBoundingClientRect(); return el.scrollWidth <= el.clientWidth + 1 && r.left >= -1 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1; })));
        if (lang === 'ar') {
          const latin = await dialog.locator('h2, legend, label > span > span:first-child, li:not([data-copy-file]), p, button, [data-tone]').evaluateAll((els) => els.map((e) => e.textContent.trim()).filter((s) => s && /[A-Za-z]{3,}/.test(s.replace(/RESTORE/g, '')) && !/^\S+\.\w+$/.test(s)));
          check(`${tag}: the restore window is in Arabic`, latin.length === 0, latin.slice(0, 6).join(' | '));
        }
        await axeCheck(c.page, `${tag} list of files`, '[data-restore-dialog]');
        await shot(c.page, `files-${tag}`);
        await dialog.evaluate((el) => el.scrollTo(0, el.scrollHeight));
        await shot(c.page, `files-end-${tag}`);
        await c.page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'detached', timeout: 5000 });
        // … and the question before a copy is deleted.
        await c.page.locator('[data-copy]').first().getByRole('button').last().click();
        const ask = c.page.getByRole('alertdialog');
        await ask.waitFor({ timeout: 10000 });
        if (lang === 'ar') check(`${tag}: the delete question is in Arabic`, !/[A-Za-z]{3,}/.test((await ask.innerText()).replace(/Google Drive|MB|GB|KB/g, '')), await ask.innerText());
        await axeCheck(c.page, `${tag} delete question`, '[role="alertdialog"]');
        await shot(c.page, `delete-${tag}`);
        await c.page.keyboard.press('Escape');
        await ask.waitFor({ state: 'detached', timeout: 5000 });
        check(`${tag}: no errors on the page`, c.errors.length === 0, c.errors.join(' | '));
        await c.ctx.close();
      });
    }
  }
}
await setLocale(admin, 'en');

await block('Tidy', async () => {
  must(await api(admin, 'PUT', '/backups/settings', DEFAULTS), 'default settings');
  check('with the settings put back, the schedule is once a day at 02:00', (await overview()).settings.frequency === 'daily');
  check('no errors on the main pages all the way through', main.errors.length === 0 && main2.errors.length === 0, [...main.errors, ...main2.errors].join(' | '));
});

await browser.close();
await prisma.$disconnect();
console.log(`\n${pass} passed, ${fail} failed (${n} checks). Screens: ${OUT}`);
process.exit(fail ? 1 : 0);
