/* global process, console, fetch, document, window, navigator, localStorage, sessionStorage, Event, innerWidth, innerHeight, getComputedStyle, requestAnimationFrame */
// The install prompt (owner, 25 Dec 2026) end to end, in a real Edge against a local server that serves the built
// website. Phones, tablets and Macs are emulated (their names, sizes and touch), the browser's install offer is a
// stand-in event and the page's clock is moved: nothing is installed on this PC.
//
//   A. When: not on the first day, not before 45 seconds, late offer, waiting for a field and a window, not on Chat,
//      nothing to offer, client-side pages without it.
//   B. The three choices (the browser's window accepted and closed too), Escape, the third "later", no repeat after a
//      reload or in a second tab, the old card's "Not now", storage that is blocked, installed and removed again.
//   C. iPhone, iPad (as itself and as a Mac), Mac, Firefox on Android and a page inside another app: their steps.
//   D. Looks: English and Arabic, light and dark, 390, 768, 1440 and 2000 px: over nothing, no sideways scroll, axe.
//
//   node "Web Portal/backend/e2e/install-prompt-e2e.mjs" --base http://localhost:4735 [--part A,B,C,D] [--headed]
//
// The server: a throwaway database seeded with prisma/seed.ts, ADMIN_TWO_STEP=off, WEB_ROOT = the built site.
// Env: INSTALL_E2E_OUT (screens), PLAYWRIGHT_MODULE, AXE_PATH. Exit code 0 = all passed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const BASE = arg('base', 'http://localhost:4735').replace(/\/+$/, '');
const PARTS = arg('part', 'A,B,C,D').split(',');
const OUT = path.resolve(process.env.INSTALL_E2E_OUT || 'C:/mico-dev/tmp/pwa2/screens');
fs.mkdirSync(OUT, { recursive: true });
const pw = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.js').href);
const chromium = pw.chromium ?? pw.default.chromium;
const AXE = fs.readFileSync(process.env.AXE_PATH || 'D:/mico-release/audit-tools/node_modules/axe-core/axe.min.js', 'utf8');
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];

let pass = 0;
let fail = 0;
let current = null;
const check = (name, ok, detail = '') => {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${pass + fail}. ${name}${detail && !ok ? ` — ${String(detail).slice(0, 500)}` : ''}`);
  return ok;
};
async function block(title, fn) {
  console.log(`\n── ${title}`);
  try {
    await fn();
  } catch (e) {
    fail++;
    console.log(`FAIL ${title}: ${e?.message?.slice(0, 600) ?? e}`);
    await current?.screenshot({ path: path.join(OUT, `fail-${title.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 60)}.png`) }).catch(() => {});
  }
}

async function login() {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: 'admin', password: PASSWORD, acceptChallenge: true }) });
  const body = await r.json();
  if (!body?.data?.accessToken) throw new Error(`API sign-in failed (${r.status})`);
  return body.data;
}
const session = await login();
/** The language and look are the account's: they win over this device's. */
const prefer = async (choice) => {
  const r = await fetch(`${BASE}/api/v1/users/me/preferences`, { method: 'PUT', headers: { authorization: `Bearer ${session.accessToken}`, 'content-type': 'application/json' }, body: JSON.stringify(choice) });
  if (!r.ok) throw new Error(`saving ${JSON.stringify(choice)} failed (${r.status})`);
};
const post = (p) => fetch(`${BASE}/api/v1${p}`, { method: 'POST', headers: { authorization: `Bearer ${session.accessToken}`, 'content-type': 'application/json' }, body: '{}' }).then((r) => r.status);

const WEBKIT = 'AppleWebKit/605.1.15 (KHTML, like Gecko)';
const DEVICES = {
  desktop: { width: 1440, height: 900 },
  android: { width: 390, height: 844, touch: true, platform: 'Linux armv8l', ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36' },
  iphone: { width: 390, height: 844, touch: true, platform: 'iPhone', ua: `Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) ${WEBKIT} Version/18.1 Mobile/15E148 Safari/604.1` },
  iphoneChrome: { width: 390, height: 844, touch: true, platform: 'iPhone', ua: `Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) ${WEBKIT} CriOS/141.0.0.0 Mobile/15E148 Safari/604.1` },
  iphoneEdge: { width: 390, height: 844, touch: true, platform: 'iPhone', ua: `Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) ${WEBKIT} Version/18.0 EdgiOS/141.0.0.0 Mobile/15E148 Safari/604.1` },
  ipad: { width: 768, height: 1024, touch: true, platform: 'iPad', ua: `Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) ${WEBKIT} Version/17.6 Mobile/15E148 Safari/604.1` },
  ipadAsMac: { width: 1024, height: 768, touch: true, platform: 'MacIntel', ua: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${WEBKIT} Version/18.1 Safari/605.1.15` },
  mac: { width: 1440, height: 900, platform: 'MacIntel', ua: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${WEBKIT} Version/18.1 Safari/605.1.15` },
  firefoxAndroid: { width: 390, height: 844, touch: true, platform: 'Linux armv8l', ua: 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0' },
  inApp: { width: 390, height: 844, touch: true, platform: 'Linux armv8l', ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 6; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/141.0.0.0 Mobile Safari/537.36' },
};
const K = 'mico360.installApp.';
const day = 864e5;
const YESTERDAY = { [`${K}firstDay`]: '2026-01-05' };

const browser = await chromium.launch({ channel: 'msedge', headless: !process.argv.includes('--headed') });
const errors = [];
async function contextFor(device = 'desktop', { width, height, lang = 'en', theme = 'light', kept = YESTERDAY, standalone = false, blocked = false, touch } = {}) {
  const d = DEVICES[device];
  const finger = touch ?? !!d.touch;
  const ctx = await browser.newContext({
    viewport: { width: width ?? d.width, height: height ?? d.height },
    colorScheme: theme,
    reducedMotion: 'reduce',
    bypassCSP: true,
    serviceWorkers: 'block',
    ...(d.ua ? { userAgent: d.ua } : {}),
    ...(finger ? { hasTouch: true, isMobile: true } : {}),
  });
  await ctx.addInitScript(
    ({ s, l, th, kept, platform, standalone, blocked, prefix }) => {
      if (window !== window.top) return;
      if (platform) Object.defineProperty(navigator, 'platform', { get: () => platform });
      Object.defineProperty(navigator, 'maxTouchPoints', { get: () => (matchMedia('(pointer: coarse)').matches ? 5 : 0) });
      if (standalone) {
        const real = window.matchMedia.bind(window);
        window.matchMedia = (q) => (q === '(display-mode: standalone)' ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : real(q));
      }
      if (blocked) {
        // This device won't keep what the prompt writes (blocked site data; the sign-in is left working for the test).
        const real = Storage.prototype.setItem;
        Storage.prototype.setItem = function (k, v) {
          if (String(k).startsWith(prefix)) throw new DOMException('denied', 'SecurityError');
          return real.call(this, k, v);
        };
      }
      if (localStorage.getItem('e2e.ready')) return;
      for (const [k, v] of Object.entries({ 'mico360.theme': th, 'mico360.lang': l, 'mico360.accessToken': s.accessToken, 'mico360.refreshToken': s.refreshToken, 'mico360.user': JSON.stringify(s.user), 'e2e.ready': '1' })) localStorage.setItem(k, v);
      if (!blocked) for (const [k, v] of Object.entries(kept)) localStorage.setItem(k, v);
    },
    { s: session, l: lang, th: theme, kept, platform: d.platform, standalone, blocked, prefix: K },
  );
  return ctx;
}
/** A page of the site, loaded, with its clock in the test's hands (it still runs by itself). */
async function open(ctx, address = '/dashboard') {
  const page = await ctx.newPage();
  current = page;
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.install();
  await page.goto(`${BASE}${address}`);
  await page.locator('#main-content').waitFor({ timeout: 30000 });
  await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
  return page;
}
const offer = (page, outcome = 'accepted') =>
  page.evaluate((outcome) => {
    const e = new Event('beforeinstallprompt', { cancelable: true });
    window.e2ePrompts ??= 0;
    e.prompt = async () => void window.e2ePrompts++;
    e.userChoice = Promise.resolve({ outcome });
    window.dispatchEvent(e);
  }, outcome);
/** Time goes by in steps, so requests and code being loaded keep up. */
async function pass_(page, seconds) {
  for (let left = seconds; left > 0; left -= 5) {
    await page.clock.runFor(Math.min(5, left) * 1000);
    await page.waitForTimeout(60);
  }
}
const card = (page) => page.locator('[data-install-prompt] section');
const isUp = async (page) => (await card(page).count()) === 1 && (await card(page).isVisible());
async function comesUp(page, seconds = 12) {
  for (let i = 0; i < seconds; i++) {
    if (await isUp(page)) return true;
    await pass_(page, 1);
  }
  return isUp(page);
}
/** On the second day with the browser's offer (or its own steps): the prompt, after its time. */
async function up(ctx, { bip = true, outcome, address } = {}) {
  const page = await open(ctx, address);
  if (bip) await offer(page, outcome);
  await pass_(page, 46);
  if (!(await comesUp(page))) throw new Error('the prompt did not come up');
  return page;
}
const kept = (page, key) => page.evaluate((k) => localStorage.getItem(k), K + key);
const button = (page, name) => card(page).getByRole('button', { name, exact: true });
/** A new page load on this device: nothing for two minutes. */
async function quiet(ctx, bip = true) {
  const page = await open(ctx);
  if (bip) await offer(page);
  await pass_(page, 60);
  const seen = await comesUp(page, 5);
  await page.close();
  return !seen;
}
async function menuHasInstall(page) {
  await page.getByRole('button', { name: 'Account menu' }).click();
  const has = (await page.getByRole('menuitem', { name: 'Install App' }).count()) === 1;
  await page.keyboard.press('Escape');
  return has;
}

// The tour and the profile window open by themselves for a new account: seen already.
await fetch(`${BASE}/api/v1/training/tour`, { method: 'PUT', headers: { authorization: `Bearer ${session.accessToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ done: true }) }).catch(() => {});
await post('/users/me/profile-setup/shown').catch(() => {});

if (PARTS.includes('A')) {
  await block('A. When it comes up', async () => {
    let ctx = await contextFor('desktop', { kept: {} });
    let page = await open(ctx);
    await offer(page);
    await pass_(page, 70);
    check('the first day: not shown', !(await comesUp(page, 5)));
    check('…the day is kept, and the account menu offers Install App', !!(await kept(page, 'firstDay')) && (await menuHasInstall(page)));
    check('the Dashboard has no install card any more', (await page.locator('[data-install-card]').count()) === 0);
    const cdp = await ctx.newCDPSession(page);
    const manifest = await cdp.send('Page.getAppManifest');
    const refused = (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.map((e) => e.errorId).filter((id) => id !== 'in-incognito');
    const { appId } = await cdp.send('Page.getAppId');
    check('the browser reads the manifest without errors, still finds the site installable, under the same app id', manifest.errors.length === 0 && refused.length === 0 && appId === `${BASE}/`, JSON.stringify([manifest.errors, refused, appId]));
    await ctx.close();

    ctx = await contextFor();
    page = await open(ctx);
    const loaded = [];
    page.on('request', (r) => /Install(Prompt|Guide)-/.test(r.url()) && loaded.push(r.url().split('/').pop()));
    await offer(page);
    await pass_(page, 35);
    check('the second day, 35 seconds in: not yet, and its code not loaded', !(await isUp(page)) && loaded.length === 0, loaded.join());
    await page.getByRole('button', { name: 'Account menu' }).focus();
    await pass_(page, 12);
    check('after 45 seconds: shown', await comesUp(page));
    check('…its own code only, not the steps', loaded.length === 1 && loaded[0].startsWith('InstallPrompt-'), loaded.join());
    check('…the keyboard stays where it was', (await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))) === 'Account menu');
    check('…not a window: a region with its name, read politely', (await page.getByRole('region', { name: 'Install MICO360 Tasks', exact: true }).count()) === 1 && (await page.locator('[data-install-prompt][aria-live="polite"]').count()) === 1);
    // Tab goes through it and out again.
    await button(page, 'Dismiss').focus();
    await page.keyboard.press('Tab');
    check('…Tab leaves it', !(await page.evaluate(() => !!document.activeElement?.closest('[data-install-prompt]'))));
    // Another page: it stays; Chat: it steps aside.
    await page.evaluate(() => document.activeElement?.blur());
    await page.locator('a[href="/projects"]').first().click();
    await pass_(page, 4);
    check('it stays over another page', await comesUp(page));
    await page.locator('a[href="/chat"]').first().click();
    // (The page is shown once its own code has come.)
    await page.waitForFunction(() => document.querySelector('.chat-frame') || /Chat/.test(document.querySelector('main h1')?.textContent ?? ''), null, { timeout: 20000, polling: 200 }).catch(() => {});
    await pass_(page, 2);
    check('Chat: it steps aside', !(await isUp(page)));
    await page.locator('a[href="/dashboard"]').first().click();
    await pass_(page, 4);
    check('…and comes back after', await comesUp(page));
    // A menu, the search field.
    await page.getByRole('button', { name: 'Account menu' }).click();
    await pass_(page, 1);
    check('an open menu: it steps aside', !(await isUp(page)));
    await page.keyboard.press('Escape');
    await page.getByRole('searchbox').first().focus();
    await pass_(page, 4);
    check('a field in use: still aside; the menu’s Escape was not an answer', !(await isUp(page)) && !(await kept(page, 'later')));
    await page.evaluate(() => document.activeElement?.blur());
    check('…back after', await comesUp(page));
    await ctx.setOffline(true);
    await pass_(page, 1);
    check('no internet: aside', !(await isUp(page)));
    await ctx.setOffline(false);
    check('…back online: back', await comesUp(page));
    await ctx.close();

    ctx = await contextFor();
    page = await open(ctx);
    await pass_(page, 60);
    check('no offer from the browser: nothing, and not taken for installed', !(await isUp(page)) && !(await kept(page, 'installed')));
    await offer(page);
    check('…the offer comes late: shown', await comesUp(page));
    await ctx.close();
    check('no script of the page failed', errors.length === 0, errors.join(' | '));
  });
}

if (PARTS.includes('B')) {
  await block('B. The choices', async () => {
    let ctx = await contextFor();
    let page = await up(ctx);
    // Not answered: a reload and a second tab.
    await page.reload();
    await page.locator('#main-content').waitFor();
    await offer(page);
    await pass_(page, 60);
    check('left unanswered: not again after a reload', !(await comesUp(page, 4)));
    check('…nor in a second tab', await quiet(ctx));
    await ctx.close();

    ctx = await contextFor();
    page = await up(ctx);
    const other = await open(ctx);
    await button(page, 'Remind Me Later').click();
    check('Remind Me Later: gone at once', !(await isUp(page)) && /\|1$/.test((await kept(page, 'later')) ?? ''));
    await other.close();
    check('…not after a reload', await quiet(ctx));
    const ago = (key, days, count = '') => page.evaluate(([k, v]) => localStorage.setItem(k, v), [K + key, `${Date.now() - days * day}${count}`]);
    await ago('later', 6.9, '|1');
    await ago('shownAt', 6.9);
    check('…not 6.9 days later', await quiet(ctx));
    await ago('later', 7.1, '|2');
    await ago('shownAt', 7.1);
    let next = await up(ctx);
    check('…again after 7 days', await isUp(next));
    await next.keyboard.press('Escape');
    await pass_(next, 1);
    check('Escape is Remind Me Later; the third is a Dismiss', !(await isUp(next)) && !!(await kept(next, 'dismissed')));
    check('…the account menu still offers it', await menuHasInstall(next));
    await ctx.close();

    ctx = await contextFor();
    page = await up(ctx);
    await button(page, 'Dismiss').click();
    check('Dismiss: gone', !(await isUp(page)) && !!(await kept(page, 'dismissed')));
    await page.evaluate((k) => localStorage.setItem(k, String(Date.now() - 400 * 864e5)), `${K}shownAt`);
    check('…for good', await quiet(ctx));
    await ctx.close();

    ctx = await contextFor();
    page = await up(ctx, { outcome: 'dismissed' });
    await button(page, 'Install Now').click();
    await pass_(page, 1);
    check('Install Now opens the browser’s window; closed there: Remind Me Later', (await page.evaluate(() => window.e2ePrompts)) === 1 && /\|1$/.test((await kept(page, 'later')) ?? '') && !(await isUp(page)));
    await ctx.close();

    ctx = await contextFor();
    page = await up(ctx);
    await button(page, 'Install Now').click();
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await pass_(page, 1);
    check('Install Now, installed: gone and remembered', !(await isUp(page)) && !!(await kept(page, 'installed')) && !(await kept(page, 'later')));
    await page.evaluate((k) => localStorage.removeItem(k), `${K}shownAt`);
    check('…a later visit (no offer, as it is installed): nothing', await quiet(ctx, false));
    next = await up(ctx);
    check('…removed, and offered again by the browser: asked again', !(await kept(next, 'installed')));
    await ctx.close();

    ctx = await contextFor();
    page = await up(ctx);
    const tab = await open(ctx);
    await tab.evaluate((k) => localStorage.setItem(k, '1'), `${K}dismissed`);
    await pass_(page, 1);
    check('answered in another tab: this one’s goes too', !(await isUp(page)));
    await ctx.close();

    for (const [name, options] of [
      ['the old card’s “Not now”, 80 days ago: respected', { kept: { ...YESTERDAY, [`${K}notNowAt`]: String(Date.now() - 80 * day) } }],
      ['storage blocked: never shown (it couldn’t remember)', { blocked: true }],
      ['running installed: nothing', { standalone: true }],
    ]) {
      ctx = await contextFor('desktop', options);
      check(name, await quiet(ctx));
      await ctx.close();
    }
    ctx = await contextFor('desktop', { kept: { ...YESTERDAY, [`${K}notNowAt`]: String(Date.now() - 91 * day) } });
    check('…91 days ago: asked', await isUp(await up(ctx)));
    await ctx.close();
    check('no script of the page failed', errors.length === 0, errors.join(' | '));
  });
}

/** The prompt's box, and whatever else is fixed to the window or in the tab bar, that it lies over. */
const layout = (page) =>
  page.evaluate(() => {
    const el = document.querySelector('[data-install-prompt] section');
    const r = el.getBoundingClientRect();
    const others = [...document.querySelectorAll('[data-bottom-tabs], [data-phone-fab] button, .fixed, [data-app-header]')].filter((o) => !o.closest('[data-install-prompt]') && o.childNodes.length && getComputedStyle(o).display !== 'none');
    const over = others
      .map((o) => [o, o.getBoundingClientRect()])
      .filter(([, b]) => b.width && b.height && b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top)
      .map(([o]) => o.outerHTML.slice(0, 120));
    const buttons = [...el.querySelectorAll('button')].map((b) => b.getBoundingClientRect());
    return {
      inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
      share: r.height / innerHeight,
      over,
      sideways: document.documentElement.scrollWidth > innerWidth + 1,
      cut: [...el.querySelectorAll('h2, p, button')].some((x) => x.scrollWidth > x.clientWidth + 1),
      short: Math.min(...buttons.map((b) => b.height)),
      coarse: matchMedia('(pointer: coarse)').matches,
      endSide: Math.abs(document.documentElement.dir === 'rtl' ? r.left : innerWidth - r.right),
      dir: document.documentElement.dir || 'ltr',
      dark: document.documentElement.dataset.theme === 'dark',
    };
  });
async function axe(page, name, selector) {
  await page.addScriptTag({ content: AXE });
  // axe waits with timers of its own: the clock runs by itself, so they come.
  const found = await page.evaluate(async (sel) => (await window.axe.run(sel, { resultTypes: ['violations'] })).violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 120)).join(' ; ')}`), selector);
  check(`${name}: no serious accessibility problems (axe)`, found.length === 0, found.join(' | '));
}

if (PARTS.includes('C')) {
  await block('C. Each browser’s steps', async () => {
    for (const [device, title, words, steps] of [
      ['iphone', 'Add MICO360 Tasks to your Home Screen', 'Safari’s toolbar', 3],
      ['iphoneChrome', 'Add MICO360 Tasks to your Home Screen', 'beside the address', 3],
      ['iphoneEdge', 'Add MICO360 Tasks to your Home Screen', 'Edge’s menu', 3],
      ['ipad', 'Add MICO360 Tasks to your Home Screen', 'Safari’s toolbar', 3],
      ['ipadAsMac', 'Add MICO360 Tasks to your Home Screen', 'Safari’s toolbar', 3],
      ['mac', 'Add MICO360 Tasks to your Dock', 'Add to Dock', 2],
      ['firefoxAndroid', 'Add MICO360 Tasks to your Home Screen', 'your browser’s menu', 3],
      ['inApp', 'Open this page in your browser first', 'inside another app', 3],
    ]) {
      const ctx = await contextFor(device);
      const page = await up(ctx, { bip: false });
      const l = await layout(page);
      check(`${device}: the prompt, over nothing`, l.inside && !l.over.length && !l.sideways && !l.cut, JSON.stringify(l));
      await button(page, 'Install Now').click();
      const guide = page.getByRole('dialog', { name: title });
      await guide.waitFor({ timeout: 10000 });
      const text = await guide.innerText();
      check(`${device}: its own steps`, text.includes(words) && (await guide.getByRole('listitem').count()) === steps, text);
      check(`${device}: opening them counts as Remind Me Later`, /\|1$/.test((await kept(page, 'later')) ?? ''));
      await pass_(page, 1);
      await page.screenshot({ path: path.join(OUT, `steps-${device}.png`) });
      await axe(page, `${device} steps`, '[data-install-steps]');
      if (device === 'inApp') {
        check('inApp: no “I’ve added it”', (await guide.getByRole('button', { name: 'I’ve added it' }).count()) === 0);
        await page.keyboard.press('Escape');
        check('inApp: Escape closes the steps', (await page.getByRole('dialog').count()) === 0);
      } else {
        await guide.getByRole('button', { name: 'I’ve added it' }).click();
        check(`${device}: “I’ve added it” is remembered`, !!(await kept(page, 'installed')) && (await page.getByRole('dialog').count()) === 0);
      }
      check(`${device}: the account menu still offers it`, await menuHasInstall(page));
      await ctx.close();
    }
    const ctx = await contextFor('android');
    const page = await open(ctx);
    await pass_(page, 60);
    check('Chrome on Android without an offer: nothing (it may be installed)', !(await isUp(page)));
    await offer(page);
    check('…with one: the prompt', await comesUp(page));
    await button(page, 'Install Now').click();
    check('…and the browser’s own window', (await page.evaluate(() => window.e2ePrompts)) === 1);
    await ctx.close();
    check('no script of the page failed', errors.length === 0, errors.join(' | '));
  });
}

if (PARTS.includes('D')) {
  for (const width of [390, 768, 1440, 2000]) {
    for (const lang of ['en', 'ar']) {
      for (const theme of ['light', 'dark']) {
        const tag = `${width}-${lang}-${theme}`;
        await block(`D. ${tag}`, async () => {
          await prefer({ locale: lang, theme });
          const ctx = await contextFor('desktop', { width, height: width === 390 ? 844 : 1000, lang, theme, touch: width < 1000 });
          const page = await up(ctx, { address: width === 390 ? '/my-tasks' : '/dashboard' });
          const l = await layout(page);
          check(`${tag}: the language and look asked for`, l.dir === (lang === 'ar' ? 'rtl' : 'ltr') && l.dark === (theme === 'dark'), JSON.stringify(l));
          check(`${tag}: inside the window, small, over no bar or notice, nothing cut, no sideways scroll`, l.inside && l.share < 0.35 && !l.over.length && !l.cut && !l.sideways, JSON.stringify(l));
          check(`${tag}: in the corner at the end side`, l.endSide <= 20, String(l.endSide));
          if (l.coarse) check(`${tag}: buttons at least 44 px`, l.short >= 44, String(l.short));
          await axe(page, tag, '[data-install-prompt]');
          await page.screenshot({ path: path.join(OUT, `prompt-${tag}.png`) });
          // Another notice at the foot of the page: the prompt gives way, and comes back.
          await page.evaluate(() => {
            const n = document.createElement('div');
            n.id = 'e2e-notice';
            n.className = 'pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4';
            n.textContent = 'Contoso-12 archived';
            document.body.append(n);
          });
          await pass_(page, 1);
          const aside = !(await isUp(page));
          await page.evaluate(() => document.getElementById('e2e-notice').remove());
          check(`${tag}: gives way to another notice, then comes back`, aside && (await comesUp(page)));
          await ctx.close();
        });
      }
    }
  }
  await prefer({ locale: 'en', theme: 'light' });
  check('no script of the pages failed', errors.length === 0, errors.join(' | '));
}

await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
