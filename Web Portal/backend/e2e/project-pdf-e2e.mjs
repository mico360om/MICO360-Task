/* global process, console, fetch, document, window, localStorage */
// The whole project as one PDF (owner, 24 Dec 2026) end to end, against a local server. Sara (on the Contoso project,
// not on the Fabrikam one) presses "Download PDF" on the project page and gets one file with every task in full. The
// file never names a linked Fabrikam task or a meeting she isn't in (the administrator's does); someone not on the
// project gets 404; a second PDF while the first is being made is refused in plain words; it is in the Audit log. The
// button says "Preparing…", a failure is a message on the page, and the header fits 390, 768 and 1440 px, English and
// Arabic, light and dark (axe clean). Zara's file is in Arabic.
//
//   node "Web Portal/backend/e2e/project-pdf-e2e.mjs" --base http://localhost:4590 [--headed]
//
// - The server serves the built website (WEB_ROOT) and the API on --base, on a database seeded with prisma/seed.ts.
// - The backend must be built (dist): the PDF is read with its own reader.
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); browser: BROWSER_CHANNEL, default msedge.
// - Screens and files: PROJECTPDF_E2E_OUT, default C:/mico-dev/tmp/projpdf/e2e. Exit code 0 = all passed.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const BASE = arg('base', 'http://localhost:4590').replace(/\/+$/, '');
const OUT = path.resolve(process.env.PROJECTPDF_E2E_OUT || 'C:/mico-dev/tmp/projpdf/e2e');
fs.mkdirSync(OUT, { recursive: true });
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs').href);
const AXE = process.env.AXE_MODULE || 'D:/mico-release/audit-tools/node_modules/axe-core/axe.min.js';
const { readPdfText } = createRequire(import.meta.url)(path.resolve(here, '../dist/src/lib/pdf-read-text.js'));
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${pass + fail}. ${name}${detail && !ok ? ` — ${detail}` : ''}`);
};
async function block(title, fn) {
  console.log(`\n── ${title}`);
  try {
    await fn();
  } catch (e) {
    fail++;
    console.log(`FAIL ${title}: ${e?.message?.slice(0, 400) ?? e}`);
  }
}

async function login(identifier) {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: PASSWORD, acceptChallenge: true }) });
  const body = await r.json();
  if (!body?.data?.accessToken) throw new Error(`API sign-in as ${identifier} failed (${r.status})`);
  return body.data;
}
const call = async (session, method, p, body) => {
  const r = await fetch(`${BASE}/api/v1${p}`, { method, headers: { authorization: `Bearer ${session.accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  if (r.status >= 300) throw new Error(`${method} ${p}: ${r.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text).data : null;
};
const pdfOf = (session, id, headers = {}) => fetch(`${BASE}/api/v1/projects/${id}/export.pdf`, { headers: { ...(session ? { authorization: `Bearer ${session.accessToken}` } : {}), ...headers } });
const words = (buf) => readPdfText(buf).text.replace(/\s+/g, ' ');

// ─────────────────────────────────────────── set-up ───────────────────────────────────────────
const [admin, sara, omar, zara, bilal] = [await login('admin'), await login('sara'), await login('omar'), await login('zara'), await login('bilal')];
const stamp = Date.now().toString(36).slice(-4).toUpperCase();
const mine = await call(admin, 'POST', '/projects', { name: `Contoso warehouse fit-out ${stamp}`, code: `PP${stamp}`, color: '#1E5A8B', status: 'ACTIVE', clientName: 'Northwind Traders', description: 'Two floors of racking.' });
const theirs = await call(admin, 'POST', '/projects', { name: `Fabrikam supply ${stamp}`, code: `PF${stamp}`, color: '#7A5AA8', status: 'ACTIVE' });
await call(admin, 'POST', `/projects/${mine.id}/members`, { userIds: [sara.user.id, omar.user.id, zara.user.id] });
const todo = async (p) => (await call(admin, 'GET', `/projects/${p.id}/columns`)).find((c) => c.category === 'TODO').id;
const [col, theirCol] = [await todo(mine), await todo(theirs)];
const make = (title, extra = {}, p = mine, columnId = col) => call(admin, 'POST', '/tasks', { title, projectId: p.id, columnId, ...extra });
const tasks = [];
for (const t of ['Order the racking', 'Paint the floor lines', 'Fit the lights', 'Test the sprinklers', 'Label the bays', 'Hand over the keys']) tasks.push(await make(`${t} ${stamp}`, { description: `How to: ${t.toLowerCase()} with care.`, assigneeIds: [sara.user.id] }));
const secret = await make(`Secret steel price ${stamp}`, {}, theirs, theirCol);
await call(admin, 'POST', `/tasks/${tasks[0].id}/dependencies`, { dependsOnTaskId: secret.id });
await call(admin, 'POST', `/tasks/${tasks[0].id}/comments`, { body: `Quote received ${stamp}` });
const at = (days, h = 0) => new Date(Date.now() + days * 86_400_000 + h * 3_600_000).toISOString();
await call(admin, 'POST', '/meetings', { title: `Board talks ${stamp}`, projectId: mine.id, startAt: at(1), endAt: at(1, 1), attendees: [{ userId: omar.user.id }] });
await call(admin, 'POST', '/meetings', { title: `Weekly walk ${stamp}`, projectId: mine.id, startAt: at(2), endAt: at(2, 1), attendees: [{ userId: sara.user.id }] });

await block('Who gets it, and what is in it', async () => {
  const [first, second] = await Promise.all([pdfOf(sara, mine.id), new Promise((r) => setTimeout(r, 60)).then(() => pdfOf(sara, mine.id))]);
  const file = Buffer.from(await first.arrayBuffer());
  fs.writeFileSync(path.join(OUT, 'sara.pdf'), file);
  check('Sara gets a PDF named after the project', first.status === 200 && file.subarray(0, 5).toString() === '%PDF-' && new RegExp(`filename="pp${stamp}-contoso-warehouse-fit-out-${stamp}-project\\.pdf"`, 'i').test(first.headers.get('content-disposition') ?? ''), `${first.status} ${first.headers.get('content-disposition')}`);
  const refused = await second.json().catch(() => null);
  check('a second one meanwhile is refused in plain words', second.status === 429 && /still being made/.test(refused?.error?.message ?? ''), `${second.status}`);
  const text = words(file);
  check('every task is in it, listed and in full', tasks.every((t) => text.split(t.title).length >= 3) && tasks.every((t) => text.includes(t.description)));
  check('the client, description and comment too', ['Northwind Traders', 'Two floors of racking.', `Quote received ${stamp}`].every((s) => text.includes(s)));
  check('her own meeting is listed', text.includes(`Weekly walk ${stamp}`));
  check('the Fabrikam task it waits for is never named', !text.includes('Secret steel') && !text.includes(secret.key));
  const page = await call(sara, 'GET', `/projects/${mine.id}/meetings-overview`);
  check('a meeting is in her file only if the project page lists it for her', text.includes(`Board talks ${stamp}`) === JSON.stringify(page).includes(`Board talks ${stamp}`));
  const adminText = words(Buffer.from(await (await pdfOf(admin, mine.id)).arrayBuffer()));
  check('the administrator’s file names it', adminText.includes(`Secret steel price ${stamp}`));
  check('someone not on the project: 404', (await pdfOf(bilal, mine.id)).status === 404);
  check('signed out: 401', (await pdfOf(null, mine.id)).status === 401);
  const log = await call(admin, 'GET', '/audit-logs?module=projects');
  check('it is in the Audit log', JSON.stringify(log).includes('project.exported') && JSON.stringify(log).includes(mine.id));
});

await block('In Arabic', async () => {
  await call(zara, 'PUT', '/users/me/preferences', { locale: 'ar' });
  const r = await pdfOf(zara, mine.id, { 'x-lang': 'ar' });
  const file = Buffer.from(await r.arrayBuffer());
  fs.writeFileSync(path.join(OUT, 'zara-ar.pdf'), file);
  const text = words(file);
  check('the file is in Arabic, with the tasks as they were written', r.status === 200 && text.includes('قائمة المهام') && !text.includes('Task list') && text.includes(tasks[0].title));
});

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge', headless: !process.argv.includes('--headed') });
const errors = [];
async function open(session, { width = 1440, lang = 'en', theme = 'light' } = {}) {
  await call(session, 'PUT', '/users/me/preferences', { locale: lang, theme }); // the account's own choice wins over the device's
  const phone = width < 700;
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, reducedMotion: 'reduce', bypassCSP: true, colorScheme: theme, serviceWorkers: 'block', acceptDownloads: true, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  await ctx.addInitScript(({ s, l, th }) => {
    localStorage.setItem('mico360.theme', th);
    localStorage.setItem('mico360.lang', l);
    localStorage.setItem('mico360.accessToken', s.accessToken);
    localStorage.setItem('mico360.refreshToken', s.refreshToken);
    localStorage.setItem('mico360.user', JSON.stringify(s.user));
  }, { s: session, l: lang, th: theme });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${width}/${lang}/${theme}: ${e.message}`));
  await page.goto(`${BASE}/projects/${mine.id}`);
  const button = page.locator('[data-download-pdf]');
  await button.waitFor({ timeout: 20_000 });
  return { ctx, page, button };
}

await block('The button on the project page', async () => {
  const { ctx, page, button } = await open(omar);
  const wait = page.waitForEvent('download', { timeout: 60_000 });
  await button.click();
  await page.getByRole('button', { name: 'Preparing…' }).waitFor({ timeout: 5000 });
  check('it says “Preparing…” while the file is made', true);
  const download = await wait;
  const to = path.join(OUT, 'button.pdf');
  await download.saveAs(to);
  check('the file is saved under the server’s name, and is whole', /-project\.pdf$/.test(download.suggestedFilename()) && words(fs.readFileSync(to)).includes(tasks[5].title), download.suggestedFilename());
  await page.getByRole('button', { name: 'Download PDF' }).waitFor({ timeout: 5000 });
  check('then it is ready again', true);
  await page.route('**/export.pdf', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'PDF_FAILED', message: 'The PDF couldn’t be made. Please try again.' } }) }));
  await button.click();
  const alert = page.getByRole('alert').filter({ hasText: 'PDF' });
  await alert.waitFor({ timeout: 5000 });
  check('a failure is said on the page', /Couldn’t make the PDF/.test(await alert.innerText()));
  await page.screenshot({ path: path.join(OUT, 'failure.png') });
  await ctx.close();
});

await block('Every size, language and theme', async () => {
  for (const [width, lang, theme] of [[390, 'en', 'light'], [390, 'ar', 'dark'], [768, 'en', 'dark'], [768, 'ar', 'light'], [1440, 'en', 'dark'], [1440, 'ar', 'light']]) {
    const tag = `${width}-${lang}-${theme}`;
    const { ctx, page, button } = await open(admin, { width, lang, theme }); // the administrator's header has the most buttons
    await page.waitForTimeout(600);
    const m = await page.evaluate(() => {
      const b = document.querySelector('[data-download-pdf]').getBoundingClientRect();
      return { wide: document.documentElement.scrollWidth - document.documentElement.clientWidth, left: b.left, right: b.right, w: b.width, h: b.height, dir: document.documentElement.dir, vw: window.innerWidth };
    });
    check(`${tag}: no sideways scroll, the button is inside the page`, m.wide <= 0 && m.left >= 0 && m.right <= m.vw, JSON.stringify(m));
    if (width === 390) check(`${tag}: a 44 px icon button`, m.w >= 44 && m.w <= 48 && m.h >= 44, JSON.stringify(m));
    if (lang === 'ar') check(`${tag}: right to left, named in Arabic`, m.dir === 'rtl' && /[؀-ۿ]/.test((await button.getAttribute('aria-label')) ?? ''), `${m.dir}`);
    await page.addScriptTag({ path: AXE });
    const bad = await page.evaluate(async () => (await window.axe.run(document.querySelector('[data-download-pdf]').parentElement, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] })).violations.map((v) => v.id));
    check(`${tag}: axe clean around the button`, bad.length === 0, bad.join(', '));
    await page.screenshot({ path: path.join(OUT, `header-${tag}.png`) });
    await ctx.close();
  }
});
await call(admin, 'PUT', '/users/me/preferences', { locale: 'en', theme: 'light' });
check('no errors on the page', errors.length === 0, errors.join(' | ').slice(0, 300));
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
