/* global process, console, fetch, setTimeout, document, window, localStorage */
// Language and Look on the top bar (owner, Dec 2026) end to end, in a real Chrome against a local server:
// - every staff role (administrator, manager, employee) can choose English or Arabic — no site setting decides;
// - the top bar's Language (EN / ع) and Look (sun / moon / half circle) buttons, their menus, the keyboard;
// - a pick shows at once (no reload: <html dir lang> and data-theme turn), is saved on the account, survives a reload
//   with no flash, and follows the person to another browser where they sign in;
// - the sign-in page's own choice, and the account winning after sign-in; Alt+Shift+L;
// - the phone (iPhone 13, Pixel 7): both at the top of the More sheet, in English and Arabic (right to left).
//
//   node "Web Portal/backend/e2e/topbar-lang-look-e2e.mjs" --web http://localhost:5286 --api http://localhost:4886 [--headed]
//
// - The server: the API on --api (a database seeded with prisma/seed.ts: admin, hana (manager), omar…), started with
//   ADMIN_TWO_STEP=off; the website on --web (Vite, VITE_API_URL pointing at --api).
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one (channel 'chrome');
//   axe-core from the audit tools.
// - Screens: TOPBAR_E2E_OUT, default C:/mico-dev/tmp/topbar. Exit code 0 = all passed. Each person's Language and
//   Look are put back as they were.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const WEB = arg('web', 'http://localhost:5286').replace(/\/+$/, '');
const API = `${arg('api', WEB).replace(/\/+$/, '')}/api/v1`;
const OUT = path.resolve(process.env.TOPBAR_E2E_OUT || 'C:/mico-dev/tmp/topbar');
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
async function until(fn, { timeout = 10000, every = 150 } = {}) {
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
  const r = await fetch(`${API}${p}`, { method, headers: { authorization: `Bearer ${session.accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
};
const prefs = async (s) => (await call(s, 'GET', '/users/me/preferences')).body?.data ?? {};

// ─────────────────────────────────────────── the browser ───────────────────────────────────────────
const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const errors = [];
const DEVICES = {
  desktop: { viewport: { width: 1366, height: 860 } },
  iphone13: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' },
  pixel7: { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' },
};
async function fresh(device = 'desktop') {
  const context = await browser.newContext({ ...DEVICES[device], reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
  return { context, page };
}
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`) }).catch(() => {});
const settle = (page, ms = 300) => page.waitForTimeout(ms);
const htmlState = (page) => page.evaluate(() => ({ dir: document.documentElement.dir || 'ltr', lang: document.documentElement.lang, theme: document.documentElement.getAttribute('data-theme') }));
/** Sign in through the real sign-in page. */
async function signIn(page, who) {
  if (!new URL(page.url()).pathname.startsWith('/login')) await page.goto(`${WEB}/login`);
  await page.locator('#identifier').waitFor({ timeout: 60000 });
  await page.locator('#identifier').fill(who);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('form button[type="submit"]').first().click();
  await page.waitForSelector('main#main-content', { timeout: 60000 });
  await page.waitForLoadState('networkidle').catch(() => {});
  await settle(page, 600);
}
const header = (page) => page.locator('[data-app-header]');
const langButton = (page) => header(page).getByRole('button', { name: /^(Language|اللغة): / });
const lookButton = (page) => header(page).getByRole('button', { name: /^(Look|المظهر): / });

const PEOPLE = [
  { who: 'admin', role: 'administrator' },
  { who: 'hana', role: 'manager' },
  { who: 'omar', role: 'employee' },
];
const sessions = {};
const before = {};
for (const p of PEOPLE) {
  sessions[p.who] = await login(p.who);
  before[p.who] = await prefs(sessions[p.who]);
  await call(sessions[p.who], 'PUT', '/users/me/preferences', { locale: 'en', theme: 'system' });
}

// ═══════════════════════════════════════ 0. no site setting any more ═══════════════════════════════════════
await block('the "Arabic (preview)" setting is retired', async () => {
  const cfg = await (await fetch(`${API}/config`)).json();
  check('/config says everyone (old open pages keep their switch)', cfg.data.arabicPreview === 'everyone');
  // Even an old stored "Nobody" changes nothing.
  await call(sessions.admin, 'PUT', '/system-settings/language.arabicPreview', { value: 'off' });
  const { context, page } = await fresh();
  await signIn(page, 'admin');
  await page.goto(`${WEB}/admin/settings`);
  await page.waitForSelector('main#main-content');
  await settle(page, 800);
  // (Its old changes may still be listed in the settings history — only the card is gone.)
  check('System Settings has no "Arabic (preview)" card', (await page.locator('main').getByRole('heading', { name: 'Arabic (preview)' }).count()) === 0 && (await page.locator('#arabic-preview-heading').count()) === 0);
  await context.close();
});

// ═══════════════════════════════════════ 1. each role, desktop ═══════════════════════════════════════
for (const { who, role } of PEOPLE) {
  await block(`${role} (${who}): switch both on the top bar, reload, another browser`, async () => {
    const { context, page } = await fresh();
    await signIn(page, who);
    const lb = langButton(page);
    await lb.waitFor({ timeout: 15000 });
    check(`${role}: the Language button shows EN, named "Language: English"`, (await lb.innerText()).trim() === 'EN' && (await lb.getAttribute('aria-label')) === 'Language: English');
    check(`${role}: its tooltip names it with Alt+Shift+L`, /Language: English \(Alt\+Shift\+L\)/.test((await lb.getAttribute('title')) ?? ''), await lb.getAttribute('title'));
    const look = lookButton(page);
    check(`${role}: the Look button shows the half circle (Auto)`, (await look.getAttribute('aria-label')) === 'Look: Auto (follow device)' && (await look.locator('[data-look-icon="system"]').count()) === 1);
    // Right side, before the account menu.
    const [lbBox, lookBox, acct] = await Promise.all([lb.boundingBox(), look.boundingBox(), header(page).getByRole('button', { name: 'Account menu' }).boundingBox()]);
    check(`${role}: both sit on the right, before the account avatar`, lbBox.x > 683 && lbBox.x < lookBox.x && lookBox.x < acct.x, JSON.stringify({ lb: lbBox.x, look: lookBox.x, acct: acct.x }));
    check(`${role}: 36px framed buttons`, Math.round(lbBox.height) === 36 && Math.round(lookBox.width) === 36, `${lbBox.width}x${lbBox.height}`);
    // The account menu no longer has them.
    await header(page).getByRole('button', { name: 'Account menu' }).click();
    const acctMenu = page.getByRole('menu').first();
    const acctText = await acctMenu.innerText();
    check(`${role}: the account menu has no Look or Language switch`, !/\bLook\b|العربية/.test(acctText) && (await acctMenu.getByRole('menuitemradio').count()) === 0);
    await page.keyboard.press('Escape');

    // Language by keyboard: focus, Enter opens on the ticked item, ↓, Enter.
    await page.evaluate(() => (window.__noReload = 'still here'));
    await lb.focus();
    await page.keyboard.press('Enter');
    const menu = page.getByRole('menu', { name: 'Language' });
    await menu.waitFor();
    const items = menu.getByRole('menuitemradio');
    check(`${role}: the menu offers English / العربية, English ticked and focused`, (await items.allInnerTexts()).map((s) => s.trim()).join('|') === 'English|العربية' && (await items.nth(0).getAttribute('aria-checked')) === 'true' && (await items.nth(0).evaluate((el) => el === document.activeElement)));
    if (who === 'admin') {
      await page.evaluate(AXE);
      const axe = await page.evaluate(async () => (await window.axe.run(document.querySelector('[role="menu"]'), { resultTypes: ['violations'] })).violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => v.id));
      check('axe: the open Language menu has no serious problems', axe.length === 0, axe.join(', '));
      await shot(page, 'desktop-en-language-menu');
    }
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    const rtl = await until(async () => (await htmlState(page)).dir === 'rtl');
    const st = await htmlState(page);
    check(`${role}: العربية turns the page right to left at once (lang ar)`, !!rtl && st.lang === 'ar', JSON.stringify(st));
    check(`${role}: …without a reload`, (await page.evaluate(() => window.__noReload)) === 'still here');
    check(`${role}: the button now shows ع, named in Arabic`, !!(await until(async () => (await langButton(page).innerText()).trim() === 'ع' && (await langButton(page).getAttribute('aria-label')) === 'اللغة: العربية')));
    check(`${role}: focus is back on the Language button`, await langButton(page).evaluate((el) => el === document.activeElement));

    // Look: the mouse, Dark.
    await lookButton(page).click();
    const lookMenu = page.getByRole('menu', { name: 'المظهر' });
    await lookMenu.waitFor();
    check(`${role}: the Look menu has three choices, Auto ticked`, (await lookMenu.getByRole('menuitemradio').count()) === 3 && (await lookMenu.getByRole('menuitemradio').nth(2).getAttribute('aria-checked')) === 'true');
    if (who === 'admin') await shot(page, 'desktop-ar-look-menu');
    await lookMenu.getByRole('menuitemradio').nth(1).click();
    check(`${role}: Dark shows at once`, (await htmlState(page)).theme === 'dark');
    check(`${role}: the Look button shows the moon`, (await lookButton(page).locator('[data-look-icon="dark"]').count()) === 1);
    const saved = await until(async () => {
      const p = await prefs(sessions[who]);
      return p.locale === 'ar' && p.theme === 'dark' ? p : null;
    });
    check(`${role}: both are saved on the account`, !!saved);
    if (who === 'admin') await shot(page, 'desktop-ar-dark');

    // Reload: no flash — right to left and dark before the page is drawn.
    await page.reload({ waitUntil: 'domcontentloaded' });
    const early = await htmlState(page);
    check(`${role}: after a reload, Arabic and Dark from the first moment (no flash)`, early.dir === 'rtl' && early.theme === 'dark', JSON.stringify(early));
    await page.waitForSelector('main#main-content');
    check(`${role}: …and the buttons still show ع and the moon`, !!(await until(async () => (await langButton(page).innerText()).trim() === 'ع' && (await lookButton(page).locator('[data-look-icon="dark"]').count()) === 1)));
    await context.close();

    // Another browser (nothing on this device): signing in brings both.
    const other = await fresh();
    await other.page.goto(`${WEB}/login`);
    const loginState = await htmlState(other.page);
    check(`${role}: a new browser's sign-in page starts in English`, loginState.dir !== 'rtl');
    await signIn(other.page, who);
    const followed = await until(async () => {
      const s = await htmlState(other.page);
      return s.dir === 'rtl' && s.theme === 'dark' ? s : null;
    });
    check(`${role}: signing in on another browser brings Arabic and Dark`, !!followed, JSON.stringify(await htmlState(other.page)));
    if (who === 'omar') await shot(other.page, 'desktop-ar-dark-other-browser');
    // Back: English and Light (Settings must not be needed).
    await langButton(other.page).click();
    await other.page.getByRole('menu').getByRole('menuitemradio', { name: 'English' }).click();
    await until(async () => (await htmlState(other.page)).dir !== 'rtl');
    await lookButton(other.page).click();
    await other.page.getByRole('menu', { name: 'Look' }).getByRole('menuitemradio', { name: 'Light' }).click();
    const back = await until(async () => {
      const p = await prefs(sessions[who]);
      return p.locale === 'en' && p.theme === 'light' ? p : null;
    });
    check(`${role}: English and Light from the other browser, saved`, !!back && (await htmlState(other.page)).theme === 'light');
    await other.context.close();
  });
}

// ═══════════════════════════════════════ 2. the sign-in page, Alt+Shift+L ═══════════════════════════════════════
await block('the sign-in page keeps its choice; after signing in the account wins; Alt+Shift+L', async () => {
  await call(sessions.omar, 'PUT', '/users/me/preferences', { locale: 'en', theme: 'system' });
  const { context, page } = await fresh();
  await page.goto(`${WEB}/login`);
  await page.getByRole('button', { name: 'العربية' }).click();
  check('the sign-in page turns Arabic (right to left)', !!(await until(async () => (await htmlState(page)).dir === 'rtl')));
  await page.reload();
  await page.locator('#identifier').waitFor();
  check('…and keeps it on a reload (this device)', (await htmlState(page)).dir === 'rtl');
  await shot(page, 'signin-ar');
  await signIn(page, 'omar');
  check('after signing in, the account’s English wins', !!(await until(async () => (await htmlState(page)).dir !== 'rtl')));
  check('…and nothing was saved over the account', (await prefs(sessions.omar)).locale === 'en');
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await page.keyboard.press('Alt+Shift+L');
  check('Alt+Shift+L switches to Arabic', !!(await until(async () => (await htmlState(page)).dir === 'rtl')));
  check('…saved on the account', !!(await until(async () => (await prefs(sessions.omar)).locale === 'ar')));
  check('…and the top bar shows ع', (await langButton(page).innerText()).trim() === 'ع');
  await page.keyboard.press('Alt+Shift+L');
  await until(async () => (await prefs(sessions.omar)).locale === 'en');
  await context.close();
});

// ═══════════════════════════════════════ 3. phones ═══════════════════════════════════════
for (const device of ['iphone13', 'pixel7']) {
  await block(`phone (${device}): both at the top of the More sheet, English and Arabic`, async () => {
    await call(sessions.omar, 'PUT', '/users/me/preferences', { locale: 'en', theme: 'system' });
    const { context, page } = await fresh(device);
    await signIn(page, 'omar');
    const icons = await header(page).evaluate((h) => Array.from(h.querySelectorAll('button, a')).filter((b) => b.getBoundingClientRect().width > 0 && b.offsetParent !== null && !b.closest('[data-phone-fab]') && !b.closest('form, [role="search"]') && !b.querySelector('input')).length);
    check(`${device}: the top bar keeps at most three icons (no Language/Look there)`, icons <= 3 && (await langButton(page).count()) === 0, `icons ${icons}`);
    await shot(page, `${device}-en-topbar`);
    const more = page.getByRole('button', { name: /^(More|المزيد)$/ }).last();
    await more.click();
    const sheet = page.locator('[data-sheet-switches]');
    await sheet.waitFor();
    const lang = sheet.getByRole('group', { name: 'Language' });
    const look = sheet.getByRole('group', { name: 'Look' });
    check(`${device}: the sheet starts with Language and Look`, (await lang.count()) === 1 && (await look.count()) === 1);
    const sizes = await sheet.getByRole('button').evaluateAll((bs) => bs.map((b) => Math.round(b.getBoundingClientRect().height)));
    check(`${device}: each choice is a 44px target`, sizes.every((h) => h >= 44), sizes.join(','));
    const fits = await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    check(`${device}: the row fits the phone's width`, fits);
    await shot(page, `${device}-en-more-sheet`);
    await lang.getByRole('button', { name: 'العربية' }).click();
    check(`${device}: العربية from the sheet turns the page right to left`, !!(await until(async () => (await htmlState(page)).dir === 'rtl')));
    await settle(page, 500);
    const arLook = page.locator('[data-sheet-switches]').getByRole('group', { name: 'المظهر' });
    await arLook.getByRole('button').nth(1).click();
    check(`${device}: Dark from the sheet`, (await htmlState(page)).theme === 'dark');
    const fitsAr = await page.locator('[data-sheet-switches]').evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    check(`${device}: in Arabic the row still fits`, fitsAr);
    await shot(page, `${device}-ar-more-sheet`);
    check(`${device}: saved on the account`, !!(await until(async () => {
      const p = await prefs(sessions.omar);
      return p.locale === 'ar' && p.theme === 'dark';
    })));
    await page.keyboard.press('Escape');
    await settle(page, 400);
    await shot(page, `${device}-ar-topbar`);
    // Back to English and Auto from the sheet.
    await page.getByRole('button', { name: /^(More|المزيد)$/ }).last().click();
    await page.locator('[data-sheet-switches]').getByRole('button', { name: 'English' }).click();
    await until(async () => (await htmlState(page)).dir !== 'rtl');
    await settle(page, 400);
    await page.locator('[data-sheet-switches]').getByRole('button', { name: 'Auto (follow device)' }).click();
    check(`${device}: English and Auto again`, !!(await until(async () => {
      const p = await prefs(sessions.omar);
      return p.locale === 'en' && p.theme === 'system';
    })));
    await context.close();
  });
}

// ═══════════════════════════════════════ 4. a tablet ═══════════════════════════════════════
await block('tablet (768 wide, touch): the top bar fits, 44px buttons', async () => {
  const context = await browser.newContext({ viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await signIn(page, 'admin');
  const lb = await langButton(page).boundingBox();
  check('tablet: the Language button is 44px', Math.round(lb?.height ?? 0) === 44, JSON.stringify(lb));
  const overflow = await header(page).evaluate((h) => h.scrollWidth > h.clientWidth + 1);
  check('tablet: the top bar does not overflow', !overflow);
  await shot(page, 'tablet-en-topbar');
  await context.close();
});

// ═══════════════════════════════════════ clean-up ═══════════════════════════════════════
await call(sessions.admin, 'PUT', '/system-settings/language.arabicPreview', { value: 'off' });
for (const p of PEOPLE) await call(sessions[p.who], 'PUT', '/users/me/preferences', { locale: before[p.who].locale ?? 'en', theme: before[p.who].theme ?? 'system' });
await browser.close();
check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
console.log(`\n${pass} passed, ${fail} failed (${n} checks). Screens: ${OUT}`);
process.exit(fail ? 1 : 0);
