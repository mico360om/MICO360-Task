/* global process, console, fetch, document, window */
// Error Log → Export (24 Dec 2026), in a real browser on a local server that serves the built website: errors made here
// are downloaded as .md and .pdf (all 30 days, and only what the filters show) and both files are read back; in Arabic;
// nobody but an administrator; a phone.
//   node "Web Portal/backend/e2e/error-log-export-e2e.mjs" --base http://localhost:4732 --db mysql://…
// The server is seeded (prisma/seed.ts) and started with ADMIN_TWO_STEP=off; the backend is built (dist: the pdf reader).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (n, f) => (process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : f);
const BASE = arg('base', 'http://localhost:4732');
const OUT = process.env.ERROR_EXPORT_OUT || 'C:/mico-dev/tmp/error-export-screens';
fs.mkdirSync(OUT, { recursive: true });
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs').href);
const AXE = fs.readFileSync(process.env.AXE_PATH || 'D:/mico-release/audit-tools/node_modules/axe-core/axe.min.js', 'utf8');
const { inspectPdf } = await import(pathToFileURL(path.resolve(here, '../dist/src/lib/pdf-inspect.js')).href);
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];
const need = createRequire(path.resolve(here, '../package.json'));
const { PrismaClient } = need('@prisma/client');
const { PrismaMariaDb } = need('@prisma/adapter-mariadb');
const prisma = new PrismaClient({ adapter: new PrismaMariaDb(arg('db')) });
let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { if (ok) pass++; else fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${pass + fail}. ${name}${!ok ? ` — ${String(detail).slice(0, 500)}` : ''}`); };
const call = async (s, method, p, body) => {
  const r = await fetch(`${BASE}/api/v1${p}`, { method, headers: { ...(s ? { authorization: `Bearer ${s.accessToken}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, text: await r.text() };
};
const login = async (identifier) => { const s = JSON.parse((await call(null, 'POST', '/auth/login', { identifier, password: PASSWORD, acceptTerms: true })).text).data; await call(s, 'POST', '/users/me/profile-setup/shown', {}); return s; };
const admin = await login('admin');
await call(admin, 'PUT', '/users/me/preferences', { locale: 'en' });

// Errors of its own: open, fixed, a server one, and words that must not turn into Markdown.
await prisma.errorGroup.deleteMany({ where: { fingerprint: { startsWith: 'e2eexport' } } });
const ago = (days) => new Date(Date.now() - days * 86_400_000 - 60_000);
const add = async (n, g, e = {}) => {
  const at = ago(g.days);
  await prisma.errorGroup.create({ data: {
    fingerprint: `e2eexport${n}`.padEnd(64, '0'), kind: g.kind, title: g.title, count: g.count, peopleCount: g.people ?? 0, firstSeenAt: at, lastSeenAt: at, lastVersion: '1.52.0', status: g.status ?? 'OPEN',
    ...(g.status === 'FIXED' ? { fixedAt: at, fixedInVersion: '1.52.1' } : {}), topFile: g.file ?? null, topLine: g.file ? 42 : null, topFunction: g.file ? 'openSlab' : null,
    events: { create: [{ at, kind: g.kind, detail: 'error', message: g.title, page: '/projects/:id', version: '1.52.0', browser: 'Chrome 130', system: 'Windows', screen: '1440x900', signedIn: true, userId: admin.user.id, ...e }] },
  } });
};
await add(1, { kind: 'ERROR', title: 'TypeError: Contoso slab is undefined', count: 12, people: 3, days: 0, file: 'src/pages/SlabPage.tsx' }, { stack: 'TypeError: Contoso slab is undefined\n    at openSlab (src/pages/SlabPage.tsx:42:7)' });
await add(2, { kind: 'SERVER', title: 'Fabrikam sweep failed: ENOSPC', count: 1, days: 2 }, { job: 'nightly-backup', page: null, browser: null, system: null, screen: null, signedIn: false, userId: null });
await add(3, { kind: 'ERROR', title: 'Northwind <b>*bold*</b> [link](http://x)', count: 2, people: 1, days: 20, status: 'FIXED' });

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const errors = [];
const open = async (session, { width = 1440, height = 900, lang = 'en' } = {}) => {
  const ctx = await browser.newContext({ viewport: { width, height }, acceptDownloads: true, bypassCSP: true, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await ctx.addInitScript(({ s, l }) => {
    if (window !== window.top || sessionStorage.getItem('e2e.ready')) return;
    localStorage.setItem('mico360.lang', l);
    localStorage.setItem('mico360.accessToken', s.accessToken);
    localStorage.setItem('mico360.refreshToken', s.refreshToken);
    localStorage.setItem('mico360.user', JSON.stringify(s.user));
    sessionStorage.setItem('e2e.ready', '1');
  }, { s: session, l: lang });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}/admin/error-log`);
  await page.locator('[data-error-export]').waitFor({ timeout: 30000 });
  return page;
};
const take = async (page, item) => {
  await page.locator('[data-error-export]').click();
  await page.getByRole('menu').waitFor();
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.getByRole('menuitem', { name: item }).click()]);
  const to = path.join(OUT, d.suggestedFilename());
  await d.saveAs(to);
  return { name: d.suggestedFilename(), bytes: fs.readFileSync(to) };
};
const axe = async (page, name) => {
  await page.evaluate(AXE);
  const v = await page.evaluate(() => window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa'] }).then((r) => r.violations.map((x) => `${x.id}: ${x.nodes[0].html.slice(0, 200)} ${x.nodes[0].failureSummary.slice(0, 150)}`)));
  check(`${name}: no accessibility problems`, v.length === 0, v);
  check(`${name}: nothing wider than the screen`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
};

const page = await open(admin);
await page.locator('[data-error-export]').click();
check('the menu has its four choices', (await page.getByRole('menuitem').allInnerTexts()).join('|') === 'All errors, 30 days (.pdf)|All errors, 30 days (.md)|Only what is shown now (.pdf)|Only what is shown now (.md)', await page.getByRole('menuitem').allInnerTexts());
await axe(page, 'the menu open');
await page.screenshot({ path: `${OUT}/menu.png` });
await page.keyboard.press('Escape');

const md = await take(page, 'All errors, 30 days (.md)');
const text = md.bytes.toString('utf8');
check('.md: its name', /^Error log \d{4}-\d{2}-\d{2}\.md$/.test(md.name), md.name);
check('.md: what it covers', text.startsWith('# Error Log') && text.includes('Last 30 days') && text.includes('Fixed and not fixed'), text.slice(0, 300));
check('.md: every error, the open, the fixed and the server’s', ['Contoso slab is undefined', 'Fabrikam sweep failed: ENOSPC', 'Northwind'].every((x) => text.includes(x)), text.slice(0, 1500));
check('.md: its count, people, place in the code and stack', text.includes('12 times') && text.includes('src/pages/SlabPage.tsx:42 (openSlab)') && text.includes('at openSlab (src/pages/SlabPage.tsx:42:7)'));
check('.md: who and with what', /Chrome 130, Windows/.test(text) && text.includes('Window 1440×900'));
check('.md: an error’s words can’t become a link, HTML or bold', text.includes('\\<b\\>\\*bold\\*') && !text.includes('[link](http://x)'), /.*Northwind.*/.exec(text)?.[0]);

const pdf = await take(page, 'All errors, 30 days (.pdf)');
const read = inspectPdf(pdf.bytes).pages.flat().join(' ');
check('.pdf: its name and kind', /^Error log \d{4}-\d{2}-\d{2}\.pdf$/.test(pdf.name) && pdf.bytes.subarray(0, 5).toString() === '%PDF-', pdf.name);
check('.pdf: every error, its details and its stack', ['Error Log', 'Contoso slab is undefined', 'Fabrikam sweep failed: ENOSPC', 'Northwind', 'nightly-backup', 'src/pages/SlabPage.tsx:42'].every((x) => read.includes(x)), read.slice(0, 1500));

// Only what is shown: the server's errors of the last 7 days that match the search.
await page.getByRole('button', { name: /^Server, / }).click();
await page.getByRole('searchbox', { name: 'Search the error log' }).fill('Fabrikam');
await page.getByText('Fabrikam sweep failed: ENOSPC').first().waitFor();
await page.getByText('Contoso slab is undefined').first().waitFor({ state: 'detached' });
await page.waitForTimeout(800);
const some = (await take(page, 'Only what is shown now (.md)')).bytes.toString('utf8');
check('only what is shown: that one error', some.includes('Fabrikam sweep failed') && !some.includes('Contoso slab') && !some.includes('Northwind') && some.includes('Errors in this file: 1'), some.slice(0, 500));
check('… and its heading says the filters', some.includes('Last 7 days') && some.includes('Not fixed') && some.includes('Search: Fabrikam'), some.slice(0, 400));
const somePdf = inspectPdf((await take(page, 'Only what is shown now (.pdf)')).bytes).pages.flat().join(' ');
check('only what is shown as .pdf: the same', somePdf.includes('Fabrikam sweep failed') && !somePdf.includes('Contoso slab'), somePdf.slice(0, 500));
const audits = await prisma.auditLog.findMany({ where: { module: 'error-log', action: 'error-log.exported', userId: admin.user.id } });
check('the audit log has each file taken', audits.length >= 4, audits.length);

const omar = await login('omar');
check('an employee is refused (403), and nobody signed in (401)', (await call(omar, 'GET', '/error-log/export?format=md')).status === 403 && (await call(null, 'GET', '/error-log/export?format=md')).status === 401);

await call(admin, 'PUT', '/users/me/preferences', { locale: 'ar' });
const phone = await open(admin, { width: 390, height: 844, lang: 'ar' });
await phone.waitForFunction(() => document.documentElement.dir === 'rtl', null, { timeout: 8000 }).catch(() => {});
await phone.locator('[data-error-export]').click();
const items = await phone.getByRole('menuitem').allInnerTexts();
check('Arabic: the menu is in Arabic', items.length === 4 && items.every((x) => /[\u0600-\u06FF]/.test(x)), items);
await axe(phone, 'phone, Arabic, the menu open');
await phone.screenshot({ path: `${OUT}/phone-ar.png` });
await phone.keyboard.press('Escape');
const ar = (await take(phone, /كل الأخطاء.*\(\.md\)/)).bytes.toString('utf8');
check('Arabic: the file’s own words are Arabic, the errors as they were', /^# [\u0600-\u06FF ]+/.test(ar) && ar.includes('Contoso slab is undefined') && !ar.includes('Latest occurrences'), ar.slice(0, 300));
await call(admin, 'PUT', '/users/me/preferences', { locale: 'en' });
check('no page errors', errors.length === 0, errors.join(' | '));
await prisma.errorGroup.deleteMany({ where: { fingerprint: { startsWith: 'e2eexport' } } });
await browser.close();
await prisma.$disconnect();
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
