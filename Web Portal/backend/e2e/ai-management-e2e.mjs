/* global process, console, fetch, document, window, localStorage, sessionStorage */
// AI Management (Admin, Dec 2026 redesign) end to end, in a real Chrome against a local server and the stand-in AI
// (fake-ai-server.mjs, never a real provider): the empty page's first step; connecting a provider; the summary cards and
// what needs attention; the four parts in the address (cards, tabs, keyboard, Back, old #anchors, System Settings' link);
// models (search, filters, switch, Test); a default model; an AI feature and its search; a provider that fails. Then every
// part in English and Arabic, light and dark, at 390, 768, 1440 and 1920 px: no sideways scrolling and no axe violations.
//
//   node "Web Portal/backend/e2e/fake-ai-server.mjs" --port 4745 &
//   node "Web Portal/backend/e2e/ai-management-e2e.mjs" --base http://localhost:4740 --ai http://127.0.0.1:4745 [--headed]
//
// - The server serves the built website (WEB_ROOT) and the API on --base, on a database seeded with prisma/seed.ts,
//   started with ADMIN_TWO_STEP=off, TRAINING_TOUR_AUTO=off and AI_ALLOW_PRIVATE_HOSTS=true. The run removes every AI
//   provider first: use a throwaway database.
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one (channel 'chrome').
// - Screens: AIP_E2E_OUT, default C:/mico-dev/tmp/aip/screens. Exit code 0 = all passed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const BASE = arg('base', 'http://localhost:4740').replace(/\/+$/, '');
const AI = arg('ai', 'http://127.0.0.1:4745').replace(/\/+$/, '');
const OUT = path.resolve(process.env.AIP_E2E_OUT || 'C:/mico-dev/tmp/aip/screens');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);
const AXE = fs.readFileSync(process.env.AXE_PATH || 'D:/mico-release/audit-tools/node_modules/axe-core/axe.min.js', 'utf8');
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(AI)) throw new Error('--ai must be the stand-in AI on this computer');

let pass = 0;
let fail = 0;
let n = 0;
const check = (name, ok, detail = '') => {
  n++;
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${n}. ${name}${detail && !ok ? ` — ${String(detail).slice(0, 500)}` : ''}`);
  return ok;
};
let current = null;
async function block(title, fn) {
  console.log(`\n── ${title}`);
  try {
    await fn();
  } catch (e) {
    fail++;
    console.log(`FAIL ${title}: ${e?.message?.slice(0, 500) ?? e}`);
    if (current) await current.screenshot({ path: path.join(OUT, `fail-${title.replace(/[^A-Za-z0-9]+/g, '-')}.png`), fullPage: true }).catch(() => {});
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => false);
    if (v || Date.now() > end) return v;
    await sleep(150);
  }
}

async function login(identifier) {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: PASSWORD }) });
  const body = await r.json();
  if (!body?.data?.accessToken) throw new Error(`API sign-in as ${identifier} failed (${r.status}) — is the server running with ADMIN_TWO_STEP=off?`);
  return body.data;
}
const admin = await login('admin');
const api = async (method, p, body) => {
  const r = await fetch(`${BASE}/api/v1${p}`, { method, headers: { authorization: `Bearer ${admin.accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  if (r.status >= 300) throw new Error(`${method} ${p}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text).data : null;
};
const config = () => api('GET', '/ai/config');
for (const p of (await config()).providers) await api('DELETE', `/ai/providers/${p.id}`);
await api('PUT', '/system-settings/aiFeatures.smartReply', { value: true });

const browser = await chromium.launch({ channel: 'chrome', headless: !process.argv.includes('--headed') });
const errors = [];
async function open({ width = 1440, height = 900, lang = 'en', theme = 'light', touch = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', bypassCSP: true, ...(touch ? { hasTouch: true, isMobile: width < 768 } : {}) });
  await ctx.addInitScript(
    ({ s, l, th }) => {
      if (window !== window.top || window.location.protocol === 'about:' || sessionStorage.getItem('e2e.ready')) return;
      localStorage.setItem('mico360.theme', th);
      localStorage.setItem('mico360.lang', l);
      localStorage.setItem('mico360.accessToken', s.accessToken);
      localStorage.setItem('mico360.refreshToken', s.refreshToken);
      localStorage.setItem('mico360.user', JSON.stringify(s.user));
      sessionStorage.setItem('e2e.ready', '1');
    },
    { s: admin, l: lang, th: theme },
  );
  const page = await ctx.newPage();
  current = page;
  page.on('pageerror', (e) => errors.push(`${width}/${lang}: ${e.message}`));
  page.on('dialog', (d) => void d.accept());
  return { ctx, page };
}
const shot = (page, name, fullPage = true) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage }).catch(() => {});
const axe = async (page) => {
  await page.addScriptTag({ content: AXE });
  return page.evaluate(async () => {
    const r = await window.axe.run(document.querySelector('[data-ai-management]'), { resultTypes: ['violations'] });
    return r.violations.map((x) => `${x.id} (${x.impact}): ${x.nodes.slice(0, 3).map((nd) => nd.target).join(' ; ')}`);
  });
};
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

await api('PUT', '/users/me/preferences', { locale: 'en', theme: 'light' });
const { ctx, page } = await open();
const fact = (part) => page.locator(`[data-ai-fact="${part}"]`);
const tab = (name) => page.getByRole('tab', { name, exact: true });
const selected = async (name) => (await tab(name).getAttribute('aria-selected')) === 'true';
const factSays = (part, re) => until(async () => re.test((await fact(part).innerText()).replace(/\s+/g, ' ')));

await block('Nothing connected yet: one clear first step', async () => {
  await page.goto(`${BASE}/admin/ai`);
  await page.getByRole('heading', { name: 'Connect your first AI provider' }).waitFor({ timeout: 30000 });
  check('the summary says 0 providers and no chat model', (await factSays('providers', /connected 0 Connect one/i)) && (await factSays('defaults', /None AI can’t answer/i)), await page.locator('[data-ai-summary]').innerText());
  await shot(page, '01-empty');
  await tab('Features').click();
  check('another part says what to do first', await page.locator('[data-ai-problem="no-provider"]').isVisible());
  await page.locator('[data-ai-problem="no-provider"]').getByRole('button', { name: 'Connect a provider' }).click();
  check('…and its button opens the form, ready to fill in', await until(async () => (await selected('Providers')) && (await page.evaluate(() => document.activeElement?.id)) === 'ap-preset'));
});

await block('Connect a provider', async () => {
  await page.getByLabel('Service').selectOption('custom');
  await page.locator('#ap-name').fill('Contoso AI');
  await page.locator('#ap-url').fill(`${AI}/v1`);
  await page.locator('#ap-key').fill('e2e-not-a-real-key');
  await page.getByRole('button', { name: 'Connect & load models' }).click();
  await page.getByText(/^Connected to Contoso AI: 1 model found\./).waitFor({ timeout: 20000 });
  const card = page.locator('[data-provider]').filter({ hasText: 'Contoso AI' });
  check('its card: working, 1 model, just loaded, the key as a hint only', /Working/i.test(await card.innerText()) && /1 on · 1 model/.test(await card.innerText()) && !(await page.locator('body').innerText()).includes('e2e-not-a-real-key'), await card.innerText());
  check('the summary follows: 1 working, 1 model, the chat model', (await factSays('providers', /connected 1 Working/i)) && (await factSays('models', /1 of 1 model/)) && (await factSays('defaults', /Contoso AI · chosen automatically/)));
  check('nothing needs attention any more', (await page.locator('[data-ai-notices]').count()) === 0);
  await page.getByLabel('Service').selectOption('custom');
  await page.locator('#ap-name').fill('Fabrikam AI');
  await page.locator('#ap-url').fill(`${AI}/many/v1`);
  await page.locator('#ap-key').fill('e2e-not-a-real-key');
  await page.getByRole('button', { name: 'Connect & load models' }).click();
  await page.getByText(/^Connected to Fabrikam AI: 10 models found\./).waitFor({ timeout: 20000 });
  check('a second one: 2 connected', await factSays('providers', /connected 2 Working/i));
  await page.locator('[data-provider]').filter({ hasText: 'Fabrikam AI' }).getByRole('button', { name: 'Refresh models' }).click();
  check('Refresh models says what changed', await until(async () => (await page.getByText('10 models offered · nothing new').count()) === 1));
  await shot(page, '02-providers-1440');
});

await block('The parts: cards, tabs, keyboard, Back and links', async () => {
  await page.goto(`${BASE}/admin/ai`);
  await fact('models').click();
  check('a card opens its part, in the address', await until(async () => (await selected('Models')) && page.url().endsWith('#ai-models')));
  await tab('Defaults').click();
  await until(() => selected('Defaults'));
  await page.keyboard.press('ArrowRight');
  check('the arrow keys move on', await until(async () => (await selected('Features')) && page.url().endsWith('#ai-features')));
  await page.goBack();
  check('Back: Defaults', await until(() => selected('Defaults')));
  await page.goBack();
  check('Back: Models', await until(() => selected('Models')));
  await page.goForward();
  check('Forward: Defaults', await until(() => selected('Defaults')));
  await page.reload();
  check('a reload keeps the part', await until(() => selected('Defaults'), 20000));
  for (const [anchor, name] of [['ai-features', 'Features'], ['ai-features-projects-h', 'Features'], ['ai-models-h', 'Models'], ['ai-providers-h', 'Providers']]) {
    await page.goto('about:blank');
    await page.goto(`${BASE}/admin/ai#${anchor}`);
    const inView = () =>
      page.evaluate((id) => {
        const r = document.getElementById(id)?.getBoundingClientRect();
        return !!r && r.height > 0 && r.top >= 0 && r.top < window.innerHeight;
      }, anchor);
    check(`#${anchor} lands on ${name}, in view`, (await until(() => selected(name), 20000)) && (await until(inView)));
  }
  await page.goto(`${BASE}/admin/settings`);
  const link = page.locator('a[href="/admin/ai#ai-features"]').first();
  if (!(await until(() => link.isVisible(), 5000))) await page.getByRole('button', { name: /^AI/ }).first().click();
  await link.click();
  check('System Settings’ “Open AI features” opens them', (await until(() => selected('Features'), 20000)) && (await page.getByRole('switch', { name: 'Smart reply' }).isVisible()));
});

await block('Models: find, switch, test', async () => {
  await tab('Models').click();
  const search = page.getByRole('searchbox', { name: 'Search models' });
  await search.fill('fabrikam-r');
  check('one search across both providers', (await page.locator('[data-ai-model]').count()) === 1 && (await page.locator('[data-ai-provider-models]').count()) === 1);
  const before = (await config()).models.filter((m) => m.enabled).length;
  const row = page.locator('[data-ai-model="fabrikam-reader"]');
  await row.getByRole('switch').click();
  check('switching it on is saved', await until(async () => (await config()).models.find((m) => m.modelKey === 'fabrikam-reader').enabled));
  check('…and the summary counts it', await factSays('models', new RegExp(`${before + 1} of 11 models`)));
  await row.getByRole('button', { name: /^Test / }).click();
  check('Test answers (from the stand-in)', await until(async () => /Works · answered in/.test(await row.innerText()), 20000), await row.innerText());
  await search.fill('');
  await page.getByRole('button', { name: 'Embeddings' }).click();
  check('the Embeddings filter', (await page.locator('[data-ai-model]').count()) === 2, await page.locator('[data-ai-model]').count());
  await search.fill('nothing like this');
  await page.getByRole('button', { name: 'Show all models' }).click();
  check('no match offers everything again', (await page.locator('[data-ai-provider-models]').count()) === 2);
  await page.getByRole('button', { name: /^Show \d+ more model/ }).first().click();
  await shot(page, '03-models-1440');
  await tab('Providers').click();
  await page.getByRole('button', { name: 'See the models of Contoso AI' }).click();
  check('“See models” shows that provider’s only', await until(async () => (await selected('Models')) && (await page.locator('[data-ai-provider-models]:visible').count()) === 1), await page.locator('#ai-panel-models').innerText());
});

await block('A default model', async () => {
  await tab('Defaults').click();
  const chat = page.getByRole('combobox', { name: 'Default Chat model' });
  const reader = (await config()).models.find((m) => m.modelKey === 'fabrikam-reader');
  await chat.selectOption(reader.id);
  check('the choice is saved', await until(async () => (await config()).defaults.chat === reader.id));
  check('…and the summary names it, chosen by an administrator', await factSays('defaults', new RegExp(`${reader.displayName}.*chosen by an administrator`)), await fact('defaults').innerText());
  await shot(page, '04-defaults-1440');
  await api('PATCH', `/ai/models/${reader.id}/enabled`, { enabled: false });
  await page.reload();
  const notice = page.locator('[data-ai-problem="default-chat"]');
  const kept = (await config()).defaults.chat === reader.id;
  if (kept) {
    check('a chosen model that is off is named, with the way to change it', await until(() => notice.isVisible(), 15000));
    await notice.getByRole('button', { name: 'Change the default' }).click();
    check('…on its own box', await until(async () => (await page.evaluate(() => document.activeElement?.id)) === 'ai-default-chat'));
    await chat.selectOption('');
  } else check('switching a chosen model off frees the default (no notice)', (await notice.count()) === 0);
  check('Automatic again', await until(async () => !(await config()).defaults.chat));
});

await block('A feature', async () => {
  await page.goto(`${BASE}/admin/ai#ai-features`);
  const sw = page.getByRole('switch', { name: 'Smart reply' });
  await sw.waitFor({ timeout: 20000 });
  const onNow = async () => Number(/(\d+) of 15/.exec((await fact('features').innerText()).replace(/\s+/g, ' '))?.[1]);
  await until(async () => Number.isFinite(await onNow()));
  const before = await onNow();
  await sw.click();
  check('switched off, saved, and the counts follow', await until(async () => (await sw.getAttribute('aria-checked')) === 'false' && (await onNow()) === before - 1 && /3 of 4 on/i.test(await page.locator('[data-ai-feature-group="daily"]').innerText())), await onNow());
  await sw.click();
  check('and on again', await until(async () => (await onNow()) === before));
  await page.getByRole('searchbox', { name: 'Search AI features' }).fill('translate');
  check('the search finds a feature by name', (await page.locator('#ai-features').getByRole('switch').count()) === 1);
  await page.getByRole('searchbox', { name: 'Search AI features' }).fill('');
  await shot(page, '05-features-1440');
});

await block('A provider that fails', async () => {
  await api('POST', '/ai/providers', { name: 'Northwind AI', kind: 'custom', preset: 'custom', apiBaseUrl: `${AI}/broken/v1`, apiKey: 'e2e-not-a-real-key' });
  await page.goto('about:blank');
  await page.goto(`${BASE}/admin/ai#ai-models`);
  const notice = page.locator('[data-ai-problem^="provider-"]');
  await notice.waitFor({ timeout: 20000 });
  check('named under Needs attention and counted on the card', /Northwind AI has a problem/.test(await notice.innerText()) && (await factSays('providers', /connected 3 1 problem/i)), await fact('providers').innerText());
  await notice.getByRole('button', { name: 'See the provider' }).click();
  const card = page.locator('[data-provider]').filter({ hasText: 'Northwind AI' });
  check('its card is in view with the reason', await until(async () => (await card.isVisible()) && /Couldn’t load the models:/.test(await card.innerText())), await card.innerText());
  await shot(page, '06-problem-1440');
  await card.getByRole('switch').click();
  check('switched off, it no longer counts as a problem', await until(async () => (await page.locator('[data-ai-notices]').count()) === 0 && /Switched off/i.test(await card.innerText())));
  await card.getByRole('switch').click();
  await notice.waitFor({ timeout: 10000 });
});
await ctx.close();

const PARTS = ['providers', 'models', 'defaults', 'features'];
for (const lang of ['en', 'ar']) {
  for (const [width, height] of [[390, 844], [768, 1024], [1440, 900], [1920, 1080]]) {
    for (const theme of ['light', 'dark']) {
      await block(`${lang}, ${theme}, ${width}px`, async () => {
        await api('PUT', '/users/me/preferences', { locale: lang, theme }); // the account's own choice wins over the device's
        const { ctx: c, page: p } = await open({ width, height, lang, theme, touch: width <= 768 });
        for (const part of PARTS) {
          await p.goto(`${BASE}/admin/ai#ai-${part}`);
          await p.locator(`#ai-tab-${part}[aria-selected="true"]`).waitFor({ timeout: 20000 });
          if (part === 'features') await p.getByTestId('meeting-ai-settings').getByRole('switch').first().waitFor({ timeout: 20000 });
          await until(async () => (await p.locator('.skeleton:visible').count()) === 0);
          if (part === 'providers') check(`${lang} ${theme} ${width}: the page is in that language and theme`, await p.evaluate(([l, th]) => (document.documentElement.dir || 'ltr') === (l === 'ar' ? 'rtl' : 'ltr') && (document.documentElement.dataset.theme === 'dark') === (th === 'dark'), [lang, theme]));
          const over = await sideways(p);
          const v = await axe(p);
          check(`${lang} ${theme} ${width} ${part}: fits, and no axe violations`, over <= 1 && v.length === 0, `overflow ${over}; ${v.join(' | ')}`);
          if (width === 768 && theme === 'light') {
            const small = await p.evaluate((x) => [...document.querySelectorAll(`#ai-panel-${x} button, #ai-panel-${x} select, #ai-panel-${x} input:not([type=checkbox]), [data-ai-management] [role=tab]`)].filter((e) => e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().height < 43.5).map((e) => `${e.tagName} ${e.getAttribute('aria-label') || e.textContent} ${e.getBoundingClientRect().height}`), part);
            check(`${lang} tablet ${part}: every control is 44px tall`, small.length === 0, small.join(' | '));
          }
          await p.evaluate(() => window.scrollTo(0, 0));
          await shot(p, `${lang}-${theme}-${width}-${part}`);
        }
        await c.close();
      });
    }
  }
}
await api('PUT', '/users/me/preferences', { locale: 'en', theme: 'light' });

check('no errors in the pages', errors.length === 0, errors.join(' | '));
await browser.close();
console.log(`\n${pass} passed, ${fail} failed. Screens: ${OUT}`);
process.exit(fail ? 1 : 0);
