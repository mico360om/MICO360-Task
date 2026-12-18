/* global process, console, fetch, window, document, sessionStorage, localStorage, getComputedStyle */
// The Kanban board with the keyboard and a screen reader (12 Dec 2026), end to end in a real browser, plus an
// automated axe scan (WCAG 2.1 AA) of the board page: a project's board, the All projects board, Month view and
// the "Move to column…" window. Checks Tab → Space → arrows → Space (and Escape) against the polite live region's
// words and the server, and that a mouse drag still moves a card. Makes one throwaway project and removes it.
//
//   node "Web Portal/frontend/tools/board-a11y-e2e.mjs" --base http://localhost:4545
//
// Needs a running server with the built web app and the demo seed (admin@mico360.test, the seed's DEV_PASSWORD),
// and Playwright + axe-core: from AUDIT_TOOLS_DIR (default D:/mico-release/audit-tools) or this repository's own
// node_modules. Sign-in: E2E_EMAIL / E2E_PASSWORD override the seed's admin.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const toolsDir = process.env.AUDIT_TOOLS_DIR || 'D:/mico-release/audit-tools';
const requireFrom = [path.join(toolsDir, 'package.json'), import.meta.url].map((p) => createRequire(p));
const resolve = (id) => {
  for (const r of requireFrom) {
    try {
      return r.resolve(id);
    } catch {
      // try the next place
    }
  }
  throw new Error(`${id} not found: install it or set AUDIT_TOOLS_DIR`);
};
const playwright = await import(pathToFileURL(resolve('playwright')).href);
const { chromium } = playwright.chromium ? playwright : playwright.default;
const axeSource = fs.readFileSync(resolve('axe-core/axe.min.js'), 'utf8');

const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const BASE = arg('base', 'http://localhost:4545');
const SEED = path.join(here, '../../backend/prisma/seed.ts');
const EMAIL = process.env.E2E_EMAIL || 'admin@mico360.test';
const PASSWORD = process.env.E2E_PASSWORD || /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(SEED, 'utf8'))[1];

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} — ${name}${detail ? ` — ${detail}` : ''}`);
};
const attempt = async (name, fn) => {
  try {
    await fn();
  } catch (err) {
    check(name, false, String(err?.message ?? err).split('\n').slice(0, 3).join(' / '));
  }
};

const login = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: EMAIL, password: PASSWORD, acceptChallenge: true }) });
const admin = (await login.json()).data;
if (!admin?.accessToken) throw new Error(`could not sign in as ${EMAIL} (status ${login.status})`);
const api = async (method, url, body) => {
  const r = await fetch(`${BASE}/api/v1${url}`, { method, headers: { authorization: `Bearer ${admin.accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
};

const stamp = Date.now().toString(36).slice(-4).toUpperCase();
const config = (await (await fetch(`${BASE}/api/v1/config`)).json()).data;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: config.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const project = (await api('POST', '/projects', { name: `Acme keyboard board ${stamp}`, code: `KB${stamp}`, color: '#1E5A8B', status: 'ACTIVE' })).body.data;
const columns = (await api('GET', `/projects/${project.id}/columns`)).body.data.filter((c) => c.enabled !== false).sort((a, b) => a.position - b.position);
const [first, second] = columns;
const make = async (title, columnId = first.id) => (await api('POST', '/tasks', { title, projectId: project.id, columnId, priority: 'NORMAL', boardDate: today })).body.data;
const t1 = await make('Order cones');
const t2 = await make('Fix gate');
const t3 = await make('Paint fence');
const columnOf = async (task) => (await api('GET', `/tasks/${task.id}`)).body.data.columnId;

// Playwright's own Chromium, else the installed Google Chrome.
const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
await context.addInitScript((s) => {
  if (window !== window.top || sessionStorage.getItem('e2e.ready')) return;
  localStorage.setItem('mico360.theme', 'light');
  localStorage.setItem('mico360.accessToken', s.accessToken);
  localStorage.setItem('mico360.refreshToken', s.refreshToken);
  localStorage.setItem('mico360.user', JSON.stringify(s.user));
  sessionStorage.setItem('e2e.ready', '1');
}, admin);
const page = await context.newPage();
page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
const live = page.getByTestId('board-live');
const card = (task) => page.locator(`[data-card-key="${task.key}"]`);
const saysSoon = async (words) => {
  for (let i = 0; i < 30; i++) {
    if (((await live.textContent()) ?? '').includes(words)) return true;
    await page.waitForTimeout(100);
  }
  return false;
};
async function axe(name) {
  await page.evaluate(axeSource);
  const v = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })).violations.map((x) => `${x.id} (${x.impact}): ${x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`));
  check(`axe: ${name}`, v.length === 0, v.join(' ; '));
}

try {
  await page.goto(`${BASE}/board?project=${project.id}`);
  await card(t2).waitFor();
  await page.waitForTimeout(600);
  await axe('a project’s board');

  await attempt('keyboard move', async () => {
    await card(t2).focus();
    const hint = await card(t2).evaluate((el) => document.getElementById(el.getAttribute('aria-describedby') ?? '')?.textContent ?? '');
    check('focus: the card says how to move it', hint.includes('Press Space to pick up. Use arrow keys to move. Space to drop, Escape to cancel.'), hint);
    const ring = await card(t2).evaluate((el) => getComputedStyle(el).boxShadow);
    check('focus: a visible focus ring', ring !== 'none', ring);
    await page.keyboard.press('Space');
    check('Space picks it up and says where it is', await saysSoon(`Picked up task ${t2.key} Fix gate. Column ${first.name}, position 2 of 3.`), (await live.textContent()) ?? '');
    check('the picked-up card is marked', (await card(t2).getAttribute('data-picked-up')) === 'true');
    await page.keyboard.press('ArrowRight');
    check('Right moves it to the next column, said', await saysSoon(`Moved to ${second.name}, position 1 of 1.`), (await live.textContent()) ?? '');
    await page.keyboard.press('Space');
    check('Space drops it, said', await saysSoon(`Dropped in ${second.name}.`), (await live.textContent()) ?? '');
    await page.waitForTimeout(800);
    check('the server has it in the new column', (await columnOf(t2)) === second.id);
    check('the keyboard stays on the moved card', await card(t2).evaluate((el) => el === document.activeElement));
  });

  await attempt('keyboard cancel', async () => {
    await card(t1).focus();
    await page.keyboard.press('Space');
    await saysSoon(`Picked up task ${t1.key}`);
    // Final test (19 Dec 2026): the drag library starts listening for the arrow keys a moment after a card is picked up
    // (@dnd-kit KeyboardSensor.attach() adds its keydown listener in a setTimeout), so a key pressed in the very same
    // instant as "Picked up" is said is lost — a timing flake of this script, never something a person can do. Wait for
    // the card to be marked picked up and that moment to pass, as the "keyboard move" block above does, then press keys.
    check('the picked-up card is marked', (await card(t1).getAttribute('data-picked-up')) === 'true');
    await page.waitForTimeout(150);
    await page.keyboard.press('ArrowRight');
    // And wait for the move to be said before Escape, as a person hears it.
    check('Right moves it while picked up, said', await saysSoon(`Moved to ${second.name}`), (await live.textContent()) ?? '');
    await page.keyboard.press('Escape');
    check('Escape puts it back, said', await saysSoon(`Cancelled. Back in ${first.name}.`), (await live.textContent()) ?? '');
    await page.waitForTimeout(500);
    check('nothing moved on the server', (await columnOf(t1)) === first.id);
  });

  await attempt('Move to column', async () => {
    await card(t3).hover();
    await page.getByRole('button', { name: `More actions for ${t3.key}` }).click();
    await page.getByRole('menuitem', { name: 'Move to column…' }).click();
    const dialog = page.getByRole('dialog', { name: `Move ${t3.key} to…` });
    await dialog.waitFor();
    await axe('the “Move to column…” window');
    await dialog.getByRole('button', { name: second.name, exact: true }).click();
    check('Move to column… says so', await saysSoon(`Moved ${t3.key} to ${second.name}.`), (await live.textContent()) ?? '');
    await page.waitForTimeout(800);
    check('Move to column… moved it on the server', (await columnOf(t3)) === second.id);
  });

  await attempt('mouse drag', async () => {
    const from = await card(t1).boundingBox();
    const to = await page.locator(`section[aria-label="${second.name}"]`).boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2, { steps: 4 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height - 40, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(1000);
    check('a mouse drag still moves a card', (await columnOf(t1)) === second.id);
  });

  await attempt('Month view', async () => {
    await page.getByRole('button', { name: 'Month view', exact: true }).click();
    await card(t2).waitFor();
    await page.waitForTimeout(600);
    await axe('Month view');
    await card(t2).focus();
    await page.keyboard.press('Space');
    check('Month view: Space picks a card up', await saysSoon(`Picked up task ${t2.key}`), (await live.textContent()) ?? '');
    await page.keyboard.press('Escape');
    await saysSoon('Cancelled.');
    await page.getByRole('button', { name: 'Day view', exact: true }).click();
  });

  await attempt('All projects', async () => {
    await page.goto(`${BASE}/board?project=all`);
    await card(t2).waitFor();
    await page.waitForTimeout(600);
    await axe('the All projects board');
  });
} finally {
  await browser.close();
  for (const t of [t1, t2, t3]) await api('DELETE', `/tasks/${t.id}`);
  console.log('delete project', (await api('DELETE', `/projects/${project.id}`)).status);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
