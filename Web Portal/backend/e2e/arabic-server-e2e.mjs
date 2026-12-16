/**
 * Arabic version, stage E (Dec 2026) end to end: what the server sends a person is in THAT person's language.
 * Runs against a LIVE development server + database (seeded: admin@mico360.test and omar, password Password1!) whose
 * EMAIL_OUTBOX_DIR is a fake mailbox (no email service):
 *   E2E_BASE=http://localhost:4000/api/v1 EMAIL_OUTBOX_DIR=… node e2e/arabic-server-e2e.mjs
 * Steps: omar chooses Arabic → error answers (his language, the page's X-Lang, the browser's before sign-in; codes
 * unchanged) → a task assigned to him: his bell notice in Arabic, the administrator's English → a password-reset email
 * to him: Arabic, right to left; to the administrator: English → omar back to English (notices then English again).
 * Exit code 0 = all passed. It puts omar's language back to English at the end.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.E2E_BASE ?? 'http://localhost:4000/api/v1';
const OUTBOX = process.env.EMAIL_OUTBOX_DIR ?? '';
const ARABIC = /[؀-ۿ]/;
let pass = 0;
let fail = 0;
const ck = (name, cond, extra = '') => {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name} ${extra}`);
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, path, token, body, headers = {}) {
  const r = await fetch(`${BASE}${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: r.status, body: json };
}
const outboxFiles = (ext) => (OUTBOX ? readdirSync(OUTBOX).filter((n) => n.endsWith(ext)).map((n) => ({ n, t: statSync(join(OUTBOX, n)).mtimeMs })).sort((a, b) => a.t - b.t || a.n.localeCompare(b.n)).map((f) => f.n) : []);
async function login(identifier) {
  const r = await api('POST', '/auth/login', null, { identifier, password: 'Password1!', acceptChallenge: true });
  const ch = r.body?.data?.challenge;
  if (!ch) return r.body?.data?.accessToken;
  if (!OUTBOX) throw new Error("Set EMAIL_OUTBOX_DIR to the server's email outbox: the administrator signs in with a code.");
  await sleep(300);
  const file = outboxFiles('.txt').pop();
  const code = /\b(\d{6})\b/.exec(readFileSync(join(OUTBOX, file), 'utf8'))?.[1];
  const v = await api('POST', '/auth/challenge/verify', null, { challenge: ch.token, code });
  return v.body?.data?.accessToken;
}
/** The newest email to `to` that arrived after `since` (file names), waiting up to 5 s. */
async function newEmailTo(to, before) {
  for (let i = 0; i < 25; i++) {
    const fresh = outboxFiles('.html').filter((n) => !before.has(n));
    for (const n of fresh.reverse()) {
      const html = readFileSync(join(OUTBOX, n), 'utf8');
      if (html.split('\n')[0].toLowerCase().includes(to.toLowerCase())) return html;
    }
    await sleep(200);
  }
  return null;
}

async function main() {
  const admin = await login('admin@mico360.test');
  const omarTok = await login('omar');
  ck('signed in (administrator, omar)', !!admin && !!omarTok);
  const me = (await api('GET', '/users/me', omarTok)).body?.data;
  const omar = me?.user ?? me;
  const adminMe = (await api('GET', '/users/me', admin)).body?.data;
  const adminUser = adminMe?.user ?? adminMe;

  console.log('\nomar chooses Arabic');
  const set = await api('PUT', '/users/me/preferences', omarTok, { locale: 'ar' });
  ck('saved (User.locale = ar)', set.status === 200 && set.body?.data?.locale === 'ar', JSON.stringify(set.body).slice(0, 160));

  console.log('\nError answers');
  const gone = await api('GET', '/tasks/no-such-task-e2e', omarTok);
  ck('his language (no X-Lang, as the phone app): Arabic message, code unchanged', gone.status === 404 && ARABIC.test(gone.body?.error?.message ?? '') && gone.body?.error?.code === 'NOT_FOUND', JSON.stringify(gone.body));
  const goneEn = await api('GET', '/tasks/no-such-task-e2e', omarTok, undefined, { 'X-Lang': 'en' });
  ck('the page says English (X-Lang: en): English', goneEn.status === 404 && !ARABIC.test(goneEn.body?.error?.message ?? ''), JSON.stringify(goneEn.body));
  const adminGone = await api('GET', '/tasks/no-such-task-e2e', admin);
  ck('the administrator (English): English, as before', adminGone.status === 404 && !ARABIC.test(adminGone.body?.error?.message ?? ''), JSON.stringify(adminGone.body));
  const wrong = await api('POST', '/auth/login', null, { identifier: 'omar', password: 'wrong-password-e2e' }, { 'X-Lang': 'ar' });
  ck('sign-in page in Arabic: a wrong password is said in Arabic', wrong.status >= 400 && ARABIC.test(wrong.body?.error?.message ?? ''), JSON.stringify(wrong.body));
  const wrongBrowser = await api('POST', '/auth/login', null, { identifier: 'omar', password: 'wrong-password-e2e' }, { 'Accept-Language': 'ar-OM,ar;q=0.9' });
  ck('before sign-in, the browser’s Arabic (Accept-Language)', wrongBrowser.status >= 400 && ARABIC.test(wrongBrowser.body?.error?.message ?? ''), JSON.stringify(wrongBrowser.body));
  const invalid = await api('POST', '/tasks', omarTok, { title: '' });
  ck('a validation answer: Arabic message, details kept', invalid.status === 400 && ARABIC.test(invalid.body?.error?.message ?? '') && invalid.body?.error?.code === 'VALIDATION', JSON.stringify(invalid.body).slice(0, 200));

  console.log('\nBell notices');
  const projects = (await api('GET', '/projects', admin)).body.data;
  const project = projects[0];
  await api('POST', `/projects/${project.id}/members`, admin, { userIds: [omar.id] });
  const columns = (await api('GET', `/projects/${project.id}/columns`, admin)).body.data.sort((a, b) => a.position - b.position);
  const todo = columns.find((c) => c.category === 'TODO') ?? columns[0];
  const title = `Arabic e2e ${Date.now()}`;
  const made = await api('POST', '/tasks', admin, { title, projectId: project.id, columnId: todo.id, assigneeIds: [omar.id, adminUser.id] });
  ck('a task assigned to omar (and the administrator)', made.status === 201 || made.status === 200, JSON.stringify(made.body).slice(0, 200));
  await sleep(500);
  const omarList = (await api('GET', '/notifications', omarTok)).body?.data ?? [];
  const his = omarList.find((n) => n.entityId === made.body?.data?.id);
  ck('omar’s notice: Arabic title, the task’s own title as written', !!his && ARABIC.test(his.title) && (his.body ?? '').includes(title), JSON.stringify(his));
  ck('…the list carries no stored keys', his && !('textKeys' in his));
  const hisEnPage = ((await api('GET', '/notifications', omarTok, undefined, { 'X-Lang': 'en' })).body?.data ?? []).find((n) => n.entityId === made.body?.data?.id);
  ck('the same notice on a page shown in English: English', !!hisEnPage && !ARABIC.test(hisEnPage.title), JSON.stringify(hisEnPage));

  console.log('\nEmails');
  if (!OUTBOX) ck('EMAIL_OUTBOX_DIR set (fake mailbox)', false);
  else {
    let before = new Set(outboxFiles('.html'));
    await api('POST', '/auth/password/forgot', null, { identifier: omar.email });
    const html = await newEmailTo(omar.email, before);
    ck('omar’s password-reset email: Arabic, right to left', !!html && /<html lang="ar" dir="rtl"/.test(html) && ARABIC.test(html) && /text-align:right/.test(html), html ? html.slice(0, 120) : 'no email');
    before = new Set(outboxFiles('.html'));
    await api('POST', '/auth/password/forgot', null, { identifier: adminUser.email });
    const htmlEn = await newEmailTo(adminUser.email, before);
    ck('the administrator’s: English, left to right (as before)', !!htmlEn && /<html lang="en" dir="ltr"/.test(htmlEn) && !/<h1[^>]*>[^<]*[؀-ۿ]/.test(htmlEn), htmlEn ? htmlEn.slice(0, 120) : 'no email');
  }

  console.log('\nomar back to English');
  const back = await api('PUT', '/users/me/preferences', omarTok, { locale: 'en' });
  ck('saved (User.locale = en)', back.status === 200 && back.body?.data?.locale === 'en');
  const again = ((await api('GET', '/notifications', omarTok)).body?.data ?? []).find((n) => n.entityId === made.body?.data?.id);
  ck('the same stored notice now reads in English', !!again && again.title === hisEnPage?.title, JSON.stringify(again));
  const goneAgain = await api('GET', '/tasks/no-such-task-e2e', omarTok);
  ck('his error answers in English again', !ARABIC.test(goneAgain.body?.error?.message ?? ''));
  if (made.body?.data?.id) await api('DELETE', `/tasks/${made.body.data.id}`, admin);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => {
  console.error(err);
  process.exit(1);
});
