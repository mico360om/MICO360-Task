/* global process, console, fetch, document, window */
// Monthly management reporting (owner, 20 Dec 2026; design §7) end to end, in a real Chrome against a local server that
// serves the built website, with the monthly-report clock moved (MONTHLY_REPORTS_CLOCK_OFFSET_MS, a TEST server only),
// the sweep every 3 s (MONTHLY_REPORTS_SWEEP_MS, spread 0), the stand-in AI (fake-ai-server.mjs, never a real provider)
// and the email test mailbox — never a real email, push or SMS. The script starts and restarts the server itself
// (mreport-srv.sh) on one database:
//
//   A. The 15th of this month (M): the administrator builds a template in the browser (adds a number field with a
//      target) and assigns it to a Contoso project and a Northwind department from M. Nothing opens before the 20th.
//   B. The 20th: both reports open; Omar (the writer) gets an open notice for each, the reviewer none.
//   C. Omar fills in and submits; approving now is refused ("Approval opens on …"); Sara starts the review, leaves a
//      field comment and returns it; Omar changes it and submits again.
//   D. The 2nd of M+1: Sara approves (Omar can't approve his own). Every report approved → the automatic consolidated
//      report (plain summary: "Add the AI summary to automatic builds" is off by default; the page offers "Write AI
//      summary"). The administrator builds a new version:
//      the stand-in AI's wording replaces the plain one, its invented figure and unknown source are replaced, a rebuild
//      with the same figures makes no AI call, PDF in English and Arabic.
//   E. The distribution list (in the browser) and Send to management: one email per person with a sign-in link and no
//      attachment, a bell notice; who is on the list reads it. The administrator switches the AI switch on (named as
//      the one charged); a reopened, changed and re-approved report then gets an automatic version WITH the AI's
//      wording (one AI call), while All companies (switch off) stays plain.
//   F. History and Trends; a non-writer (a project member) and a company Manager get 404 everywhere.
//   H. (21 Dec 2026) A ready-made template, imported and used with no editing; the cards' numbers; the 12 sections; one
//      company never seeing another's; the PDF in both languages; automatic sending switched on through its preview, due
//      before the approval (one notice, no email) and sent once after it; the history; a PDF too large to attach.
//      Sending again says it already went; two administrators can't replace each other's words.
//   I. A report approved after the next month began still goes by itself, once.
//   G. The pages in English and Arabic at 390, 768 and 1440 px: axe (no serious or critical), no sideways scrolling,
//      screenshots named <page>-<lang>-<width>-<MR_SHOT_TAG>.png (default "before"; MR_SHOT_TAG=after for the design pass).
//
//   node "Web Portal/backend/e2e/monthly-reports-e2e.mjs" [--headed]
//
// Env: MR_SRV (default C:/mico-dev/db/mreport-srv.sh), MR_KILL, MR_DB_PORT (3601), MR_HP (4760), MR_AI_PORT (4778),
// MR_E2E_OUT (screens, default C:/mico-dev/tmp/mreport/screens), MR_SHOT_TAG (screenshot name suffix, default before).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const flag = (name) => process.argv.includes(`--${name}`);
const PORT = Number(process.env.MR_HP || 4760);
const BASE = `http://localhost:${PORT}`;
const DBP = process.env.MR_DB_PORT || '3601';
const SRV = process.env.MR_SRV || 'C:/mico-dev/db/mreport-srv.sh';
const KILL = process.env.MR_KILL || 'C:/mico-dev/db/mreport-kill.sh';
const AI_PORT = Number(process.env.MR_AI_PORT || 4778);
const AI = `http://127.0.0.1:${AI_PORT}/v1`;
const NAME = 'e2e';
// Where MR_SRV writes (its srv-<name> folder), the screens and the report files.
const TMP = process.env.MR_TMP || 'C:/mico-dev/tmp/mreport';
const MAIL = `${TMP}/srv-${NAME}/mail`;
const FILES = `${TMP}/e2e-report-files`;
const OUT = path.resolve(process.env.MR_E2E_OUT || `${TMP}/screens`);
/** The default day a consolidated report is put together and sent on. */
const SEND_DAY = 10;
// G's screenshots end in -<MR_SHOT_TAG>.png (default 'before'). Any other tag (the design pass's 'after') keeps the folder,
// so the 'before' set stays beside the new one; only the default run starts from an empty folder.
const SHOT_TAG = (process.env.MR_SHOT_TAG || 'before').replace(/[^A-Za-z0-9_-]/g, '') || 'before';
if (SHOT_TAG === 'before') fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
fs.rmSync(FILES, { recursive: true, force: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);
const AXE = fs.readFileSync(process.env.AXE_PATH || 'D:/mico-release/audit-tools/node_modules/axe-core/axe.min.js', 'utf8');
// The PDFs are read back as text with the server's own reader (the built copy).
const { readPdfText } = createRequire(import.meta.url)(path.join(here, '..', 'dist', 'src', 'lib', 'pdf-read-text.js'));
const pdfText = (buf) => readPdfText(buf).text ?? '';
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];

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
    if (current) await current.screenshot({ path: path.join(OUT, `fail-${title.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 80)}.png`), fullPage: true }).catch(() => {});
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => false);
    if (v || Date.now() > end) return v;
    await sleep(300);
  }
}

// ── the company's clock: Asia/Muscat (UTC+4, no summer time) ──
const MUSCAT = 4 * 3600_000;
const TODAY = new Date(Date.now() + MUSCAT).toISOString().slice(0, 10);
const [TY, TM] = TODAY.split('-').map(Number);
const M = `${TY}-${String(TM).padStart(2, '0')}`;
const nextY = TM === 12 ? TY + 1 : TY;
const nextM = TM === 12 ? 1 : TM + 1;
const M1 = `${nextY}-${String(nextM).padStart(2, '0')}`;
/** The offset that makes the monthly-report clock read hh:00 on that day in Muscat. */
const offsetTo = (y, m, d, hh = 10) => Date.UTC(y, m - 1, d, hh) - MUSCAT - Date.now();

// ── the stand-in AI ──
try {
  execFileSync('bash', [KILL, String(AI_PORT)], { stdio: 'ignore' });
} catch {
  /* nothing to stop */
}
const fakeAi = spawn(process.execPath, [path.join(here, 'fake-ai-server.mjs'), '--port', String(AI_PORT)], { stdio: 'ignore' });
const aiCalls = async () => (await (await fetch(`http://127.0.0.1:${AI_PORT}/calls`)).json()).kinds?.['monthly-summary'] ?? 0;

function startServer(offset, { keep, more = [] } = {}) {
  try {
    execFileSync('bash', [KILL, String(PORT)], { stdio: 'ignore' });
  } catch {
    /* nothing to stop */
  }
  const env = { ...process.env, MR_HP: String(PORT), ...(keep ? { MR_KEEP_DB: '1' } : {}) };
  const extra = [`MONTHLY_REPORTS_CLOCK_OFFSET_MS=${offset}`, 'MONTHLY_REPORTS_SWEEP_MS=3000', 'MONTHLY_REPORTS_SPREAD_MS=0', 'ADMIN_TWO_STEP=off', `MONTHLY_REPORT_FILES_DIR=${FILES}`, ...more];
  // The mail folder survives a restart (mreport-srv.sh clears it): keep a copy of what was sent.
  const saved = keep && fs.existsSync(MAIL) ? fs.readdirSync(MAIL).map((f) => [f, fs.readFileSync(path.join(MAIL, f))]) : [];
  console.log(execFileSync('bash', [SRV, NAME, DBP, ...extra], { env, encoding: 'utf8', timeout: 600_000 }).trim());
  fs.mkdirSync(MAIL, { recursive: true });
  for (const [f, b] of saved) fs.writeFileSync(path.join(MAIL, f), b);
}

async function login(identifier, tries = 5) {
  // After a restart the old server's kept-alive socket can be reset once: try again.
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify({ identifier, password: PASSWORD, acceptChallenge: true }) }).catch(async (e) => {
    if (tries <= 1) throw e;
    await sleep(1000);
    return null;
  });
  if (!r) return login(identifier, tries - 1);
  const body = await r.json();
  if (!body?.data?.accessToken) throw new Error(`API sign-in as ${identifier} failed (${r.status})`);
  return body.data;
}
const api = async (session, method, p, body, headers = {}) => {
  const r = await fetch(`${BASE}/api/v1${p}`, {
    method,
    headers: { authorization: `Bearer ${session.accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = r.headers.get('content-type') ?? '';
  if (!type.includes('json')) {
    const buf = Buffer.from(await r.arrayBuffer());
    return { status: r.status, type, size: buf.length, buf, disposition: r.headers.get('content-disposition') ?? '' };
  }
  const text = await r.text();
  return { status: r.status, type, body: text ? JSON.parse(text) : null };
};
const must = (r, what) => {
  if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body?.data;
};
const MR_TYPES = /^MONTHLY_REPORT_|^MANAGEMENT_REPORT_(READY|APPROVAL)$/;
const notices = async (s, type) => (must(await api(s, 'GET', '/notifications?limit=100'), 'notices') ?? []).filter((x) => (type ? x.type === type : MR_TYPES.test(x.type)));
const mails = () => (fs.existsSync(MAIL) ? fs.readdirSync(MAIL).filter((f) => f.endsWith('.txt')).map((f) => fs.readFileSync(path.join(MAIL, f), 'utf8')) : []);

// ─────────────────────────────────────────── set-up and A. the 15th ───────────────────────────────────────────
startServer(offsetTo(TY, TM, 15));
let S = {};
const signInAll = async () => {
  for (const u of ['admin', 'omar', 'sara', 'yusuf', 'hana', 'mariam']) {
    S[u] = await login(u);
    // The profile window (1.49.0) would open over the pages.
    await api(S[u], 'POST', '/users/me/profile-setup/shown');
  }
};
await signInAll();
const people = must(await api(S.admin, 'GET', '/users'), 'users');
const idOf = (u) => people.find((p) => p.username === u)?.id;
const ids = Object.fromEntries(['admin', 'omar', 'sara', 'yusuf', 'hana', 'mariam'].map((u) => [u, idOf(u)]));
const stamp = Date.now().toString(36).slice(-4).toUpperCase();
const companyId = must(await api(S.admin, 'GET', '/me/companies'), 'companies').companies[0].id;
const PROJECT_NAME = `Contoso Tower fit-out ${stamp}`;
const DEPT_NAME = `Northwind Logistics ${stamp}`;
const TEMPLATE_NAME = 'Contoso monthly site report';
const project = must(await api(S.admin, 'POST', '/projects', { name: PROJECT_NAME, code: `CT${stamp}`, color: '#1E5A8B', status: 'ACTIVE' }), 'project');
must(await api(S.admin, 'POST', `/projects/${project.id}/members`, { userIds: [ids.omar, ids.sara, ids.yusuf] }), 'team');
const dept = must(await api(S.admin, 'POST', '/departments', { name: DEPT_NAME, companyId }), 'department');
must(await api(S.admin, 'PUT', `/projects/${project.id}/departments`, { departmentIds: [dept.id] }), 'project department');

// The stand-in AI as the chat provider.
{
  const cfg = must(await api(S.admin, 'POST', '/ai/providers', { name: 'E2E stand-in AI', kind: 'custom', apiBaseUrl: AI, apiKey: 'e2e-not-a-real-key' }), 'add the stand-in AI');
  const providerId = cfg.providers.find((p) => p.name === 'E2E stand-in AI').id;
  must(await api(S.admin, 'PUT', `/ai/providers/${providerId}`, { enabled: true }), 'turn the stand-in AI on');
  const cfg2 = must(await api(S.admin, 'GET', '/ai/config'), 'AI config');
  if (!cfg2.models.some((m) => m.providerId === providerId && m.modelKey === 'fake-chat')) must(await api(S.admin, 'POST', '/ai/models', { providerId, modelKey: 'fake-chat', capabilities: ['chat'], enabled: true }), 'add the chat model');
}

const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const errors = [];
async function contextFor(session, { width = 1440, height = 900, lang = 'en', phone = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', bypassCSP: true, acceptDownloads: true, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  await ctx.addInitScript(({ s, l }) => {
    if (window !== window.top || sessionStorage.getItem('e2e.ready')) return;
    localStorage.setItem('mico360.theme', 'light');
    localStorage.setItem('mico360.lang', l);
    localStorage.setItem('mico360.accessToken', s.accessToken);
    localStorage.setItem('mico360.refreshToken', s.refreshToken);
    localStorage.setItem('mico360.user', JSON.stringify(s.user));
    sessionStorage.setItem('e2e.ready', '1');
  }, { s: session, l: lang });
  const page = await ctx.newPage();
  current = page;
  page.on('pageerror', (e) => errors.push(`${width}/${lang}: ${e.message}`));
  return { ctx, page };
}
const setLocale = async (session, locale) => must(await api(session, 'PUT', '/users/me/preferences', { locale }), `locale ${locale}`);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true }).catch(() => {});
async function axeCheck(page, name, selector) {
  await page.addScriptTag({ content: AXE });
  const v = await page.evaluate(async (sel) => {
    const r = await window.axe.run(sel ? document.querySelector(sel) : document, { resultTypes: ['violations'] });
    return r.violations.filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => `${x.id}: ${x.nodes.slice(0, 3).map((nn) => nn.target).join(' ; ')}`);
  }, selector ?? null);
  check(`${name}: no serious or critical accessibility problems (axe)`, v.length === 0, v.join(' | '));
}
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
/** Settings & distribution: the consolidated report whose settings show. */
const pickScope = async (page, scope) => {
  await page.locator('[data-settings-card]').first().waitFor({ timeout: 20000 });
  await page.locator('select:has(option[value="all"])').first().selectOption(scope);
};
const fieldset = (page, legend) => page.locator('fieldset').filter({ has: page.locator('legend', { hasText: legend }) }).first();

let readyTemplates = [];
await block('A. Ready-made templates: preview, Import all, published and ready to assign', async () => {
  const { ctx, page } = await contextFor(S.admin);
  await page.goto(`${BASE}/admin/monthly-reports`);
  await page.locator('[data-ready]').first().waitFor({ timeout: 20000 });
  check('the panel offers fifteen, open while none is imported', (await page.locator('[data-ready]').count()) === 15);
  await shot(page, 'A0-ready-panel');
  await page.locator('[data-ready="hr"]').getByRole('button', { name: /^Preview/ }).click();
  const dialog = page.locator('[data-template-dialog]');
  await dialog.waitFor({ timeout: 10000 });
  await dialog.locator('summary').first().click();
  check('the preview says where its sections go in the management report', /HR and manpower/.test(await dialog.innerText()));
  const wide = await dialog.evaluate((d) => ({ w: d.clientWidth, screen: innerWidth, sideways: [...d.querySelectorAll('*')].some((e) => e.clientWidth && getComputedStyle(e).overflowX !== 'visible' && getComputedStyle(e).overflowX !== 'hidden' && !e.closest('table, [role=region] [role=region]') && e.matches('[aria-label=Preview]') && e.scrollWidth > e.clientWidth) }));
  check('the preview uses the width of the screen, two columns, with nothing cut off', wide.w >= Math.min(1200, wide.screen * 0.8) && !wide.sideways, JSON.stringify(wide));
  await shot(page, 'A0-ready-preview');
  await dialog.getByRole('button', { name: 'Close' }).click();
  check('nothing is imported by looking', must(await api(S.admin, 'GET', '/monthly-reports/templates'), 'templates').length === 0);
  await page.getByRole('button', { name: 'Import all', exact: true }).click();
  check('“15 templates imported. They are published and ready to assign.”', !!(await until(async () => (await page.getByText('15 templates imported. They are published and ready to assign.').count()) > 0)));
  readyTemplates = must(await api(S.admin, 'GET', '/monthly-reports/templates'), 'templates');
  check('fifteen templates, version 1, active, with no draft', readyTemplates.length === 15 && readyTemplates.every((x) => x.version === 1 && x.status === 'ACTIVE' && !x.draft && x.readyKey), JSON.stringify(readyTemplates.map((x) => [x.name, x.version, x.status, x.readyKey])));
  check('the button then says all are imported, and is off', !!(await until(async () => page.getByRole('button', { name: 'All are imported' }).isDisabled(), 8000)));
  await page.locator('[data-ready-templates]').getByText('Arabic', { exact: true }).click();
  await until(async () => (await page.locator('[data-ready] [dir="rtl"]').count()) === 15);
  await page.getByRole('button', { name: 'Import all', exact: true }).click();
  check('the Arabic ones too', !!(await until(async () => must(await api(S.admin, 'GET', '/monthly-reports/templates'), 'templates').length === 30)));
  const again = must(await api(S.admin, 'POST', '/monthly-reports/templates/ready/import', { keys: ['hr'], lang: 'en' }), 'again');
  const now = must(await api(S.admin, 'GET', '/monthly-reports/templates'), 'templates');
  const first = readyTemplates.find((x) => /^hr\b/.test(x.readyKey));
  check('importing one again makes a second copy and leaves the first as it was', now.length === 31 && again.made[0].name !== first.name && JSON.stringify(now.find((x) => x.id === first.id).sections) === JSON.stringify(first.sections), again.made[0]?.name);
  await shot(page, 'A0-ready-imported');
  await ctx.close();
});


let template = null;
let numberField = null;
let matrixField = null;
await block('A. The administrator builds a template in the browser', async () => {
  const { ctx, page } = await contextFor(S.admin);
  await page.goto(`${BASE}/admin/monthly-reports`);
  await page.getByRole('button', { name: 'New template' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Template name').fill(TEMPLATE_NAME);
  await dialog.getByRole('button', { name: 'Create template' }).click();
  await page.locator('[data-template-builder]').waitFor({ timeout: 20000 });
  await page.locator('[data-section-editor]').first().waitFor({ timeout: 20000 });
  check('a new template starts with the seven standard sections', (await page.locator('[data-section-editor]').count()) === 7);
  // A number field with a target in the first section (Achievements).
  const first = page.locator('[data-section-editor]').first();
  await first.getByLabel('New field type').selectOption('NUMBER');
  await first.getByRole('button', { name: /^Add a field to/ }).click();
  const field = first.locator('[data-field-editor]').last();
  await field.getByLabel('Field label').fill('Snags closed');
  await field.getByLabel('Target (optional)').fill('20');
  // A matrix (owner, 21 Dec 2026): two rows; a colour, a yes/no, a number and a text column. In Challenges, so it goes to "Challenges and risks".
  const risks = page.locator('[data-section-editor="s_challenges"]');
  await risks.getByLabel('New field type').selectOption('MATRIX');
  await risks.getByRole('button', { name: /^Add a field to/ }).click();
  const mx = risks.locator('[data-field-editor]').last();
  await mx.getByLabel('Field label').fill('Risk matrix');
  await mx.getByLabel('Row 1 label').fill('Steel deliveries');
  await mx.getByRole('button', { name: 'Add row' }).click();
  await mx.getByLabel('Row 2 label').fill('Hot weather');
  for (const [i, [label, kind]] of [['How likely', 'rating'], ['Checked', 'yesno'], ['Days lost', 'number'], ['What we do', 'text']].entries()) {
    if (i) await mx.getByRole('button', { name: 'Add column' }).click();
    await mx.getByLabel(`Column ${i + 1} label`).fill(label);
    await mx.getByLabel(`Column ${i + 1} kind`).selectOption(kind);
  }
  await mx.scrollIntoViewIfNeeded();
  await shot(page, 'A1-matrix-builder');
  await page.getByRole('button', { name: 'Save draft' }).click();
  check('Save draft says reports still use version 1', !!(await until(async () => (await page.getByText('Draft saved. Reports use version 1 until you publish.').count()) > 0)));
  const mineOf = async () => must(await api(S.admin, 'GET', '/monthly-reports/templates'), 'templates').find((x) => x.name === TEMPLATE_NAME);
  const kept = await mineOf();
  check('…on the server: version 1 without the field, and a draft with it', kept.version === 1 && !JSON.stringify(kept.sections).includes('Snags closed') && JSON.stringify(kept.draft).includes('Snags closed'));
  const late = await api(S.admin, 'PUT', `/monthly-reports/templates/${kept.id}/draft`, { name: 'Overwritten', rev: Math.max(0, (kept.draftRev ?? kept.rev) - 1) });
  check('a second administrator’s save on an older copy is refused (409)', late.status === 409, JSON.stringify(late.body));
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Publish', exact: true }).click();
  check('Publish says “Published as version 2.”', !!(await until(async () => (await page.getByText('Published as version 2.').count()) > 0)));
  await shot(page, 'A1-template-builder-published');

  // Drag and drop with the mouse, back with the up button, then the handle with the keyboard.
  const order = () => page.locator('[data-section-editor]').evaluateAll((l) => l.map((x) => x.getAttribute('data-section-editor')));
  const started = await order();
  await page.getByRole('button', { name: 'Show titles only' }).click();
  const handle = page.locator('[data-section-editor]').nth(0).getByRole('button', { name: /^Drag/ });
  await handle.scrollIntoViewIfNeeded();
  const from = await handle.boundingBox();
  const top = await page.locator('[data-section-editor]').nth(0).boundingBox();
  const to = await page.locator('[data-section-editor]').nth(1).boundingBox();
  await page.mouse.move(from.x + 8, from.y + 8);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 30, { steps: 5 });
  await page.mouse.move(from.x + 8, from.y + 8 + (to.y - top.y), { steps: 12 });
  await sleep(300);
  await page.mouse.up();
  const swapped = async () => {
    const o = await order();
    return o[0] === started[1] && o[1] === started[0];
  };
  check('dragging the first section below the second swaps them', !!(await until(swapped, 5000)), (await order()).join());
  await sleep(500); // the drop swallows a click for a moment
  await page.locator('[data-section-editor]').nth(1).getByRole('button', { name: /^Move .* up/ }).press('Enter');
  check('the up button puts it back (keyboard)', !!(await until(async () => (await order()).join() === started.join(), 5000)), (await order()).join());
  await page.locator('[data-section-editor]').nth(0).getByRole('button', { name: /^Drag/ }).focus();
  await page.keyboard.press('Space');
  await sleep(300);
  await page.keyboard.press('ArrowDown');
  await sleep(400);
  await page.keyboard.press('Space');
  check('the handle works with the keyboard too', !!(await until(swapped, 5000)), (await order()).join());
  await sleep(400);
  await page.locator('[data-section-editor]').nth(1).getByRole('button', { name: /^Move .* up/ }).click();

  // Restore: version 1 into the draft; nothing is published by it; the draft is then discarded.
  await page.getByRole('button', { name: 'Open version 1' }).click();
  await page.locator('[data-template-dialog]').getByRole('button', { name: 'Restore this version' }).click();
  check('Restore puts version 1 in the draft', !!(await until(async () => (await page.getByText('Version 1 is now in the draft. Publish it to use it for new reports.').count()) > 0)));
  const restored = await mineOf();
  check('…and version 2 stays the published one', restored.version === 2 && !!restored.draft && JSON.stringify(restored.sections).includes('Snags closed') && !JSON.stringify(restored.draft).includes('Snags closed'));
  await shot(page, 'A1-template-draft');
  await page.getByRole('button', { name: 'Discard draft' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard draft' }).click();
  check('Discard draft goes back to version 2', !!(await until(async () => !(await mineOf()).draft)));
  const list = must(await api(S.admin, 'GET', '/monthly-reports/templates'), 'templates');
  template = list.find((x) => x.name === TEMPLATE_NAME);
  numberField = template?.sections[0].fields.find((f) => f.label === 'Snags closed');
  matrixField = template?.sections.find((x) => x.id === 's_challenges')?.fields.find((x) => x.type === 'MATRIX');
  check('…and the matrix, with its two rows and four kinds of column', matrixField?.rows.length === 2 && matrixField?.columns.map((c) => c.type).join() === 'rating,yesno,number,text', JSON.stringify(matrixField));
  check('the template is version 2 with the number field and its target', template?.version === 2 && numberField?.type === 'NUMBER' && numberField?.target === 20, JSON.stringify(template?.sections?.[0]));
  await ctx.close();
});

let assignment = null;
await block('A. …and assigns it to a Contoso project and a Northwind department from this month', async () => {
  const { ctx, page } = await contextFor(S.admin);
  await page.goto(`${BASE}/admin/monthly-reports?tab=assignments`);
  await page.getByRole('button', { name: 'New assignment' }).first().click();
  const dialog = page.locator('[data-assignment-dialog]');
  await dialog.waitFor({ timeout: 15000 });
  await fieldset(page, /^Projects/).getByRole('checkbox', { name: new RegExp(PROJECT_NAME) }).check();
  await fieldset(page, /^Departments/).getByRole('checkbox', { name: new RegExp(DEPT_NAME) }).check();
  await sleep(1500); // each target's default writers arrive
  await dialog.getByLabel(/^Template/).selectOption(template.id);
  const writers = fieldset(page, /^Who writes the report/);
  for (;;) {
    const extra = writers.getByRole('button', { name: /^Remove (?!Omar Ahmed)/ });
    if ((await extra.count()) === 0) break;
    await extra.first().click();
  }
  const omarBox = writers.getByRole('checkbox', { name: /^Omar Ahmed/ });
  if (!(await omarBox.isChecked())) await omarBox.check();
  await fieldset(page, /^Who reviews it/).getByRole('checkbox', { name: /^Sara Ahmed/ }).check();
  check('the first month is this month by default', (await dialog.getByLabel('First month').inputValue()) === M, await dialog.getByLabel('First month').inputValue());
  await shot(page, 'A2-assignment-dialog');
  await dialog.getByRole('button', { name: 'Create assignment' }).click();
  check('the assignment is saved', !!(await until(async () => (await page.getByText('Assignment saved.').count()) > 0)));
  const list = must(await api(S.admin, 'GET', '/monthly-reports/assignments'), 'assignments');
  assignment = list[0];
  check('…for both targets, Omar writes, Sara reviews, from this month, open 20 / due 5', list.length === 1 && assignment.targets.length === 2 && assignment.submitterIds.join() === ids.omar && assignment.reviewerIds.join() === ids.sara && assignment.startMonth === M && assignment.openDay === 20 && assignment.dueDay === 5, JSON.stringify(assignment));
  await ctx.close();
});

await block('A. Before the 20th nothing opens', async () => {
  await sleep(8000);
  check('no monthly report on the 15th', must(await api(S.admin, 'GET', '/monthly-reports?scope=all'), 'list').length === 0);
  check('no monthly-report notice', (await notices(S.omar)).length === 0);
});

// ─────────────────────────────────────────── B. the 20th ───────────────────────────────────────────
startServer(offsetTo(TY, TM, 20), { keep: true });
await signInAll();
let projectReport = null;
let deptReport = null;
await block('B. The 20th: both reports open; the writer is told', async () => {
  check('two reports open for Omar', !!(await until(async () => must(await api(S.omar, 'GET', '/monthly-reports?scope=mine'), 'mine').length === 2, 30000)));
  const mine = must(await api(S.omar, 'GET', '/monthly-reports?scope=mine'), 'mine');
  projectReport = mine.find((r) => r.kind === 'PROJECT');
  deptReport = mine.find((r) => r.kind === 'DEPARTMENT');
  check('…for this month, Pending, opened on the 20th, due early next month', [projectReport, deptReport].every((r) => r && r.month === M && r.status === 'PENDING' && r.openedOn === `${M}-20` && r.dueOn >= `${M1}-05` && !r.openedLate), JSON.stringify(mine));
  check('Omar gets an open notice for each', !!(await until(async () => (await notices(S.omar, 'MONTHLY_REPORT_OPEN')).length === 2, 20000)), JSON.stringify(await notices(S.omar)));
  const one = (await notices(S.omar, 'MONTHLY_REPORT_OPEN')).find((x) => x.entityId === projectReport.id);
  check('…linked to the report', one?.entityType === 'monthly-report', JSON.stringify(one));
  check('the reviewer gets no open notice', (await notices(S.sara, 'MONTHLY_REPORT_OPEN')).length === 0);
  await sleep(4000);
  check('still exactly two reports after more sweeps', must(await api(S.admin, 'GET', '/monthly-reports?scope=all'), 'all').length === 2);
  check('no open notice twice', (await notices(S.omar, 'MONTHLY_REPORT_OPEN')).length === 2);
});

// ─────────────────────────────────────────── C. fill in, submit, return, resubmit ───────────────────────────────────────────
// For H: an HR department on an imported template and a second company's project, assigned from this month but paused, so
// they don't open (or count) before H switches them on.
const HR_DEPT = `Northwind HR ${stamp}`;
const later = {};
await block('B. Two more assignments are made for later, paused', async () => {
  const assign = (body) => api(S.admin, 'POST', '/monthly-reports/assignments', { submitterIds: [ids.omar], reviewerIds: [ids.sara], reviewManagers: false, openDay: 20, dueDay: 5, startMonth: M, active: false, ...body });
  const hrDept = must(await api(S.admin, 'POST', '/departments', { name: HR_DEPT, companyId }), 'HR department');
  later.hr = must(await assign({ templateId: readyTemplates.find((x) => /^hr\b/.test(x.readyKey)).id, targets: [{ kind: 'DEPARTMENT', id: hrDept.id }] }), 'assign HR');
  const other = must(await api(S.admin, 'POST', '/companies', { name: `Fabrikam ${stamp}`, code: `FB${stamp}` }), 'second company');
  const prj = must(await api(S.admin, 'POST', '/projects', { name: `Fabrikam Depot ${stamp}`, code: `FD${stamp}`, color: '#7A3E9D', status: 'ACTIVE', companyIds: [other.id] }), 'its project');
  later.fabrikamCompany = other.id;
  later.fabrikam = must(await assign({ templateId: template.id, targets: [{ kind: 'PROJECT', id: prj.id }], submitterIds: [ids.admin] }), 'assign Fabrikam');
  await sleep(4000);
  check('paused assignments open nothing', must(await api(S.admin, 'GET', '/monthly-reports?scope=all'), 'all').length === 2);
});
/** Switches a paused assignment on. */
const resume = async (a) => Promise.resolve(must(await api(S.admin, 'PUT', `/monthly-reports/assignments/${a.id}`, { templateId: a.templateId, targets: a.targets.map((x) => ({ kind: x.kind, id: x.projectId ?? x.departmentId ?? x.targetKey.split(':')[1] })), submitterIds: a.submitterIds, reviewerIds: a.reviewerIds, reviewManagers: a.reviewManagers, openDay: a.openDay, dueDay: a.dueDay, startMonth: a.startMonth, active: true }), 'switch the assignment on')).then(async (r) => {
  check('the report opens as soon as its assignment is saved', must(await api(S.admin, 'GET', '/monthly-reports?scope=all'), 'all').some((x) => a.targets.some((t) => t.targetKey === x.targetKey)));
  return r;
});

await block('B. The Fill in button: on the setup page, the project’s Reports tab and My reports (owner, 21 Dec)', async () => {
  const view = must(await api(S.admin, 'GET', '/monthly-reports/assignments'), 'assignments').find((a) => a.id === assignment.id);
  check('the assignment names each open report and the next opening day', view.targets.every((x) => x.report?.month === M) && view.opensOn === `${M1}-20`, JSON.stringify(view));
  const { ctx, page } = await contextFor(S.omar);
  await page.goto(`${BASE}/projects/${projectReport.targetKey.split(':')[1]}`);
  const tab = page.getByRole('tab', { name: /^Reports/ });
  await tab.waitFor({ timeout: 20000 });
  check('the project shows a Reports tab with one waiting', /1$/.test((await tab.textContent()) ?? ''), await tab.textContent());
  await tab.click();
  const link = page.locator('[data-project-reports] a').filter({ hasText: 'Fill in' });
  await link.waitFor({ timeout: 10000 });
  await shot(page, 'B-project-reports-tab');
  await link.click();
  check('…Fill in opens the report', !!(await until(async () => page.url().includes(`/monthly-reports/${projectReport.id}`), 10000)), page.url());
  await ctx.close();
  const boss = await contextFor(S.admin);
  await boss.page.goto(`${BASE}/admin/monthly-reports?tab=assignments`);
  await boss.page.locator('[data-assignment-reports]').first().waitFor({ timeout: 20000 });
  await shot(boss.page, 'B-setup-open-reports');
  check('the setup page opens it too', (await boss.page.locator(`[data-assignment-reports] a[href="/monthly-reports/${projectReport.id}"]`).count()) === 1);
  await boss.ctx.close();
  check('the project’s own list has only its report', must(await api(S.admin, 'GET', `/monthly-reports?projectId=${projectReport.targetKey.split(':')[1]}`), 'by project').length === 1);
});

const detail = async (s, id) => must(await api(s, 'GET', `/monthly-reports/${id}`), 'report');
await block('C. Omar fills in the project report and submits it', async () => {
  const { ctx, page } = await contextFor(S.omar);
  await page.goto(`${BASE}/monthly-reports`);
  const row = page.locator(`[data-report="${projectReport.id}"]`);
  await row.waitFor({ timeout: 20000 });
  await shot(page, 'C1-my-reports');
  await row.getByRole('link').first().click();
  await page.locator('[data-monthly-report-page]').waitFor({ timeout: 20000 });
  const editor = page.locator('[data-field-type="LONG_TEXT"] [contenteditable="true"]').first();
  await editor.waitFor({ timeout: 20000 });
  await editor.click();
  await page.keyboard.type('Contoso Tower: level 12 ceilings finished and handed over.');
  await page.locator(`[data-report-field="${numberField.id}"] input`).first().fill('12');
  const grid = page.locator(`[data-report-field="${matrixField.id}"]`);
  await grid.getByRole('combobox', { name: 'Steel deliveries, How likely' }).selectOption('RED');
  await grid.getByRole('combobox', { name: 'Steel deliveries, Checked' }).selectOption('no');
  await grid.getByRole('textbox', { name: 'Steel deliveries, Days lost' }).fill('6');
  await grid.getByRole('textbox', { name: 'Steel deliveries, What we do' }).fill('Order two weeks earlier');
  await grid.getByRole('combobox', { name: 'Hot weather, How likely' }).selectOption('AMBER');
  await grid.scrollIntoViewIfNeeded();
  await shot(page, 'C1-matrix-answered');
  check('the answers save by themselves', !!(await until(async () => (await page.locator('[data-save-state="saved"]').count()) > 0, 20000)));
  check('…on the server', !!(await until(async () => (await detail(S.omar, projectReport.id)).answers[numberField.id] === 12, 10000)));
  const [steel, hot] = matrixField.rows.map((x) => x.id);
  const [likely, checked, days, doing] = matrixField.columns.map((x) => x.id);
  const kept = { [steel]: { [likely]: 'RED', [checked]: false, [days]: 6, [doing]: 'Order two weeks earlier' }, [hot]: { [likely]: 'AMBER' } };
  check('…the matrix too, cell by cell', !!(await until(async () => {
    const got = (await detail(S.omar, projectReport.id)).answers[matrixField.id];
    return got && [steel, hot].every((x) => matrixField.columns.every((c) => got[x]?.[c.id] === kept[x][c.id]));
  }, 10000)), JSON.stringify((await detail(S.omar, projectReport.id)).answers[matrixField.id]));
  const wrong = await api(S.omar, 'PUT', `/monthly-reports/${projectReport.id}/answers`, { answers: { [matrixField.id]: { [steel]: { [likely]: 'PINK' } } }, version: (await detail(S.omar, projectReport.id)).report.version });
  check('a colour that isn’t one is refused', wrong.status === 400 || wrong.status === 422, `${wrong.status} ${JSON.stringify(wrong.body)}`);
  await page.locator('[data-review-bar]').getByRole('button', { name: 'Submit' }).click();
  check('Submit says the reviewers were told', !!(await until(async () => (await page.getByText('Submitted. Its reviewers have been told.').count()) > 0)));
  check('the report is Submitted', (await detail(S.omar, projectReport.id)).report.status === 'SUBMITTED');
  check('Sara is told it waits for her', !!(await until(async () => (await notices(S.sara, 'MONTHLY_REPORT_SUBMITTED')).length === 1)));
  await shot(page, 'C2-submitted');
  await ctx.close();
});

await block('C. Approving before the 2nd of next month is refused', async () => {
  const r = await api(S.sara, 'POST', `/monthly-reports/${projectReport.id}/approve`, { version: (await detail(S.sara, projectReport.id)).report.version });
  check('409 with the opening date', r.status === 409 && /Approval opens on/.test(JSON.stringify(r.body)), JSON.stringify(r.body));
  const d = await detail(S.sara, projectReport.id);
  check('…and the page knows the date', d.can.approve === false && d.can.approvalOpensOn === `${M1}-02`, JSON.stringify(d.can));
});

await block('C. Sara starts the review, comments on a field and returns it', async () => {
  const { ctx, page } = await contextFor(S.sara);
  await page.goto(`${BASE}/monthly-reports/${projectReport.id}`);
  const bar = page.locator('[data-review-bar]');
  await bar.waitFor({ timeout: 20000 });
  check('Approve is shown, off, with the reason', (await bar.locator('[data-approve-reason]').count()) === 1);
  await bar.getByRole('button', { name: 'Start review' }).click();
  check('Review started', !!(await until(async () => (await detail(S.sara, projectReport.id)).report.status === 'UNDER_REVIEW')));
  await page.locator(`[data-report-field="${numberField.id}"]`).getByRole('button', { name: /^Comment on/ }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('Your comment').fill('Snag count looks low against the target: please check the Contoso list.');
  await dlg.getByRole('button', { name: 'Send comment' }).click();
  check('the field comment is kept', !!(await until(async () => (await detail(S.sara, projectReport.id)).comments.some((c) => c.fieldId === numberField.id && /Contoso list/.test(c.body ?? '')))));
  await shot(page, 'C3-field-comment');
  await dlg.getByRole('button', { name: 'Close' }).click();
  await bar.getByRole('button', { name: 'Return for changes' }).click();
  const ask = page.getByRole('dialog');
  await ask.getByLabel('Reason').fill('Please recount the closed snags.');
  await ask.getByRole('button', { name: 'Return', exact: true }).click();
  check('Returned to its writers', !!(await until(async () => (await detail(S.sara, projectReport.id)).report.status === 'RETURNED')));
  check('Omar is told, with the reason', !!(await until(async () => (await notices(S.omar, 'MONTHLY_REPORT_RETURNED')).some((x) => /recount/.test(`${x.title} ${x.body}`)))), JSON.stringify(await notices(S.omar, 'MONTHLY_REPORT_RETURNED')));
  await ctx.close();
});

await block('C. Omar changes it and submits again; the department report too', async () => {
  const { ctx, page } = await contextFor(S.omar);
  await page.goto(`${BASE}/monthly-reports/${projectReport.id}`);
  const input = page.locator(`[data-report-field="${numberField.id}"] input`).first();
  await input.waitFor({ timeout: 20000 });
  check('the returned report shows Sara’s field comment', (await page.locator(`[data-report-field="${numberField.id}"]`).getByRole('button', { name: /\(1 comment\)/ }).count()) === 1);
  await input.fill('14');
  check('saved', !!(await until(async () => (await detail(S.omar, projectReport.id)).answers[numberField.id] === 14, 15000)));
  await page.locator('[data-review-bar]').getByRole('button', { name: 'Submit' }).click();
  check('Submitted again', !!(await until(async () => (await detail(S.omar, projectReport.id)).report.status === 'SUBMITTED')));
  await ctx.close();
  // The department report through the API (the same rules).
  must(await api(S.omar, 'POST', `/monthly-reports/${deptReport.id}/lock`, {}), 'lock');
  const d = await detail(S.omar, deptReport.id);
  const longId = d.structure[0].fields.find((f) => f.type === 'LONG_TEXT').id;
  must(await api(S.omar, 'PUT', `/monthly-reports/${deptReport.id}/answers`, { answers: { [longId]: '<p>Northwind Logistics: deliveries on time.</p>', [numberField.id]: 21 }, version: d.report.version }), 'save');
  must(await api(S.omar, 'POST', `/monthly-reports/${deptReport.id}/submit`, { version: (await detail(S.omar, deptReport.id)).report.version }), 'submit dept');
  check('the department report is Submitted', (await detail(S.omar, deptReport.id)).report.status === 'SUBMITTED');
});

// ─────────────────────────────────────────── D. the 2nd of next month ───────────────────────────────────────────
startServer(offsetTo(nextY, nextM, 2), { keep: true });
await signInAll();
let mgmt = null;
await block('D. The 2nd of next month: Sara approves; Omar can’t approve his own', async () => {
  check('Omar (the writer) can’t approve', (await api(S.omar, 'POST', `/monthly-reports/${deptReport.id}/approve`, { version: (await detail(S.omar, deptReport.id)).report.version })).status === 403);
  const { ctx, page } = await contextFor(S.sara);
  await page.goto(`${BASE}/monthly-reports/${projectReport.id}`);
  const bar = page.locator('[data-review-bar]');
  await bar.waitFor({ timeout: 20000 });
  const approve = bar.getByRole('button', { name: 'Approve' });
  check('Approve is on now', await approve.isEnabled());
  await approve.click();
  check('Approved; the figures are final', !!(await until(async () => {
    const d = await detail(S.sara, projectReport.id);
    return d.report.status === 'APPROVED' && d.figuresNote?.kind !== 'running';
  })), JSON.stringify((await detail(S.sara, projectReport.id)).figuresNote));
  await shot(page, 'D1-approved');
  await ctx.close();
  const deptVersion = (await detail(S.sara, deptReport.id)).report.version;
  const stale = await api(S.sara, 'POST', `/monthly-reports/${deptReport.id}/approve`, { version: deptVersion - 1 });
  check('approving an older copy than the newest is refused (409 REPORT_VERSION)', stale.status === 409 && stale.body?.error?.code === 'REPORT_VERSION', JSON.stringify(stale.body));
  must(await api(S.sara, 'POST', `/monthly-reports/${deptReport.id}/approve`, { version: deptVersion }), 'approve dept');
  check('Omar is told it was approved', !!(await until(async () => (await notices(S.omar, 'MONTHLY_REPORT_APPROVED')).length === 2)));
});

await block('D. Every report approved: the automatic consolidated report (plain summary)', async () => {
  const scope = `company:${companyId}`;
  const found = await until(async () => must(await api(S.admin, 'GET', `/management-reports?month=${M}`), 'list').find((x) => x.scopeKey === scope), 30000);
  check('built by itself once both reports are approved', !!found && found.builtAuto === true, JSON.stringify(found));
  // The company's and All companies' are built in the same sweep, one after the other: wait for both.
  const all = (await until(async () => {
    const l = must(await api(S.admin, 'GET', `/management-reports?month=${M}`), 'list');
    return l.length >= 2 ? l : false;
  }, 15000)) || must(await api(S.admin, 'GET', `/management-reports?month=${M}`), 'list');
  check('…the company and All companies (one version each)', all.length === 2 && all.every((x) => x.version === 1), JSON.stringify(all.map((x) => [x.scopeKey, x.version])));
  const d = must(await api(S.admin, 'GET', `/management-reports/${found.id}`), 'auto');
  const st0 = must(await api(S.admin, 'GET', `/monthly-reports/settings/${scope}`), 'settings');
  check('the AI switch for automatic builds is off by default (nobody charged)', st0.autoAi === false && st0.aiBy === null, JSON.stringify({ autoAi: st0.autoAi, aiBy: st0.aiBy }));
  check('…so the automatic build has the plain summary (no AI)', d.summarySource === 'plain' && !d.aiMarked, d.summarySource);
  check('…2 of 2 reports approved, nothing missing', d.content.cover.reports === 2 && d.content.cover.approved === 2 && d.content.missing.length === 0, JSON.stringify(d.content.cover));
  check('no AI call for it', (await aiCalls()) === 0);
  mgmt = d;
});

let built = null;
await block('D. The administrator builds a new version: the AI’s wording, its slips replaced', async () => {
  const { ctx, page } = await contextFor(S.admin);
  await page.goto(`${BASE}/management-reports`);
  await page.locator(`[data-management-row="${mgmt.id}"]`).waitFor({ timeout: 20000 });
  await shot(page, 'D2-management-list');
  await page.goto(`${BASE}/management-reports/${mgmt.id}`);
  await page.locator('[data-management-report-page]').waitFor({ timeout: 20000 });
  check('a build is a draft: Approve is there, Send isn’t', (await page.locator('[data-cover]').getAttribute('data-state')) === 'DRAFT' && (await page.getByRole('button', { name: 'Approve', exact: true }).count()) === 1 && (await page.getByRole('button', { name: 'Send to management' }).count()) === 0);
  const heads = (await page.locator('main h2').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
  const want = ['1. Executive summary', '2. Company-wise performance', '3. Department achievements', '4. Project progress', '5. HR and manpower', '6. Finance', '7. Operations and activities', '8. HSE', '9. Challenges and risks', '10. Pending matters', '11. Management decisions required', '12. Plans and priorities for next month'];
  check('its 12 sections, numbered and in order', heads.filter((x) => want.includes(x)).join('|') === want.join('|'), heads.join('|'));
  const shown = page.locator('[data-report-section="challenges"] [data-matrix]').first();
  check('the matrix is in Challenges and risks, colours in words', /Steel deliveries[\s\S]*red[\s\S]*No[\s\S]*6[\s\S]*Order two weeks earlier[\s\S]*Hot weather[\s\S]*amber/i.test(await shown.innerText().catch(() => '')), await shown.innerText().catch(() => 'not there'));
  await shown.scrollIntoViewIfNeeded().catch(() => {});
  await shot(page, 'D2-matrix-in-report');
  check('the plain automatic version offers “Write AI summary”', !!(await until(async () => (await page.getByRole('button', { name: 'Write AI summary' }).count()) === 1, 15000)));
  await page.getByRole('button', { name: 'Build a new version' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Build', exact: true }).click();
  const v2 = await until(async () => must(await api(S.admin, 'GET', `/management-reports?month=${M}`), 'list').find((x) => x.scopeKey === mgmt.scopeKey && x.version === 2), 20000);
  check('version 2 is built', !!v2);
  built = await until(async () => {
    const d = must(await api(S.admin, 'GET', `/management-reports/${v2.id}`), 'v2');
    return d.summarySource === 'ai' ? d : false;
  }, 60000);
  check('the stand-in AI’s wording replaces the plain one (Prepared with AI)', !!built && built.aiMarked === true, JSON.stringify(built?.summary ?? null).slice(0, 300));
  const s = built?.summary ?? {};
  check('…its first highlight is the AI’s, from the Contoso project', /^Fake AI: the month went well/.test(s.highlights?.[0]?.text ?? '') && s.highlights[0].source.id === project.id, JSON.stringify(s.highlights));
  check('…the invented figure (“42%”) is replaced', !JSON.stringify(s).includes('42%'), JSON.stringify(s.highlights));
  check('…the item from an unknown source is replaced', !JSON.stringify(s).includes('does not exist'), JSON.stringify(s.challenges));
  check('one AI call', (await aiCalls()) === 1);
  await page.reload();
  check('the page says Prepared with AI', !!(await until(async () => (await page.locator('[data-summary]').getByText('Prepared with AI').count()) > 0, 15000)));
  await shot(page, 'D3-management-report-ai');
  await ctx.close();
});

let pdfEn = null;
await block('D. A rebuild with the same figures makes no AI call; the PDF in English and Arabic', async () => {
  const want = (built?.version ?? 1) + 1;
  must(await api(S.admin, 'POST', '/management-reports/build', { scopeKey: mgmt.scopeKey, month: M }), 'rebuild');
  const v3 = await until(async () => {
    const x = must(await api(S.admin, 'GET', `/management-reports?month=${M}`), 'list').find((r) => r.scopeKey === mgmt.scopeKey && r.version === want);
    return x && x.summarySource === 'ai' ? x : false;
  }, 30000);
  check('the next version has the AI wording from the cache', !!v3, JSON.stringify(v3));
  await sleep(3000);
  check('…and no new AI call', (await aiCalls()) === 1);
  built = must(await api(S.admin, 'GET', `/management-reports/${v3.id}`), 'v3');
  pdfEn = await api(S.admin, 'GET', `/management-reports/${built.id}/pdf`);
  check('the PDF downloads (English)', pdfEn.status === 200 && pdfEn.buf?.subarray(0, 4).toString() === '%PDF' && pdfEn.size > 3000 && /\.pdf/.test(pdfEn.disposition), `${pdfEn.status} ${pdfEn.size} ${pdfEn.disposition}`);
  fs.writeFileSync(path.join(OUT, 'management-report-en.pdf'), pdfEn.buf ?? Buffer.alloc(0));
  const en = pdfText(pdfEn.buf);
  check('…its text: the month, the project, the AI’s wording, no invented figure', /management report/.test(en) && en.includes('Contoso Tower') && /Fake AI: the month went well/.test(en) && !/42%/.test(en), en.slice(0, 400));
  check('…and the matrix, its colours in words', ['Risk matrix', 'Steel deliveries', 'Red', 'Amber', 'Order two weeks earlier'].every((x) => en.includes(x)));
  must(await api(S.admin, 'POST', `/management-reports/${built.id}/summary/regenerate`, { lang: 'ar' }), 'Arabic');
  const ar = await until(async () => {
    const d = must(await api(S.admin, 'GET', `/management-reports/${built.id}`), 'ar');
    return d.summaryLang === 'ar' && d.summarySource === 'ai' && /الذكاء التجريبي/.test(JSON.stringify(d.summary)) ? d : false;
  }, 60000);
  check('Write again in Arabic: the AI’s Arabic wording', !!ar);
  const pdfAr = await api(S.admin, 'GET', `/management-reports/${built.id}/pdf`);
  check('the PDF downloads (Arabic), a different file', pdfAr.status === 200 && pdfAr.buf?.subarray(0, 4).toString() === '%PDF' && !pdfAr.buf.equals(pdfEn.buf), `${pdfAr.status} ${pdfAr.size}`);
  fs.writeFileSync(path.join(OUT, 'management-report-ar.pdf'), pdfAr.buf ?? Buffer.alloc(0));
  const arText = pdfText(pdfAr.buf);
  check('…its text is Arabic, with the AI’s Arabic wording', /تقرير الإدارة/.test(arText) && /الذكاء التجريبي/.test(arText), arText.slice(0, 300));
  check('…the matrix’s colours in Arabic', arText.includes('أحمر') && arText.includes('كهرماني'));
  // Back to English for the rest.
  must(await api(S.admin, 'POST', `/management-reports/${built.id}/summary/regenerate`, { lang: 'en' }), 'English');
  await until(async () => must(await api(S.admin, 'GET', `/management-reports/${built.id}`), 'en').summaryLang === 'en', 30000);
});

// ─────────────────────────────────────────── E. distribution and sending ───────────────────────────────────────────
let planned = [];
await block('E. The distribution list (browser), the approval and Send to management', async () => {
  const before = mails().length;
  {
    const { ctx, page } = await contextFor(S.admin);
    await page.goto(`${BASE}/admin/monthly-reports?tab=settings`);
    await pickScope(page, `company:${companyId}`);
    const card = page.locator(`[data-settings-card="company:${companyId}"]`);
    await card.getByRole('button', { name: 'Save settings' }).waitFor({ timeout: 20000 });
    const admins = card.getByLabel('Every administrator');
    if (await admins.isChecked()) await admins.uncheck();
    const managers = card.getByLabel('The company’s Managers');
    if (await managers.isChecked()) await managers.uncheck();
    const named = fieldset(page, /^Named people/);
    await named.getByRole('checkbox', { name: /^Hana Ahmed/ }).check();
    await named.getByRole('checkbox', { name: /^Mariam Ahmed/ }).check();
    await card.getByRole('button', { name: 'Save settings' }).click();
    check('Saved.', !!(await until(async () => (await card.getByText('Saved.').count()) > 0)));
    const st = must(await api(S.admin, 'GET', `/monthly-reports/settings/company:${companyId}`), 'settings');
    // Copies: Sara (staff) and an outside address, which asks first.
    await fieldset(page, /^CC: staff/).getByRole('checkbox', { name: /^Sara Ahmed/ }).check();
    await card.getByLabel('Email address').fill('board@northwind.test');
    await card.getByLabel('Name (optional)').fill('Northwind Board');
    await card.getByRole('button', { name: 'Add address' }).click();
    const warn = page.getByRole('alertdialog');
    check('an outside address warns before it is added', /outside your organisation/.test(await warn.innerText()) && (await card.locator('[data-cc-email]').count()) === 0);
    await shot(page, 'E1-outside-warning');
    await warn.getByRole('button', { name: 'Add address' }).click();
    await card.getByRole('button', { name: 'Save settings' }).click();
    check('the CC list is saved', !!(await until(async () => {
      const c = must(await api(S.admin, 'GET', `/monthly-reports/settings/company:${companyId}`), 'settings').cc;
      return c.userIds.join() === ids.sara && c.emails[0]?.email === 'board@northwind.test';
    })));
    check('the list is Hana and Mariam only; automatic sending stays off', !st.distribution.admins && !st.distribution.managers && st.distribution.userIds.length === 2 && st.autoSend === false, JSON.stringify(st));
    await shot(page, 'E1-settings-saved');
    await page.goto(`${BASE}/management-reports/${built.id}`);
    const early = await api(S.admin, 'POST', `/management-reports/${built.id}/send`, {});
    check('a draft can’t be sent (409)', early.status === 409 && /approv/i.test(JSON.stringify(early.body)), JSON.stringify(early.body));
    check('…and nobody on the list sees it yet', (await api(S.hana, 'GET', `/management-reports/${built.id}`)).status === 404);
    await page.getByRole('button', { name: 'Add note and decisions' }).click();
    const notes = page.locator('[data-notes-dialog]');
    await notes.getByLabel('Management note').fill('Contoso Tower is on plan. Northwind Logistics delivered on time.');
    await notes.getByLabel('Decisions asked from management').fill('Approve the second hoist for Contoso Tower.');
    await notes.getByRole('button', { name: 'Save note' }).click();
    check('the note and the decisions show in their sections', !!(await until(async () => (await page.locator('[data-note]').getByText(/on plan/).count()) === 1 && (await page.locator('[data-report-section="decisions"]').getByText(/second hoist/).count()) === 1)));
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await shot(page, 'E2-approve-confirm');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Approve', exact: true }).click();
    check('Approve locks it: no Edit, no Write again, no Approve', !!(await until(async () => (await page.locator('[data-cover]').getAttribute('data-state')) === 'APPROVED')) && (await page.getByRole('button', { name: /^(Edit summary|Write again|Approve|Edit note)/ }).count()) === 0);
    built = must(await api(S.admin, 'GET', `/management-reports/${built.id}`), 'approved');
    const locked = [
      await api(S.admin, 'PUT', `/management-reports/${built.id}/notes`, { note: 'Changed', rev: built.rev }),
      await api(S.admin, 'PUT', `/management-reports/${built.id}/summary`, { summary: built.summary, rev: built.rev }),
      await api(S.admin, 'POST', `/management-reports/${built.id}/summary/regenerate`, { lang: 'ar' }),
      await api(S.admin, 'POST', `/management-reports/${built.id}/approve`, { rev: built.rev }),
    ];
    check('…on the server too (409 each), and its words are the ones approved', locked.every((x) => x.status === 409) && JSON.stringify(must(await api(S.admin, 'GET', `/management-reports/${built.id}`), 'after').summary) === JSON.stringify(built.summary), locked.map((x) => x.status).join());
    await page.getByRole('button', { name: 'Send to management' }).click();
    const dlg = page.locator('[data-plan-dialog]');
    await dlg.locator('[data-recipient]').first().waitFor({ timeout: 15000 });
    planned = await dlg.locator('[data-recipient]').evaluateAll((l) => l.map((x) => `${x.getAttribute('data-recipient')} ${x.innerText.replace(/\s+/g, ' ')}`));
    check('the preview names four: Hana and Mariam, Sara as a copy, the outside address with the PDF', planned.length === 4 && planned.filter((x) => /\bCC\b/.test(x)).length === 2 && planned.some((x) => /^board@northwind\.test .*PDF attached/.test(x)) && planned.filter((x) => /Sign-in link$/.test(x)).length === 3, planned.join(' | '));
    check('nothing has gone yet', mails().length === before);
    await shot(page, 'E2-send-preview');
    await dlg.getByRole('button', { name: 'Send', exact: true }).click();
    check('…sent', !!(await until(async () => (await page.locator('[data-sent]').count()) > 0)));
    await shot(page, 'E2-sent');
    await ctx.close();
  }
  const got = await until(async () => {
    const m = mails().slice(before).filter((x) => x.includes(`/management-reports/${built.id}`));
    return m.length >= 3 ? m : false;
  }, 30000);
  check('three staff emails, each with the sign-in link', !!got && got.length === 3 && got.some((m) => m.startsWith('To: sara@')) && got.some((m) => m.startsWith('To: hana@')) && got.some((m) => m.startsWith('To: mariam@')), (got || mails().slice(before)).map((m) => m.split('\n')[0]).join(', '));
  check('…and no attachment', !!got && got.every((m) => !/^Attachments:/m.test(m)));
  const board = mails().slice(before).filter((m) => m.startsWith('To: board@northwind.test'));
  check('the outside address: one email with the PDF, and no link into the site', board.length === 1 && /^Attachments:.*\.pdf/m.test(board[0]) && !board[0].includes('/management-reports/'), board[0]?.slice(0, 600));
  const staff = ['hana@', 'mariam@', 'sara@', 'board@'];
  check('nobody sees another person’s address', mails().slice(before).every((m) => staff.filter((a) => m.includes(a)).length === 1));
  const sentTo = mails().slice(before).map((m) => m.split('\n')[0].replace('To: ', '').trim()).sort().join();
  check('what was sent is what the preview showed, person by person', sentTo === planned.map((x) => x.split(' ')[0]).sort().join(), `${sentTo} / ${planned.join(' | ')}`);
  check('no email to anyone else', mails().slice(before).every((m) => /^To: (hana|mariam|sara|board)@/.test(m)), mails().slice(before).map((m) => m.split('\n')[0]).join(', '));
  check('Hana gets the bell notice', !!(await until(async () => (await notices(S.hana, 'MANAGEMENT_REPORT_READY')).some((x) => x.entityId === built.id))));
  check('Hana (on the list) reads it', (await api(S.hana, 'GET', `/management-reports/${built.id}`)).status === 200);
  check('…and its PDF', (await api(S.hana, 'GET', `/management-reports/${built.id}/pdf`)).status === 200);
  const sends = must(await api(S.admin, 'GET', `/management-reports/${built.id}`), 'sent').sends;
  check('the send is recorded: 4 people, each with how and what happened', sends.length === 1 && sends[0].recipients === 4 && sends[0].people.length === 4 && sends[0].people.every((p) => p.result === 'SENT') && sends[0].people.find((p) => p.email === 'board@northwind.test')?.via === 'PDF', JSON.stringify(sends));
  const forHana = must(await api(S.hana, 'GET', `/management-reports/${built.id}`), 'hana');
  check('Hana (no administrator) sees no names or addresses of who else got it', !JSON.stringify(forHana.sends ?? []).includes('@') && !(forHana.sends ?? []).some((s) => s.people), JSON.stringify(forHana.sends));
});

await block('E. The AI switch on: an automatic build asks the AI for the administrator who switched it on', async () => {
  const scope = `company:${companyId}`;
  {
    const { ctx, page } = await contextFor(S.admin);
    await page.goto(`${BASE}/admin/monthly-reports?tab=settings`);
    await pickScope(page, scope);
    const card = page.locator(`[data-settings-card="${scope}"]`);
    const sw = card.getByRole('switch', { name: 'Add the AI summary to automatic builds' });
    await sw.waitFor({ timeout: 20000 });
    check('the switch shows off', (await sw.getAttribute('aria-checked')) === 'false');
    await sw.click();
    check('…turned on, it says who will be charged', (await card.locator('[data-auto-ai]').innerText()).includes('count against your AI limits'));
    await card.getByRole('button', { name: 'Save settings' }).click();
    check('…and after saving it names the administrator', !!(await until(async () => /Switched on by .*count against their AI limits/.test(await card.locator('[data-auto-ai]').innerText()), 15000)));
    await shot(page, 'E3-ai-switch-on');
    await ctx.close();
  }
  const st = must(await api(S.admin, 'GET', `/monthly-reports/settings/${scope}`), 'settings');
  check('saved: autoAi on, charged to the administrator', st.autoAi === true && st.autoAiById === ids.admin && st.aiBy?.id === ids.admin && st.aiBy.active === true, JSON.stringify({ autoAi: st.autoAi, autoAiById: st.autoAiById, aiBy: st.aiBy }));
  const calls = await aiCalls();
  const heads = async () => must(await api(S.admin, 'GET', `/management-reports?month=${M}`), 'list');
  const before = Object.fromEntries((await heads()).map((x) => [x.scopeKey, x.version]));
  // The department report is reopened, changed (new figures, new facts) and approved again → the automatic build.
  must(await api(S.admin, 'POST', `/monthly-reports/${deptReport.id}/reopen`, { reason: 'Please correct the snag count.' }), 'reopen');
  must(await api(S.omar, 'POST', `/monthly-reports/${deptReport.id}/lock`, {}), 'lock');
  const d = await detail(S.omar, deptReport.id);
  must(await api(S.omar, 'PUT', `/monthly-reports/${deptReport.id}/answers`, { answers: { ...d.answers, [numberField.id]: 25 }, version: d.report.version }), 'save');
  must(await api(S.omar, 'POST', `/monthly-reports/${deptReport.id}/submit`, { version: (await detail(S.omar, deptReport.id)).report.version }), 'resubmit dept');
  must(await api(S.sara, 'POST', `/monthly-reports/${deptReport.id}/approve`, { version: (await detail(S.sara, deptReport.id)).report.version }), 'approve dept again');
  const next = await until(async () => {
    const l = await heads();
    const c = l.find((x) => x.scopeKey === scope);
    const a = l.find((x) => x.scopeKey === 'all');
    return c && a && c.version > before[scope] && a.version > before.all ? { c, a } : false;
  }, 30000);
  check('a new automatic version for the company and for All companies', !!next && next.c.builtAuto && next.a.builtAuto, JSON.stringify(next));
  check('…a draft: Hana goes on reading the approved version', next?.c.state === 'DRAFT' && (await api(S.hana, 'GET', `/management-reports/${next.c.id}`)).status === 404 && must(await api(S.hana, 'GET', `/management-reports?month=${M}`), 'hana list').some((x) => x.id === built.id));
  const ai = next && (await until(async () => {
    const x = must(await api(S.admin, 'GET', `/management-reports/${next.c.id}`), 'auto ai');
    return x.summarySource === 'ai' ? x : false;
  }, 60000));
  check('the company’s (switch on): the stand-in AI’s wording (Prepared with AI)', !!ai && ai.aiMarked === true, JSON.stringify(ai?.summarySource));
  check('…one AI call, for it alone', (await aiCalls()) === calls + 1, `${calls} -> ${await aiCalls()}`);
  await sleep(3000);
  const all = next && must(await api(S.admin, 'GET', `/management-reports/${next.a.id}`), 'all');
  check('All companies’ (switch off there): plain, no AI', !!all && all.summarySource === 'plain' && !all.aiMarked, all?.summarySource);
  check('…still one AI call in all', (await aiCalls()) === calls + 1);
});

// ─────────────────────────────────────────── F. history, trends, who sees what ───────────────────────────────────────────
await block('F. History and Trends', async () => {
  const h = must(await api(S.omar, 'GET', `/monthly-reports/${projectReport.id}/history`), 'history');
  const types = h.map((x) => x.type);
  check('the history: opened, submitted twice, review, comment, returned, approved', ['OPENED', 'REVIEW_STARTED', 'COMMENT', 'RETURNED', 'APPROVED'].every((x) => types.includes(x)) && types.filter((x) => x === 'SUBMITTED').length === 2, types.join(', '));
  check('…the opening is the system’s', h.find((x) => x.type === 'OPENED')?.system === true);
  const tr = must(await api(S.omar, 'GET', `/monthly-reports/trends?target=${encodeURIComponent(projectReport.targetKey)}&key=${encodeURIComponent(numberField.id)}`), 'trends');
  check('Trends: 12 months ending with this one at 14', tr.months.length === 12 && tr.months.at(-1) === M && tr.values.at(-1) === 14, JSON.stringify(tr));
  const { ctx, page } = await contextFor(S.omar);
  await page.goto(`${BASE}/monthly-reports/${projectReport.id}`);
  await page.getByRole('tab', { name: 'History' }).click();
  check('the History tab lists the events', !!(await until(async () => (await page.locator('#mrp-panel li').count()) >= 6)));
  await page.getByRole('tab', { name: 'Trends' }).click();
  await page.locator('[data-report-trends]').waitFor({ timeout: 15000 });
  await page.locator('[data-report-trends] select').selectOption(numberField.id);
  check('the Trends tab draws the chart', !!(await until(async () => (await page.locator('[data-report-trends] svg').count()) > 0)));
  await ctx.close();
});

await block('F. Anyone else: 404 everywhere', async () => {
  const id = projectReport.id;
  const target = encodeURIComponent(projectReport.targetKey);
  for (const [who, s] of [['Yusuf (a project member, not a writer)', S.yusuf], ['Hana (the company Manager, not a reviewer)', S.hana]]) {
    const codes = [
      (await api(s, 'GET', `/monthly-reports/${id}`)).status,
      (await api(s, 'GET', `/monthly-reports/${id}/history`)).status,
      (await api(s, 'GET', `/monthly-reports/trends?target=${target}&key=${numberField.id}`)).status,
      (await api(s, 'POST', `/monthly-reports/${id}/comments`, { body: 'hello' })).status,
    ];
    check(`${who}: the report, its history, trends and comments → 404`, codes.every((c) => c === 404), codes.join(','));
  }
  const y = [(await api(S.yusuf, 'GET', `/management-reports/${built.id}`)).status, (await api(S.yusuf, 'GET', `/management-reports/${built.id}/pdf`)).status];
  check('Yusuf: the consolidated report and its PDF → 404', y.every((c) => c === 404), y.join(','));
  check('Yusuf’s list of monthly reports is empty', must(await api(S.yusuf, 'GET', '/monthly-reports?scope=all'), 'list').length === 0);
  check('a company that isn’t his (x-company-id) → 403', (await api(S.yusuf, 'GET', '/management-reports', undefined, { 'x-company-id': 'cnotmine000000000000000000' })).status === 403);
  const { ctx, page } = await contextFor(S.yusuf);
  await page.goto(`${BASE}/monthly-reports/${id}`);
  check('the page says the report isn’t available', !!(await until(async () => (await page.getByText('This report isn’t available').count()) > 0, 15000)));
  await shot(page, 'F1-not-available');
  await ctx.close();
});

// ─────────────────────────────────────────── H. ready-made template to automatic sending (21 Dec 2026) ───────────────────────────────────────────
let rich = null;
let draftId = null;
/** A sensible answer to any kind of field. */
const answerTo = (f, i) => {
  switch (f.type) {
    case 'SHORT_TEXT':
      return 'Contoso, as planned';
    case 'LONG_TEXT':
      return `<p>${f.label}: done as planned with the Northwind team, and followed up every week.</p>`;
    case 'NUMBER':
      return 10 + (i % 7);
    case 'MONEY':
      return 12500 + i;
    case 'PERCENT':
      return 80 + (i % 9);
    case 'RATING':
      return 4;
    case 'DATE':
      return `${M}-15`;
    case 'YES_NO':
      return true;
    case 'CHOICE':
      return f.options[0];
    case 'MULTI_CHOICE':
      return f.options.slice(0, 2);
    case 'TABLE':
      return [3, 5].map((v) => Object.fromEntries(f.columns.map((c, k) => [c.id, /^(number|money|percent)$/i.test(c.type) ? v + k : `Contoso item ${v + k}`])));
    default:
      return undefined;
  }
};
await block('H. An imported HR template, assigned with no editing, is written, approved and fills its own sections', async () => {
  const hr = readyTemplates.find((x) => /^hr\b/.test(x.readyKey));
  await resume(later.hr);
  const rep = await until(async () => must(await api(S.omar, 'GET', '/monthly-reports?scope=mine'), 'mine').find((x) => x.name === HR_DEPT || x.targetName === HR_DEPT), 30000);
  check('its report opens at once, for this month', !!rep && rep.month === M, JSON.stringify(must(await api(S.omar, 'GET', '/monthly-reports?scope=mine'), 'mine')).slice(0, 400));
  {
    // The cards, against the reports themselves: two approved, one just opened.
    const { ctx, page } = await contextFor(S.admin);
    await page.goto(`${BASE}/management-reports`);
    const panel = page.locator('[data-build]');
    await panel.getByLabel('Company', { exact: true }).selectOption(`company:${companyId}`);
    await panel.getByLabel('Month', { exact: true }).fill(M);
    const card = async (k) => (await page.locator(`[data-card="${k}"] dd`).first().innerText({ timeout: 2000 })).trim();
    const cards = async () => (await Promise.all(['projects', 'departments', 'submitted', 'pending', 'overdue', 'approved', 'percent'].map(card))).join();
    check('the cards: 1 project, 2 departments, 2 submitted, 1 pending, 0 overdue, 2 approved, 67%', !!(await until(async () => (await cards()) === '1,2,2,1,0,2,67%', 15000)), await cards().catch(String));
    await shot(page, 'H1-cards');
    await ctx.close();
  }
  must(await api(S.omar, 'POST', `/monthly-reports/${rep.id}/lock`, {}), 'lock');
  const d = await detail(S.omar, rep.id);
  let i = 0;
  const answers = Object.fromEntries(d.structure.flatMap((s) => s.fields).map((f) => [f.id, answerTo(f, i++)]).filter(([, v]) => v !== undefined));
  must(await api(S.omar, 'PUT', `/monthly-reports/${rep.id}/answers`, { answers, version: d.report.version }), 'save HR');
  must(await api(S.omar, 'POST', `/monthly-reports/${rep.id}/submit`, { version: (await detail(S.omar, rep.id)).report.version }), 'submit HR');
  const now = await detail(S.sara, rep.id);
  const t0 = must(await api(S.admin, 'GET', `/monthly-reports/templates/${hr.id}`), 'hr template');
  must(await api(S.admin, 'POST', `/monthly-reports/templates/${hr.id}/publish`, { rev: t0.draftRev ?? t0.rev, name: t0.name, sections: t0.sections.slice(0, 1), applyToOpen: true }), 'publish a changed HR template');
  const after = await detail(S.sara, rep.id);
  check('a changed template leaves the handed-in report byte for byte as it was', JSON.stringify([after.structure, after.answers, after.report.version]) === JSON.stringify([now.structure, now.answers, now.report.version]));
  must(await api(S.sara, 'POST', `/monthly-reports/${rep.id}/approve`, { version: now.report.version }), 'approve HR');
  rich = await until(async () => {
    const x = must(await api(S.admin, 'GET', `/management-reports?month=${M}`), 'list').find((r) => r.scopeKey === `company:${companyId}` && r.state === 'DRAFT');
    const full = x && must(await api(S.admin, 'GET', `/management-reports/${x.id}`), 'rich');
    return full && full.content.cover.approved === 3 ? full : false;
  }, 40000);
  check('a new version is built with it, as a draft', !!rich && rich.state === 'DRAFT', JSON.stringify(rich?.content?.cover));
  const given = Object.entries(rich?.content.sections ?? {}).filter(([, l]) => Array.isArray(l) && l.some((e) => e.name === HR_DEPT)).map(([k]) => k);
  check('its answers stand under HR and manpower (and its other sections)', given.includes('hr') && given.length >= 2, given.join());
  check('no person’s name is pulled in', !JSON.stringify(rich.content).includes('Omar Ahmed'));
});

await block('H. Company-wise, and one company never sees another’s', async () => {
  await resume(later.fabrikam);
  await until(async () => JSON.stringify(must(await api(S.admin, 'GET', '/monthly-reports?scope=all'), 'all')).includes('Fabrikam Depot'), 30000);
  must(await api(S.admin, 'POST', '/management-reports/build', { scopeKey: 'all', month: M }), 'build all');
  const head = must(await api(S.admin, 'GET', `/management-reports?month=${M}`), 'list').find((x) => x.scopeKey === 'all');
  const all = must(await api(S.admin, 'GET', `/management-reports/${head.id}`), 'all');
  const mine = must(await api(S.admin, 'GET', `/management-reports/${rich.id}`), 'mine');
  const names = (all.content.companies ?? []).map((c) => c.name);
  check('All companies compares both; the company’s own report names only itself', names.some((x) => x?.startsWith('Fabrikam')) && names.length >= 2 && !JSON.stringify(mine).includes('Fabrikam'), JSON.stringify(names));
  draftId = all.id;
});

await block('H. The PDF in English and Arabic, with the 12 sections; Print gives the same file', async () => {
  must(await api(S.admin, 'PUT', `/management-reports/${rich.id}/notes`, { note: 'A steady month across Contoso and Northwind.', decisions: 'Approve two more hires for Northwind HR.', rev: must(await api(S.admin, 'GET', `/management-reports/${rich.id}`), 'rev').rev }), 'notes');
  const { ctx, page } = await contextFor(S.admin);
  await page.goto(`${BASE}/management-reports/${rich.id}`);
  const print = page.locator('[data-print-pdf]');
  await print.waitFor({ timeout: 20000 });
  const asked = page.waitForResponse((r) => /\/management-reports\/[^/]+\/pdf/.test(r.url()), { timeout: 20000 });
  await print.click();
  check('Print asks for the same PDF', (await asked).status() === 200);
  check('…and says nothing went wrong', (await page.getByRole('alert').count()) === 0);
  await ctx.close();
  const get = () => api(S.admin, 'GET', `/management-reports/${rich.id}`).then((r) => must(r, 'rich'));
  const en = await api(S.admin, 'GET', `/management-reports/${rich.id}/pdf`);
  fs.writeFileSync(path.join(OUT, 'management-report-12-en.pdf'), en.buf);
  const text = pdfText(en.buf);
  check('English PDF: draft, the sections, the note, HR’s answers', /Draft/.test(text) && ['Executive summary', 'HR and manpower', 'Management decisions required', 'Plans and priorities'].every((x) => text.includes(x)) && /steady month/.test(text) && text.includes('Northwind HR'), text.slice(0, 600));
  must(await api(S.admin, 'POST', `/management-reports/${rich.id}/summary/regenerate`, { lang: 'ar' }), 'Arabic');
  await until(async () => { const d = await get(); return d.summaryLang === 'ar' && d.summarySource === 'ai'; }, 60000);
  const ar = await api(S.admin, 'GET', `/management-reports/${rich.id}/pdf`);
  fs.writeFileSync(path.join(OUT, 'management-report-12-ar.pdf'), ar.buf);
  check('Arabic PDF: its own headings', ar.status === 200 && /الملخص|التنفيذي/.test(pdfText(ar.buf)), pdfText(ar.buf).slice(0, 400));
  must(await api(S.admin, 'POST', `/management-reports/${rich.id}/summary/regenerate`, { lang: 'en' }), 'English');
  const now = await until(async () => { const d = await get(); return d.summaryLang === 'en' && d.summarySource === 'ai' ? d : false; }, 60000);
  must(await api(S.admin, 'POST', `/management-reports/${rich.id}/approve`, { rev: now.rev }), 'approve');
  rich = await get();
  check('approved, with by whom and when', rich.state === 'APPROVED' && !!rich.approvedAt && !!rich.approvedBy, rich.state);
});

const OUTSIDE = 'partner@fabrikam.test';
await block('H. All companies: automatic sending is switched on only through its preview', async () => {
  const { ctx, page } = await contextFor(S.admin);
  await page.goto(`${BASE}/admin/monthly-reports?tab=settings`);
  await pickScope(page, 'all');
  const card = page.locator('[data-settings-card="all"]');
  await card.getByRole('button', { name: 'Save settings' }).waitFor({ timeout: 20000 });
  const auto = card.getByRole('switch', { name: 'Send automatically' });
  const admins = card.getByLabel('Every administrator');
  if (await admins.isChecked()) await admins.uncheck();
  await auto.click();
  const dlg = page.locator('[data-plan-dialog]');
  check('with nobody on the list it can’t be switched on', !!(await until(async () => (await dlg.getByText(/needs at least one person/).count()) > 0)) && (await dlg.getByRole('button', { name: 'Turn on and save' }).isDisabled()), await dlg.innerText().catch(String));
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  await fieldset(page, /^Named people/).getByRole('checkbox', { name: /^Hana Ahmed/ }).check();
  await card.getByLabel('Email address').fill(OUTSIDE);
  await card.getByRole('button', { name: 'Add address' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Add address' }).click();
  await card.getByRole('switch', { name: 'Attach PDF' }).click();
  await auto.click();
  const has = async (who, re) => re.test(await dlg.locator(`[data-recipient^="${who}"]`).innerText({ timeout: 2000 }));
  check('the preview: Hana with link and PDF, the outside copy with the PDF', !!(await until(async () => (await has('hana@', /Sign-in link \+ PDF/)) && (await has(OUTSIDE, /PDF attached/)))), await dlg.innerText().catch(String));
  await shot(page, 'H2-auto-send-preview');
  const settings = async (k) => must(await api(S.admin, 'GET', `/monthly-reports/settings/${k}`), k);
  check('off until it is confirmed', (await settings('all')).autoSend === false);
  await dlg.getByRole('button', { name: 'Turn on and save' }).click();
  check('on after the confirm', !!(await until(async () => (await settings('all')).autoSend === true)));
  await sleep(500);
  await shot(page, 'H2-auto-send-on');
  const other = await settings(`company:${companyId}`);
  check('the other report’s switches are untouched', other.autoSend === false && !other.attachPdf && other.autoAi === true);
  await ctx.close();
});

startServer(offsetTo(nextY, nextM, SEND_DAY), { keep: true });
await signInAll();
await block('H. The send day: unapproved, so administrators are told once and nothing goes; approved, it goes once by itself', async () => {
  const before = mails().length;
  const waiting = async () => (await notices(S.admin, 'MANAGEMENT_REPORT_APPROVAL')).length;
  const sent = () => mails().slice(before).filter((x) => /^To: (hana@|partner@)/.test(x) && /management report|Attachments:|\/management-reports\//i.test(x));
  const tos = () => mails().slice(before).map((m) => m.split('\n')[0]).join();
  check('an administrator is told it waits for approval', !!(await until(async () => (await waiting()) >= 1, 30000)));
  await sleep(9000);
  check('…once, however often the check runs; no email went', (await waiting()) === 1 && sent().length === 0, `${await waiting()} ${tos()}`);
  check('the Fabrikam report not handed in counts as overdue in the cards', must(await api(S.admin, 'GET', `/management-reports/overview?scopeKey=all&month=${M}`), 'cards').overdue === 1);
  const head = must(await api(S.admin, 'GET', `/management-reports?month=${M}`), 'list').find((x) => x.scopeKey === 'all');
  const { ctx, page } = await contextFor(S.admin);
  await page.goto(`${BASE}/management-reports/${head.id}`);
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Approve', exact: true }).click();
  await until(async () => sent().length >= 2, 30000);
  const got = sent();
  check('after the approval it goes by itself, with the PDF attached to both', got.length === 2 && got.every((m) => /^Attachments:.*\.pdf/m.test(m)), `${tos()} ${got.join('\n').slice(0, 400)}`);
  check('Hana also has the link; the outside address has none', !!got.find((m) => m.startsWith('To: hana@'))?.includes(`/management-reports/${head.id}`) && !got.find((m) => m.startsWith('To: partner@'))?.includes('/management-reports/'));
  await sleep(9000);
  check('it goes only once', sent().length === 2, tos());
  await page.reload();
  await page.locator('[data-send]').first().waitFor({ timeout: 20000 });
  await page.locator('[data-send-people] summary').first().click();
  const history = await page.locator('[data-sends]').innerText();
  check('the history: automatic, two people, link or PDF, Sent, and what “Sent” means', /Automatic/.test(history) && /2 people/.test(history) && /Sign-in link \+ PDF/.test(history) && history.includes(OUTSIDE) && /our email service accepted it/.test(history), history);
  await shot(page, 'H3-history');
  await ctx.close();
});

startServer(offsetTo(nextY, nextM, SEND_DAY + 1), { keep: true, more: ['MONTHLY_REPORTS_PDF_MAX_KB=1'] });
await signInAll();
await block('H. A PDF too large to attach: staff get the link, the outside copy gets nothing and is recorded', async () => {
  const before = mails().length;
  const plan = must(await api(S.admin, 'GET', `/management-reports/${rich.id}/distribution`), 'plan');
  const big = (p) => p.email === 'board@northwind.test' && p.reason === 'file_too_large';
  check('the preview says so before sending', plan.tooLarge === true && plan.skipped.some(big), JSON.stringify(plan));
  must(await api(S.admin, 'POST', `/management-reports/${rich.id}/send`, { previewKey: plan.key }), 'send');
  await until(async () => mails().length >= before + 3, 20000);
  const got = mails().slice(before);
  check('three staff emails with the link, none to the outside address', got.length === 3 && got.every((m) => m.includes(`/management-reports/${rich.id}`) && !/^Attachments:/m.test(m)), got.map((m) => m.split('\n')[0]).join());
  rich = must(await api(S.admin, 'GET', `/management-reports/${rich.id}`), 'rich');
  check('recorded “Not sent: file too large”', rich.sends[0].people.some((p) => big(p) && p.result === 'SKIPPED'), JSON.stringify(rich.sends[0]));
  must(await api(S.admin, 'POST', '/management-reports/build', { scopeKey: 'all', month: M }), 'a draft to look at');
  draftId = must(await api(S.admin, 'GET', `/management-reports?month=${M}`), 'list').find((x) => x.scopeKey === 'all').id;
});


await block('H. Sending again: the window says it already went, and to how many', async () => {
  const { ctx, page } = await contextFor(S.admin);
  await page.goto(`${BASE}/management-reports/${rich.id}`);
  await page.getByRole('button', { name: 'Send to management' }).click();
  const note = page.locator('[data-plan-note]');
  await note.waitFor({ timeout: 20000 });
  check('“Already sent on … to 3 people.”', /^Already sent on .+ to 3 people\.$/.test(await note.innerText()), await note.innerText());
  await shot(page, 'H4-already-sent');
  await ctx.close();
});

await block('H. Two administrators: words written on an old copy never replace a colleague’s', async () => {
  const get = async () => must(await api(S.admin, 'GET', `/management-reports/${draftId}`), 'draft');
  const elsewhere = async (note) => must(await api(S.admin, 'PUT', `/management-reports/${draftId}/notes`, { note, rev: (await get()).rev }), 'a colleague');
  await elsewhere('First words.');
  const { ctx, page } = await contextFor(S.admin);
  await page.goto(`${BASE}/management-reports/${draftId}`);
  await page.getByRole('button', { name: 'Edit note and decisions' }).click();
  const dlg = page.locator('[data-notes-dialog]');
  const box = dlg.getByLabel('Management note');
  await box.fill('First words, and mine.');
  await elsewhere('Words by a colleague.');
  await dlg.getByRole('button', { name: 'Save note' }).click();
  await dlg.locator('[data-changed-meanwhile]').waitFor({ timeout: 20000 });
  check('refused: the colleague’s words stay, mine are still there to copy', (await get()).note === 'Words by a colleague.' && (await box.inputValue()) === 'First words, and mine.' && (await dlg.getByRole('button', { name: 'Save note' }).count()) === 0);
  await shot(page, 'H5-changed-meanwhile');
  await axeCheck(page, 'changed-meanwhile', '[data-notes-dialog]');
  await dlg.getByRole('button', { name: 'Load the newest text' }).click();
  check('the newest text is loaded', !!(await until(async () => (await box.inputValue()) === 'Words by a colleague.')));
  await box.fill('Words by a colleague. And mine.');
  await dlg.getByRole('button', { name: 'Save note' }).click();
  check('…and saved on top of it', !!(await until(async () => (await get()).note === 'Words by a colleague. And mine.')));
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  const ask = page.getByRole('alertdialog');
  await ask.waitFor();
  await elsewhere('Changed after the question opened.');
  await ask.getByRole('button', { name: 'Approve', exact: true }).click();
  await page.locator('[data-approve-problem]').waitFor({ timeout: 20000 });
  check('Approve is refused too: the question closes, and the page shows the report as it is now', (await get()).state === 'DRAFT' && (await ask.count()) === 0 && !!(await until(async () => (await page.locator('[data-note]').innerText()).includes('Changed after the question opened.'))));
  await ctx.close();
});

let late;
await block('H. Fabrikam: automatic sending on, its report waits for approval', async () => {
  const scope = `company:${later.fabrikamCompany}`;
  const body = { consolidationDay: SEND_DAY, autoBuild: true, autoSend: true, attachPdf: false, distribution: { admins: true, managers: false, userIds: [] }, cc: { userIds: [], emails: [] } };
  const plan = must(await api(S.admin, 'POST', `/monthly-reports/settings/${scope}/preview`, body), 'preview');
  must(await api(S.admin, 'PUT', `/monthly-reports/settings/${scope}`, { ...body, previewKey: plan.key }), 'on');
  late = await until(async () => (must(await api(S.admin, 'GET', `/management-reports?month=${M}`), 'list').find((x) => x.scopeKey === scope)), 30000);
  check('administrators are told', !!(await until(async () => (await notices(S.admin, 'MANAGEMENT_REPORT_APPROVAL')).some((x) => x.entityId === late.id), 30000)));
});

// ─────────────────────────────────────────── G. the pages in two languages and three widths ───────────────────────────────────────────
await block('G. The pages in English and Arabic at 390, 768, 1440 and 1920 px', async () => {
  const pages = [
    { name: 'setup-templates', who: 'admin', url: '/admin/monthly-reports', ready: '[data-templates-list]' },
    { name: 'project-reports', who: 'admin', url: `/projects/${projectReport.targetKey.split(':')[1]}?tab=reports`, ready: '[data-project-reports]' },
    { name: 'setup-assignments', who: 'admin', url: '/admin/monthly-reports?tab=assignments', ready: '[data-assignments-list]' },
    { name: 'setup-settings', who: 'admin', url: '/admin/monthly-reports?tab=settings', ready: '[data-settings-card] input[type="number"]' },
    { name: 'template-builder', who: 'admin', url: `/admin/monthly-reports/templates/${template.id}`, ready: '[data-section-editor]' },
    { name: 'my-reports', who: 'omar', url: '/monthly-reports?tab=all', ready: '[data-reports-list]' },
    { name: 'report', who: 'omar', url: `/monthly-reports/${projectReport.id}`, ready: '[data-report-field]' },
    { name: 'report-history', who: 'omar', url: `/monthly-reports/${projectReport.id}`, tab: 'History', ready: '#mrp-panel li' },
    { name: 'report-trends', who: 'omar', url: `/monthly-reports/${projectReport.id}`, tab: 'Trends', ready: '[data-report-trends] svg' },
    { name: 'report-review', who: 'sara', url: `/monthly-reports/${deptReport.id}`, ready: '[data-report-field]' },
    { name: 'management-list', who: 'admin', url: '/management-reports', ready: '[data-management-list]' },
    { name: 'management-report', who: 'admin', url: `/management-reports/${rich.id}`, ready: '[data-report-section="hr"] [data-section-entry]' },
    { name: 'management-report-draft', who: 'admin', url: `/management-reports/${draftId}`, ready: '[data-summary-view]' },
    { name: 'management-report-reader', who: 'hana', url: `/management-reports/${rich.id}`, ready: '[data-summary-view]' },
  ];
  const AR_TAB = { History: 'السجل', Trends: 'الاتجاهات' };
  for (const lang of ['en', 'ar']) {
    for (const u of ['admin', 'omar', 'sara', 'hana']) await setLocale(S[u], lang);
    for (const width of [390, 768, 1440, 1920]) {
      for (const p of pages) {
        const tag = `${p.name}-${lang}-${width}`;
        const { ctx, page } = await contextFor(S[p.who], { width, lang, phone: width < 768 });
        await page.goto(`${BASE}${p.url}`);
        if (p.tab) {
          const tab = page.getByRole('tab').filter({ hasText: lang === 'ar' ? new RegExp(`${AR_TAB[p.tab]}|${p.tab}`) : p.tab });
          await tab.first().click({ timeout: 20000 }).catch(() => page.locator(`#mrp-tab-${p.tab.toLowerCase()}`).click({ timeout: 10000 }));
        }
        const ok = await page.locator(p.ready).first().waitFor({ timeout: 25000 }).then(() => true, () => false);
        check(`${tag}: loads`, ok);
        await sleep(400);
        if (lang === 'ar') check(`${tag}: right to left`, (await page.evaluate(() => document.documentElement.dir)) === 'rtl');
        check(`${tag}: no sideways scrolling`, await noSideways(page), await page.evaluate(() => `${document.documentElement.scrollWidth} > ${window.innerWidth}`));
        await shot(page, `${tag}-${SHOT_TAG}`);
        await axeCheck(page, tag);
        await ctx.close();
      }
    }
  }
  for (const u of ['admin', 'omar', 'sara', 'hana']) await setLocale(S[u], 'en');
});

// ─────────────────────────────────────────── I. approved a month late ───────────────────────────────────────────
const [lateY, lateM] = nextM === 12 ? [nextY + 1, 1] : [nextY, nextM + 1];
startServer(offsetTo(lateY, lateM, 3), { keep: true });
await signInAll();
await block('I. A report approved after the next month began still goes by itself, once', async () => {
  const before = mails().length;
  const sent = () => mails().slice(before).filter((x) => x.includes(`/management-reports/${late.id}`));
  await sleep(9000);
  check('not approved: nothing goes', sent().length === 0);
  const { ctx, page } = await contextFor(S.admin);
  await page.goto(`${BASE}/admin/monthly-reports?tab=settings`);
  await pickScope(page, late.scopeKey);
  const lines = page.locator(`[data-settings-card="${late.scopeKey}"] [data-next-sending]`);
  await lines.waitFor({ timeout: 20000 });
  check('the setup page shows the month that waits', /due, waiting for approval/.test(await lines.innerText()), await lines.innerText());
  await shot(page, 'I1-waiting-month');
  must(await api(S.admin, 'POST', `/management-reports/${late.id}/approve`, { rev: must(await api(S.admin, 'GET', `/management-reports/${late.id}`), 'late').rev }), 'approve');
  check('approved: it goes', !!(await until(async () => sent().length >= 1, 30000)));
  const n = sent().length;
  await sleep(9000);
  check('…once, to each administrator', sent().length === n && new Set(sent().map((m) => m.split('\n')[0])).size === n, sent().map((m) => m.split('\n')[0]).join());
  await page.reload();
  await pickScope(page, late.scopeKey);
  await lines.waitFor({ timeout: 20000 });
  check('and the setup page doesn’t show it any more', !/waiting for approval/.test(await lines.innerText()), await lines.innerText());
  await ctx.close();
});

check('no page errors in the browser', errors.length === 0, errors.join(' | '));
await browser.close();
try {
  execFileSync('bash', [KILL, String(PORT)], { stdio: 'ignore' });
} catch {
  /* stopped */
}
fakeAi.kill();
console.log(`\n${pass} passed, ${fail} failed (${n} checks). Screens: ${OUT}`);
process.exit(fail ? 1 : 0);
