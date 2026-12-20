/* global process, console, fetch, setTimeout, document, window, localStorage, sessionStorage, PushManager, getComputedStyle */
// Notification clarity (owner requests 10–12, Dec 2026) end to end, in a real Chrome against a local server:
// Settings → Notifications for an employee who runs projects (omar) and an administrator —
//   (10) required rows say by whom, why and that only an administrator can change them (a link for administrators),
//        turned-off rows say who turned them off, rows following the company say "Company default — you can change it",
//        a changed row says "Your choice" and "Use company default" puts it back (the server forgets the choice);
//   (11) the rows sit under group headings and the column names stay in view while the list scrolls;
//   (12) the pause choices say when they end, the pause and quiet-hours boxes say what they affect and what still
//        arrives, and the Phone column shows this browser's notification permission (set through CDP): not asked yet,
//        blocked, allowed but not subscribed (with "Turn on for this device"), and on;
// in Arabic (right to left) and on a phone, light and dark, with an accessibility check (axe).
//
//   node "Web Portal/backend/e2e/notif-clarity-e2e.mjs" --base http://localhost:4510 [--headed]
//
// - The server: the built site and API on --base (a database seeded with prisma/seed.ts), started with ADMIN_TWO_STEP=off.
// - No real push service is called: this page's PushManager is a stand-in and the subscription save is answered here.
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one; axe-core from the audit tools.
// - Screens: NOTIF_E2E_OUT (default C:/mico-dev/tmp/notif-clarity/e2e). Exit code 0 = all passed. It puts back what it changed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const WEB = arg('base', 'http://localhost:4510').replace(/\/+$/, '');
const API = `${WEB}/api/v1`;
const OUT = path.resolve(process.env.NOTIF_E2E_OUT || 'C:/mico-dev/tmp/notif-clarity/e2e');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);
const AXE = fs.readFileSync(process.env.AXE_PATH || 'D:/mico-release/audit-tools/node_modules/axe-core/axe.min.js', 'utf8');
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];
const COMPANY = 'Contoso';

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

async function login(identifier) {
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: PASSWORD }) });
  if (!r.ok) throw new Error(`API sign-in as ${identifier} failed (${r.status}) — is the server at ${API} running with ADMIN_TWO_STEP=off?`);
  return (await r.json()).data;
}
const call = async (session, method, p, body) => {
  const r = await fetch(`${API}${p}`, { method, headers: { authorization: `Bearer ${session.accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: r.status, body: json };
};

const people = { omar: await login('omar'), admin: await login('admin') };
// What this run changes, to put back at the end.
const policyNow = (await call(people.omar, 'GET', '/notifications/policy')).body.data;
const companyId = policyNow.companyId;
const companyBefore = (await call(people.admin, 'GET', `/companies/${companyId}`)).body.data;
const settingsBefore = (await call(people.admin, 'GET', `/notification-settings/${companyId}`)).body.data.policy;
const prefsBefore = {};
const userPrefsBefore = {};
for (const [who, s] of Object.entries(people)) {
  prefsBefore[who] = (await call(s, 'GET', '/notifications/preferences')).body.data;
  userPrefsBefore[who] = (await call(s, 'GET', '/users/me/preferences')).body.data ?? {};
}

// A demo company; Overdue tasks required (besides the company's own), Tasks with no activity turned off.
await call(people.admin, 'PUT', `/companies/${companyId}`, { name: COMPANY });
await call(people.admin, 'PUT', `/notification-settings/${companyId}/policy`, {
  required: [...new Set([...settingsBefore.required, 'overdue'])],
  remindersOn: { ...settingsBefore.remindersOn, inactivity: false },
});
// omar starts from the company's defaults, with his own choice for Comments, no pause, the company's quiet hours.
await call(people.omar, 'PUT', '/notifications/preferences', { restoreChannels: { channels: { comments: { email: true } }, muted: [] }, pauseUntil: null, quietHours: null, breakThrough: null });

const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const errors = [];
/** A page signed in as `who`; this browser's notification permission set through CDP (`prompt` = not asked yet). */
async function open(who, { phone = false, scheme = 'light', lang = 'en', permission = 'prompt' } = {}) {
  const s = people[who];
  await call(s, 'PUT', '/users/me/preferences', { theme: scheme, locale: lang });
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, hasTouch: phone, isMobile: phone, colorScheme: scheme, reducedMotion: 'reduce' });
  await context.addInitScript(
    ({ s, scheme, lang }) => {
      // No real push service: subscribing makes a stand-in subscription in this page only.
      if (typeof PushManager !== 'undefined') {
        const fake = { endpoint: 'https://push.invalid/notif-clarity-e2e', options: { applicationServerKey: null }, toJSON: () => ({ endpoint: 'https://push.invalid/notif-clarity-e2e', keys: { p256dh: 'BKey', auth: 'Auth' } }), unsubscribe: async () => (sessionStorage.removeItem('e2e-sub'), true) };
        PushManager.prototype.getSubscription = async function () {
          return sessionStorage.getItem('e2e-sub') ? fake : null;
        };
        PushManager.prototype.subscribe = async function () {
          sessionStorage.setItem('e2e-sub', '1');
          return fake;
        };
      }
      if (sessionStorage.getItem('notif-e2e-init')) return;
      sessionStorage.setItem('notif-e2e-init', '1');
      localStorage.setItem('mico360.accessToken', s.accessToken);
      localStorage.setItem('mico360.refreshToken', s.refreshToken);
      localStorage.setItem('mico360.user', JSON.stringify(s.user));
      localStorage.setItem('mico360.theme', scheme);
      localStorage.setItem('mico360.lang', lang);
    },
    { s, scheme, lang },
  );
  // The subscription save and the server key: answered here, so nothing reaches a push service.
  await context.route('**/api/v1/web-push/key', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { publicKey: 'BPublicKey_-' } }) }));
  await context.route('**/api/v1/web-push/subscriptions', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { ok: true } }) }));
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
  const cdp = await context.newCDPSession(page);
  // This context's own permission (without its id CDP would set the default context's).
  const { targetInfo } = await cdp.send('Target.getTargetInfo');
  await cdp.send('Browser.setPermission', { origin: WEB, permission: { name: 'notifications' }, setting: permission, browserContextId: targetInfo.browserContextId });
  await page.goto(`${WEB}/settings#notifications`);
  await page.waitForSelector('main#main-content', { timeout: 60000 });
  await page.waitForSelector('[data-notice-matrix]', { timeout: 30000 });
  await page.waitForLoadState('networkidle').catch(() => {});
  return { page, context, cdp };
}
const shot = (page, name, fullPage = true) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage });
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const text = (loc) => loc.textContent().then((t) => (t ?? '').replace(/\s+/g, ' ').trim());
async function axe(page, label) {
  await page.evaluate(AXE);
  const v = await page.evaluate(async () => (await window.axe.run(document.querySelector('main#main-content'), { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'], rules: { region: { enabled: false } } })).violations.filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => `${x.id}: ${x.nodes[0]?.target}`));
  check(`${label} passes axe (serious/critical)`, v.length === 0, v.join(' | '));
}

// ═════════════════════ (10) required, turned off, company default, your choice ═════════════════════
await block('(10) Locked rows say why and who can change them; defaults say they can be changed', async () => {
  const { page, context } = await open('omar', { permission: 'granted' });
  const row = (key) => page.locator(`[data-notice-row="${key}"]`);
  await row('overdue').waitFor();
  const overdue = await text(row('overdue'));
  check('a required row: “Required by Contoso”', overdue.includes(`Required by ${COMPANY}`), overdue);
  check('…says why, and that only an administrator can change it', overdue.includes(`${COMPANY} makes sure everyone gets this in the app and on their phone. Only an administrator can change that; email stays your choice.`), overdue);
  check('…its bell and phone switches are locked, its email is not', (await page.getByRole('switch', { name: 'Overdue tasks: in the app' }).isDisabled()) && (await page.getByRole('switch', { name: 'Overdue tasks: phone push' }).isDisabled()) && !(await page.getByRole('switch', { name: 'Overdue tasks: email' }).isDisabled()));
  check('…no admin link for an employee', (await row('overdue').getByRole('link').count()) === 0);
  const off = await text(row('inactivity'));
  check('a row the company turned off: “Turned off by Contoso … Only an administrator can turn it back on.”', off.includes(`Turned off by ${COMPANY}`) && off.includes('Only an administrator can turn it back on.'), off);
  check('a row following the company: “Company default — you can change it”', (await row('assigned').locator('[data-standing="default"]').count()) === 1 && (await text(row('assigned'))).includes('Company default — you can change it'));
  const markers = await page.$$eval('[data-standing]', (els) => els.map((e) => [e.getAttribute('data-standing'), getComputedStyle(e.querySelector('span') ?? e).backgroundColor, getComputedStyle(e.querySelector('span') ?? e).borderStyle]));
  const req = markers.find((m) => m[0] === 'required');
  const def = markers.find((m) => m[0] === 'default');
  check('required and default markers look different', !!req && !!def && (req[1] !== def[1] || req[2] !== def[2]), JSON.stringify([req, def]));
  const comments = await text(row('comments'));
  check('his own choice: “Your choice” with the company default in words', comments.includes('Your choice') && comments.includes('Company default: in the app and phone push'), comments);
  await shot(page, 'desktop-light-markers', false);
  await row('comments').getByRole('button', { name: 'Use the company default for Comments' }).click();
  check('“Use company default” turns its email back off', await until(async () => (await page.getByRole('switch', { name: 'Comments: email' }).getAttribute('aria-checked')) === 'false'));
  check('…the row follows the company again', await until(async () => (await row('comments').locator('[data-standing="default"]').count()) === 1));
  check('…and the server forgot his own choice for it', await until(async () => !(await call(people.omar, 'GET', '/notifications/preferences')).body.data.channels?.comments));
  await context.close();

  const a = await open('admin', { permission: 'granted' });
  const link = a.page.locator('[data-notice-row="overdue"]').getByRole('link', { name: 'Change it in Notification & Scheduling' });
  await link.waitFor();
  const href = await link.getAttribute('href');
  check('an administrator gets a link to the company’s rules', href === `/admin/settings/notifications?tab=reminders&company=${encodeURIComponent(companyId)}`, href);
  await link.click();
  check('…which opens Notification & Scheduling on its Reminders tab', await until(async () => a.page.url().includes('/admin/settings/notifications') && (await a.page.getByRole('heading', { name: 'Reminders the company sends' }).count()) > 0));
  await a.page.goto(`${WEB}/admin/settings/notifications?tab=channels`);
  check('the Channels tab explains how people see defaults and required kinds', await until(async () => (await a.page.getByText('In their Settings people see these as “Company default — you can change it”.', { exact: false }).count()) > 0));
  await a.context.close();
});

// ═════════════════════ (11) groups and sticky column names ═════════════════════
await block('(11) Grouped rows; the column names stay in view while scrolling; 14px text', async () => {
  const { page, context } = await open('omar', { permission: 'granted' });
  const groups = await page.$$eval('[data-notice-group]', (els) => els.map((e) => [e.getAttribute('data-notice-group'), e.querySelector('h4')?.textContent?.trim()]));
  check('groups in order: Tasks, Comments & @mentions, Approvals & escalations, Meetings, Training, appreciation & birthdays', JSON.stringify(groups.map((g) => g[1]).slice(0, 5)) === JSON.stringify(['Tasks', 'Comments & @mentions', 'Approvals & escalations', 'Meetings', 'Training, appreciation & birthdays']), JSON.stringify(groups));
  const inGroup = async (group, key) => (await page.locator(`[data-notice-group="${group}"] [data-notice-row="${key}"]`).count()) === 1;
  check('rows sit in their groups (overdue → Tasks, mentions → Comments, approvals → Approvals, meetings → Meetings)', (await inGroup('tasks', 'overdue')) && (await inGroup('talk', 'mentions')) && (await inGroup('approvals', 'approvals')) && (await inGroup('meetings', 'meetings')) && (await inGroup('people', 'training')));
  const head = page.locator('[data-notice-columns]');
  const headText = await text(head);
  check('the column names: Notice, In the app, Phone, Email', headText.startsWith('Notice') && ['In the app', 'Phone', 'Email'].every((w) => headText.includes(w)), headText);
  check('…position: sticky', (await head.evaluate((e) => getComputedStyle(e).position)) === 'sticky');
  // Scroll so the middle of the list is on screen: the column names stay just under the top bar.
  await page.locator('[data-notice-row="approvals"]').evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await sleep(300);
  const pos = await head.evaluate((e) => {
    const r = e.getBoundingClientRect();
    const bar = document.querySelector('[data-app-header]')?.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), barBottom: Math.round(bar?.bottom ?? 0) };
  });
  check('…while the list scrolls they stay in view, just under the top bar', pos.top >= pos.barBottom - 1 && pos.top <= pos.barBottom + 2 && pos.bottom > pos.top, JSON.stringify(pos));
  const covered = await page.locator('[data-notice-row="approvals"]').evaluate((e, headBottom) => e.getBoundingClientRect().top >= headBottom - 1, pos.bottom);
  check('…and don’t cover the row in view', covered);
  await shot(page, 'desktop-light-sticky-header', false);
  const sizes = await page.$$eval('[data-notice-row] .text-ink-2, [data-notice-row] .font-medium', (els) => [...new Set(els.map((e) => parseFloat(getComputedStyle(e).fontSize)))]);
  check('row text is at least 14px', sizes.every((s) => s >= 14), JSON.stringify(sizes));
  const heights = await page.$$eval('[data-notice-row]', (els) => els.map((e) => e.getBoundingClientRect().height));
  check('rows are comfortably tall (≥ 56px)', heights.every((h) => h >= 56), JSON.stringify(heights.slice(0, 5)));
  await context.close();
});

// ═════════════════════ (12) pause and quiet hours ═════════════════════
await block('(12) Pause: when each choice ends, what it affects, what still arrives', async () => {
  const { page, context } = await open('omar', { permission: 'granted' });
  const box = page.locator('[data-pause-box]');
  const group = page.getByRole('group', { name: 'Pause notifications' });
  const labels = await group.getByRole('button').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label')));
  check('each pause choice says when it ends (“…, until Thu 17 Dec, 00:00”)', labels.length === 3 && labels.every((l) => /, until \w{3} \d{1,2} \w{3}, \d{2}:\d{2}$/.test(l)), JSON.stringify(labels));
  const t0 = await text(box);
  check('it says which channels a pause affects', t0.includes('Affects phone notices and emails. Every notice still lands in the app (the bell).'), t0);
  for (const s of ['Sign-in codes', 'MICO AI answers to your own questions', 'Meeting reminder emails your company sends', 'Your daily and weekly emails, at their usual time']) check(`still arrives: ${s}`, t0.includes(s));
  check('required notices: on the phone once the pause ends (names them)', /Required by Contoso \(.*Overdue tasks.*\): on your phone once the pause ends/.test(t0), t0);
  await shot(page, 'desktop-light-pause-choices', false);
  await group.getByRole('button', { name: /^Rest of today, until/ }).click();
  const status = page.locator('[data-pause-box] [role="status"]');
  check('paused: “Paused until … (Asia/Muscat).”', await until(async () => /^Paused until \w{3} \d{1,2} \w{3}, 00:00 \(Asia\/Muscat\)\.$/.test(await text(status))), await text(status).catch(() => ''));
  // The exact time comes with the saved pause (the policy is read again after the save): wait for it, as above.
  const held = /Required by Contoso \(.*\): on your phone (when the pause ends, at|at) \w{3} \d{1,2} \w{3}, \d{2}:\d{2}/;
  check('…and when the held required notices reach the phone (an exact time)', await until(async () => held.test(await text(box))), await text(box).catch(() => ''));
  check('the server has the same end', !!(await call(people.omar, 'GET', '/notifications/policy')).body.data.pause?.until);
  await page.locator('[data-pause-box]').evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await shot(page, 'desktop-light-paused', false);
  await page.getByRole('button', { name: 'Resume now' }).click();
  check('Resume now ends it', await until(async () => (await page.getByRole('group', { name: 'Pause notifications' }).count()) === 1));
  check('a pause over 14 days is refused in days', (await call(people.omar, 'PUT', '/notifications/preferences', { pauseUntil: new Date(Date.now() + 20 * 86_400_000).toISOString() })).body?.error?.message === 'Pause for up to 14 days.');
  await context.close();
});

await block('(12) Quiet hours: now or next, what waits, what comes through', async () => {
  const { page, context } = await open('omar', { permission: 'granted' });
  const box = page.locator('[data-quiet-box]');
  const t0 = await text(box);
  check('says “Quiet now — until …” or “Next quiet hours start …”, with the time zone', /(Quiet now — until|Next quiet hours start) \w{3} \d{1,2} \w{3}, \d{2}:\d{2} \(Asia\/Muscat\)\./.test(t0), t0);
  check('what waits: phone notices and emails; the bell still fills', t0.includes('Phone notices and emails wait until quiet hours end, then come together. Every notice still lands in the app (the bell).'));
  check('what comes through: meeting reminders, @mentions and direct messages, sign-in codes', ['Meeting reminders', '@mentions and direct messages', 'Sign-in codes'].every((w) => t0.includes(w)), t0);
  check('required notices wait too', t0.includes('Required notices wait too.'));
  await page.getByRole('switch', { name: 'Meeting reminders come through quiet hours' }).click();
  check('turning meeting reminders off takes them off the list', await until(async () => !(await text(page.getByRole('list', { name: 'Still comes through quiet hours' }))).includes('Meeting reminders')));
  await page.getByRole('switch', { name: 'Meeting reminders come through quiet hours' }).click();
  await page.getByRole('radio', { name: 'My own hours (in my time zone)' }).click();
  await until(async () => (await call(people.omar, 'GET', '/notifications/preferences')).body.data.quietHours?.mode === 'custom');
  check('own hours: the line follows them', await until(async () => /(Quiet now — until|Next quiet hours start) .*\(Asia\/Muscat\)\./.test(await text(box))));
  await page.getByRole('radio', { name: 'None — let everything through' }).click();
  check('none: “No quiet hours — phone notices and emails come straight away.”', await until(async () => (await text(box)).includes('No quiet hours — phone notices and emails come straight away.')));
  await page.getByRole('radio', { name: /My company’s/ }).click();
  await until(async () => !(await call(people.omar, 'GET', '/notifications/preferences')).body.data.quietHours);
  await page.locator('[data-quiet-box]').evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await shot(page, 'desktop-light-quiet-hours', false);
  await context.close();
});

await block('(12) This browser beside the Phone column: each permission state (set through CDP)', async () => {
  const states = [
    ['prompt', 'This browser: not asked yet.', true, 'Not asked here'],
    ['denied', 'This browser: blocked.', false, 'Blocked here'],
    ['granted', 'This browser: allowed, but not turned on for you here.', true, 'Off here'],
  ];
  for (const [permission, line, turnOn, short] of states) {
    const { page, context } = await open('omar', { permission });
    const panel = page.locator('[data-push-device]');
    check(`${permission}: “${line}”`, await until(async () => (await text(panel)).includes(line)), await text(panel));
    check(`${permission}: a warning that the Phone column is on but this browser won’t show those notices`, (await panel.locator('[data-push-warning]').count()) === 1 && (await text(panel.locator('[data-push-warning]'))).includes('Your Phone column is on, but this browser won’t show those notices.'));
    check(`${permission}: ${turnOn ? 'offers' : 'no'} “Turn on for this device”`, (await panel.getByRole('button', { name: 'Turn on for this device' }).count()) === (turnOn ? 1 : 0));
    check(`${permission}: the Phone column head says “${short}”`, (await text(page.locator('[data-notice-columns]'))).includes(short));
    if (permission === 'denied') check('blocked: says how to allow it', (await text(panel)).includes('Allow notifications for this site in the browser’s settings, then reload this page.'));
    await shot(page, `desktop-light-device-${permission}`, false);
    if (permission === 'granted') {
      await panel.getByRole('button', { name: 'Turn on for this device' }).click();
      check('“Turn on for this device” subscribes this browser: “allowed, and turned on for you”', await until(async () => (await text(panel)).includes('This browser: allowed, and turned on for you. Phone notices arrive here.')), await text(panel));
      check('…the warning goes and the column head says “On here”', (await panel.locator('[data-push-warning]').count()) === 0 && (await text(page.locator('[data-notice-columns]'))).includes('On here'));
      await shot(page, 'desktop-light-device-on', false);
    }
    await context.close();
  }
});

// ═════════════════════ Arabic, phone, dark, axe ═════════════════════
await block('Arabic (right to left): groups, markers, pause and quiet wording, device status', async () => {
  const { page, context } = await open('omar', { lang: 'ar', permission: 'denied' });
  check('the page is right to left', await until(async () => (await page.evaluate(() => document.documentElement.dir)) === 'rtl'));
  const groups = await page.$$eval('[data-notice-group] h4', (els) => els.map((e) => e.textContent.trim()));
  check('group headings in Arabic (المهام …)', groups[0] === 'المهام' && groups.includes('الموافقات والتصعيدات') && groups.includes('التعليقات والإشارات @'), JSON.stringify(groups));
  check('required marker in Arabic', (await text(page.locator('[data-notice-row="overdue"]'))).includes(`مطلوب من ${COMPANY}`));
  check('default marker in Arabic', (await text(page.locator('[data-notice-row="assigned"]'))).includes('الإعداد الافتراضي للشركة — يمكنك تغييره'));
  check('pause box in Arabic', (await text(page.locator('[data-pause-box]'))).includes('ما يصل رغم الإيقاف المؤقت'));
  check('quiet box in Arabic', (await text(page.locator('[data-quiet-box]'))).includes('ما يصل رغم ساعات الهدوء'));
  check('device status in Arabic', (await text(page.locator('[data-push-device]'))).includes('هذا المتصفح: محظور.'));
  const head = await page.locator('[data-notice-columns]').evaluate((e) => {
    const first = e.firstElementChild.getBoundingClientRect();
    const last = e.lastElementChild.getBoundingClientRect();
    return first.left > last.left;
  });
  check('the column names run right to left (Notice on the right)', head);
  check('no sideways scrolling', await noSideways(page));
  await shot(page, 'desktop-light-arabic');
  await context.close();
});

await block('Phone (390 px): stacked rows with each channel named, no sideways scrolling', async () => {
  for (const [lang, scheme] of [['en', 'light'], ['ar', 'dark']]) {
    const { page, context } = await open('omar', { phone: true, lang, scheme, permission: 'prompt' });
    // The phone opens Settings on its list: the deep link opens Notifications.
    await page.locator('[data-notice-row="overdue"]').waitFor();
    check(`${lang} ${scheme}: the column head row is hidden; each switch names its channel beside it`, !(await page.locator('[data-notice-columns]').isVisible()) && (await text(page.locator('[data-notice-row="assigned"]'))).includes(lang === 'en' ? 'Phone' : 'الهاتف'));
    check(`${lang} ${scheme}: groups still shown`, (await page.locator('[data-notice-group]').count()) >= 5);
    check(`${lang} ${scheme}: no sideways scrolling`, await noSideways(page));
    const tap = await page.$$eval('[data-pause-box] [role="group"] button', (bs) => bs.map((b) => b.getBoundingClientRect().height));
    check(`${lang} ${scheme}: pause choices are at least 44px tall`, tap.every((h) => h >= 44), JSON.stringify(tap));
    await shot(page, `phone-${scheme}-${lang}`);
    await context.close();
  }
});

await block('Dark mode, and axe on the computer (light and dark)', async () => {
  for (const scheme of ['light', 'dark']) {
    const { page, context } = await open('omar', { scheme, permission: 'granted' });
    await axe(page, `${scheme}: Settings → Notifications`);
    if (scheme === 'dark') await shot(page, 'desktop-dark');
    else await shot(page, 'desktop-light');
    await context.close();
  }
});

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

// Put back what this run changed.
await call(people.admin, 'PUT', `/notification-settings/${companyId}/policy`, { required: settingsBefore.required, remindersOn: settingsBefore.remindersOn });
await call(people.admin, 'PUT', `/companies/${companyId}`, { name: companyBefore.name });
for (const [who, s] of Object.entries(people)) {
  const p = prefsBefore[who];
  await call(s, 'PUT', '/notifications/preferences', { restoreChannels: { channels: p.channels ?? {}, muted: p.muted ?? [] }, pauseUntil: p.pauseUntil ?? null, quietHours: p.quietHours ?? null, breakThrough: p.breakThrough ?? null });
  await call(s, 'PUT', '/users/me/preferences', { theme: userPrefsBefore[who].theme ?? 'system', locale: userPrefsBefore[who].locale ?? 'en' });
}
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
