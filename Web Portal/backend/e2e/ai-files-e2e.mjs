/* global process, console, fetch, setTimeout, Buffer */
// AI lane D (16 Dec 2026) end to end, against a local server and a FAKE AI service (this script runs it; no real AI
// provider is ever called): "Translate" for Arabic users only — a comment, a task description, a meeting note and the
// minutes (PDF tick), answered once and then from the cache; "Read this file" on an invoice PDF and a photo (OCR), the
// "Found in this file" panel, and filling the project's custom fields after a review step (audit line); permissions
// (someone who can't see the task gets 404, an English user gets no Translate); System Settings → AI switches off.
//
//   node "Web Portal/backend/e2e/ai-files-e2e.mjs" --base http://localhost:4898 [--fake-port 4899] [--headed]
//
// - The server serves the built website (WEB_ROOT) and the API on --base, on a database seeded with prisma/seed.ts,
//   started with ADMIN_TWO_STEP=off and AI_ALLOW_PRIVATE_HOSTS=true (the fake AI is on 127.0.0.1).
// - Playwright: PLAYWRIGHT_MODULE (default the audit tools' copy); Chrome: the installed one (channel 'chrome').
// - Screens: AI_FILES_E2E_OUT, default C:/mico-dev/tmp/ai-d. Exit code 0 = all passed.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '..', 'package.json'));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('base', 'http://localhost:4898').replace(/\/+$/, '');
const FAKE_PORT = Number(arg('fake-port', '4899'));
const OUT = path.resolve(process.env.AI_FILES_E2E_OUT || 'C:/mico-dev/tmp/ai-d');
fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) if (f.endsWith('.png') || f.endsWith('.pdf')) fs.rmSync(path.join(OUT, f));
const PW = process.env.PLAYWRIGHT_MODULE || 'D:/mico-release/audit-tools/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(PW).href);
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];

let pass = 0;
let fail = 0;
let n = 0;
const check = (name, ok, detail = '') => {
  n++;
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${n}. ${name}${detail && !ok ? ` — ${String(detail).slice(0, 300)}` : ''}`);
  return ok;
};
async function block(title, fn) {
  console.log(`\n── ${title}`);
  try {
    await fn();
  } catch (e) {
    fail++;
    console.log(`FAIL ${title}: ${e?.stack?.slice(0, 600) ?? e}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ─────────────────────────────────────────── the fake AI ───────────────────────────────────────────
const fake = { calls: [] };
function factsOf(text) {
  const amount = /Total\s+([\d,]+\.?\d*)\s+([A-Z]{3})/.exec(text);
  return {
    amount: amount ? Number(amount[1].replace(/,/g, '')) : null,
    currency: amount ? amount[2] : null,
    invoiceNumber: /\bINV-[\d-]+/.exec(text)?.[0] ?? null,
    poNumber: /\bPO-\d+/.exec(text)?.[0] ?? null,
    invoiceDate: /\b(2026-\d{2}-\d{2})\b/.exec(text)?.[1] ?? null,
    dueDate: null,
    supplier: /Contoso Trading|Fabrikam Supplies/.exec(text)?.[0] ?? null,
    customer: null,
    references: [],
    summary: /Fabrikam/.test(text) ? 'Receipt from Fabrikam Supplies' : 'Invoice from Contoso Trading',
  };
}
const fakeServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const send = (code, obj) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    if (req.method === 'GET' && req.url.endsWith('/models')) return send(200, { data: [{ id: 'fake-chat' }, { id: 'fake-ocr' }] });
    if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) return send(404, { error: { message: 'no' } });
    const j = JSON.parse(body || '{}');
    const msgs = j.messages ?? [];
    const system = msgs.find((m) => m.role === 'system')?.content ?? '';
    const user = msgs.filter((m) => m.role === 'user').map((m) => (typeof m.content === 'string' ? m.content : (m.content ?? []).map((p) => p.text ?? `[${p.type}]`).join(' '))).join('\n');
    let content;
    if (/image_url|\[image/.test(user) || (Array.isArray(msgs.at(-1)?.content) && msgs.at(-1).content.some((p) => p.type === 'image_url'))) {
      fake.calls.push('ocr');
      content = 'RECEIPT Fabrikam Supplies INV-3301 Total 88.250 OMR PO-9902 2026-12-10';
    } else if (/You translate/.test(system)) {
      fake.calls.push(/into Arabic/.test(system) ? 'translate-ar' : 'translate-en');
      const source = user.split('\n\n').slice(1).join('\n\n');
      content = JSON.stringify({ text: /into Arabic/.test(system) ? `ترجمة عربية: ${source}` : `English: ${source}` });
    } else if (/business documents/.test(system)) {
      fake.calls.push('facts');
      content = JSON.stringify(factsOf(user));
    } else {
      fake.calls.push('other');
      content = 'OK';
    }
    send(200, { id: 'x', object: 'chat.completion', model: j.model, choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
  });
});
await new Promise((r) => fakeServer.listen(FAKE_PORT, '127.0.0.1', r));
console.log(`fake AI on 127.0.0.1:${FAKE_PORT}`);

// ─────────────────────────────────────────── the API ───────────────────────────────────────────
async function login(identifier) {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: PASSWORD }) });
  if (!r.ok) throw new Error(`API sign-in as ${identifier} failed (${r.status})`);
  return (await r.json()).data;
}
const api = async (session, method, p, body, raw = false) => {
  const isForm = body instanceof FormData;
  const r = await fetch(`${BASE}/api/v1${p}`, {
    method,
    headers: { ...(session ? { authorization: `Bearer ${session.accessToken}` } : {}), ...(body && !isForm ? { 'content-type': 'application/json' } : {}) },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  if (raw) return { status: r.status, buf: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') };
  const text = await r.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: r.status, body: json };
};
const must = (r, what) => {
  if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body?.data;
};
/** Ask until the AI job is done (or a failure). */
async function untilDone(session, method, p, body, { tries = 40 } = {}) {
  let r = await api(session, method, p, body);
  for (let i = 0; i < tries && r.status < 300 && r.body?.data?.status === 'working'; i++) {
    await sleep(500);
    r = await api(session, method, p, method === 'POST' && p.endsWith('/read') ? {} : body);
  }
  return r;
}

const admin = await login('admin');
const omar = await login('omar'); // Arabic user, on MICO
const sara = await login('sara'); // English user, on MICO
const mariam = await login('mariam'); // not on MICO
const projects = must(await api(admin, 'GET', '/projects'), 'projects');
const MICO = projects.find((p) => p.code === 'MICO');
const stamp = Date.now().toString(36).slice(-4).toUpperCase();
const ids = {};

await block('Set-up: the fake AI as the chat and OCR model, people’s languages, fields, a task with a comment, files and a meeting', async () => {
  must(await api(admin, 'POST', '/ai/providers', { name: `Fake AI ${stamp}`, kind: 'openai', preset: 'custom', apiBaseUrl: `http://127.0.0.1:${FAKE_PORT}/v1`, apiKey: 'test-key-not-real' }), 'provider');
  const cfg = must(await api(admin, 'GET', '/ai/config'), 'config');
  const provider = cfg.providers.find((p) => p.name === `Fake AI ${stamp}`);
  const mine = (cfg.models ?? []).filter((m) => m.providerId === provider.id);
  const model = async (key, cap) => mine.find((m) => m.modelKey === key)?.id ?? must(await api(admin, 'POST', '/ai/models', { providerId: provider.id, modelKey: key, capabilities: [cap], enabled: true }), 'model').id;
  const chatId = await model('fake-chat', 'chat');
  const ocrId = await model('fake-ocr', 'ocr');
  for (const [id, caps] of [[chatId, ['chat']], [ocrId, ['ocr']]]) {
    await api(admin, 'PUT', `/ai/models/${id}`, { capabilities: caps, enabled: true });
    await api(admin, 'PATCH', `/ai/models/${id}/enabled`, { enabled: true });
  }
  must(await api(admin, 'PUT', '/ai/defaults/chat', { modelId: chatId }), 'chat default');
  must(await api(admin, 'PUT', '/ai/defaults/ocr', { modelId: ocrId }), 'ocr default');
  for (const key of ['aiFeature.translate', 'aiFeature.readFiles']) must(await api(admin, 'PUT', `/system-settings/${key}`, { value: true }), key);
  must(await api(omar, 'PUT', '/users/me/preferences', { locale: 'ar' }), 'omar Arabic');
  must(await api(mariam, 'PUT', '/users/me/preferences', { locale: 'ar' }), 'mariam Arabic');
  must(await api(sara, 'PUT', '/users/me/preferences', { locale: 'en' }), 'sara English');

  const fields = must(await api(admin, 'GET', `/projects/${MICO.id}/task-fields`), 'fields').fields;
  const field = async (name, type) => fields.find((f) => f.name === name && !f.archived)?.id ?? must(await api(admin, 'POST', `/projects/${MICO.id}/task-fields`, { name, type, ...(type === 'MONEY' ? { currency: 'OMR' } : {}) }), name).id;
  ids.cost = await field('Cost', 'MONEY');
  ids.po = await field('PO number', 'TEXT');
  ids.supplier = await field('Supplier', 'TEXT');

  const cols = must(await api(admin, 'GET', `/projects/${MICO.id}/columns`), 'columns');
  const task = must(await api(sara, 'POST', '/tasks', { projectId: MICO.id, columnId: cols[0].id, title: `Pay Contoso invoice ${stamp}`, description: 'Please check the invoice and pay it before the end of the month.' }), 'task');
  ids.task = task.id;
  ids.comment = must(await api(sara, 'POST', `/tasks/${task.id}/comments`, { body: `The supplier confirmed delivery for Sunday ${stamp}.` }), 'comment').id;

  // An invoice PDF with a text layer (pdfkit) and a photo (sharp) — demo names only.
  const PDFDocument = require('pdfkit');
  const pdf = await new Promise((resolve) => {
    const doc = new PDFDocument();
    const parts = [];
    doc.on('data', (c) => parts.push(c));
    doc.on('end', () => resolve(Buffer.concat(parts)));
    doc.fontSize(14).text('Contoso Trading LLC').text(`INVOICE INV-2026-0142`).text('Date 2026-12-01').text('Your order PO-7781').text('Total 1,250.500 OMR');
    doc.end();
  });
  const sharp = require('sharp');
  const png = await sharp({ create: { width: 320, height: 200, channels: 3, background: '#ffffff' } }).png().toBuffer();
  const upload = async (name, type, buf) => {
    const form = new FormData();
    form.append('file', new Blob([buf], { type }), name);
    const d = must(await api(sara, 'POST', `/tasks/${task.id}/attachments`, form), `upload ${name}`);
    return (Array.isArray(d) ? d[0] : d).id;
  };
  ids.pdf = await upload('invoice.pdf', 'application/pdf', pdf);
  ids.photo = await upload('receipt.png', 'image/png', png);

  const meeting = must(await api(omar, 'POST', '/meetings', { title: `Site progress ${stamp}`, projectId: MICO.id, startAt: new Date(Date.now() - 3600_000).toISOString(), endAt: new Date().toISOString() }), 'meeting');
  ids.meeting = meeting.id;
  ids.note = must(await api(omar, 'POST', `/meetings/${meeting.id}/notes`, { body: 'The crane arrives on Tuesday; Omar follows up with Contoso.', type: 'DISCUSSION' }), 'note').id;
  check('set-up done', !!(ids.task && ids.comment && ids.pdf && ids.photo && ids.note));
});

await block('Translate: Arabic users only, cached, permissions', async () => {
  const st = (s) => api(s, 'GET', '/ai/files/status').then((r) => r.body?.data);
  check('Omar (Arabic) has Translate and Read files', JSON.stringify(await st(omar)) === JSON.stringify({ translate: true, readFiles: true }));
  check('Sara (English) has Read files but no Translate', JSON.stringify(await st(sara)) === JSON.stringify({ translate: false, readFiles: true }));
  const first = await untilDone(omar, 'POST', '/ai/translate', { kind: 'comment', id: ids.comment });
  check('a comment is translated into Arabic', first.body?.data?.status === 'done' && first.body.data.target === 'ar' && first.body.data.text.startsWith('ترجمة عربية'), JSON.stringify(first.body));
  const before = fake.calls.filter((c) => c === 'translate-ar').length;
  const again = await api(omar, 'POST', '/ai/translate', { kind: 'comment', id: ids.comment });
  check('asking again is answered from the cache (no AI call)', again.body?.data?.status === 'done' && fake.calls.filter((c) => c === 'translate-ar').length === before);
  const desc = await untilDone(omar, 'POST', '/ai/translate', { kind: 'task', id: ids.task });
  check('a task description is translated', desc.body?.data?.status === 'done' && /end of the month/.test(desc.body.data.text));
  const note = await untilDone(omar, 'POST', '/ai/translate', { kind: 'note', id: ids.note });
  check('a meeting note is translated', note.body?.data?.status === 'done' && /crane/.test(note.body.data.text));
  check('an English user may not translate (403)', (await api(sara, 'POST', '/ai/translate', { kind: 'comment', id: ids.comment })).status === 403);
  check('someone who can’t see the task gets 404', (await api(mariam, 'POST', '/ai/translate', { kind: 'comment', id: ids.comment })).status === 404);
  check('someone who can’t see the meeting gets 404 for its note', (await api(mariam, 'POST', '/ai/translate', { kind: 'note', id: ids.note })).status === 404);
  check('chat messages can’t be translated (owner)', (await api(omar, 'POST', '/ai/translate', { kind: 'chat', id: 'x' })).status === 400);
});

await block('Minutes PDF with the translation', async () => {
  const notReady = await api(omar, 'GET', `/meetings/${ids.meeting}/minutes.pdf?translation=en`, undefined, true);
  check('a translation not asked for yet is not made inside the PDF (409)', notReady.status === 409);
  const t = await untilDone(omar, 'POST', `/meetings/${ids.meeting}/minutes/translate`, {});
  check('the minutes are translated', t.body?.data?.status === 'done' && t.body.data.target === 'ar', JSON.stringify(t.body));
  const pdf = await api(omar, 'GET', `/meetings/${ids.meeting}/minutes.pdf?translation=ar`, undefined, true);
  fs.writeFileSync(path.join(OUT, 'minutes-with-translation.pdf'), pdf.buf);
  const plain = await api(omar, 'GET', `/meetings/${ids.meeting}/minutes.pdf`, undefined, true);
  check('the PDF with the translation is a PDF and longer than without', pdf.status === 200 && pdf.buf.subarray(0, 5).toString() === '%PDF-' && pdf.buf.length > plain.buf.length);
  check('Sara (English) can’t ask for the minutes translation (403)', (await api(sara, 'POST', `/meetings/${ids.meeting}/minutes/translate`, {})).status === 403);
});

await block('Read files: facts, suggestions, fill after review, audit, permissions', async () => {
  check('someone who can’t see the task gets 404 for its file', (await api(mariam, 'POST', `/ai/files/${ids.pdf}/read`, {})).status === 404);
  const r = await untilDone(sara, 'POST', `/ai/files/${ids.pdf}/read`, {});
  const d = r.body?.data;
  check('the invoice PDF is read (its own text)', d?.status === 'done' && d.method === 'text' && d.facts.amount === 1250.5 && d.facts.invoiceNumber === 'INV-2026-0142' && d.facts.poNumber === 'PO-7781', JSON.stringify(r.body));
  check('fields matching by name and type are suggested, nothing filled yet', d?.suggestions?.map((s) => s.fieldName).sort().join(',') === 'Cost,PO number,Supplier' && (await api(sara, 'GET', `/tasks/${ids.task}`)).body?.data?.fields?.[ids.cost] === undefined, JSON.stringify(d?.suggestions));
  check('a field it doesn’t suggest can’t be filled', (await api(sara, 'POST', `/ai/files/${ids.pdf}/fill`, { fieldIds: ['not-a-field'] })).status === 400);
  const filled = await api(sara, 'POST', `/ai/files/${ids.pdf}/fill`, { fieldIds: [ids.cost, ids.po] });
  check('Fill sets the ticked fields', filled.status === 200 && filled.body.data.fields[ids.cost] === '1250.500' && filled.body.data.fields[ids.po] === 'PO-7781', JSON.stringify(filled.body));
  const audit = must(await api(admin, 'GET', '/audit-logs?module=ai'), 'audit');
  const rows = Array.isArray(audit) ? audit : (audit.items ?? audit.rows ?? []);
  check('the audit log says "Filled Cost, PO number from invoice.pdf with AI"', rows.some((a) => a.action === 'AI_FIELDS_FILLED' && JSON.stringify(a.newValue).includes('Filled Cost, PO number from invoice.pdf with AI')), JSON.stringify(rows).slice(0, 300));
  const photo = await untilDone(sara, 'POST', `/ai/files/${ids.photo}/read`, {});
  check('a photo is read by OCR', photo.body?.data?.status === 'done' && photo.body.data.method === 'ocr' && photo.body.data.facts.supplier === 'Fabrikam Supplies' && fake.calls.includes('ocr'), JSON.stringify(photo.body));
});

const browser = await chromium.launch({ channel: 'chrome', headless: !flag('headed') });
const shot = (pg, name) => pg.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: false }).catch(() => {});
async function signIn(ctx, who) {
  const pg = await ctx.newPage();
  await pg.goto(`${BASE}/login`);
  await pg.locator('#identifier').waitFor();
  await pg.fill('#identifier', who);
  await pg.fill('#password', PASSWORD);
  await pg.getByRole('button', { name: 'Sign in', exact: true }).click();
  await pg.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 });
  return pg;
}
const newCtx = async (opts = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', acceptDownloads: true, ...opts });
  await ctx.addInitScript((theme) => localStorage.setItem('mico360.theme', theme), opts.colorScheme === 'dark' ? 'dark' : 'light');
  return ctx;
};
const pageErrors = [];

await block('Website: Omar translates a comment and the description', async () => {
  const ctx = await newCtx();
  const pg = await signIn(ctx, 'omar');
  pg.on('pageerror', (e) => pageErrors.push(e.message));
  await pg.goto(`${BASE}/dashboard?task=${ids.task}`);
  const drawer = pg.getByRole('dialog').first();
  await drawer.getByText(`The supplier confirmed delivery for Sunday ${stamp}.`).waitFor({ timeout: 20000 });
  const comment = drawer.locator('[data-comment-body]').filter({ hasText: stamp }).locator('xpath=..');
  await comment.getByRole('button', { name: /Translate|ترجمة/ }).click();
  const tr = comment.locator('[data-translation]');
  await tr.waitFor({ timeout: 20000 });
  check('the translation shows under the comment, the original kept', (await tr.textContent()).startsWith('ترجمة عربية') && (await drawer.getByText(`The supplier confirmed delivery for Sunday ${stamp}.`).count()) >= 1);
  check('it reads right to left (dir=auto, lang=ar) and says "Translated by AI"', (await tr.getAttribute('dir')) === 'auto' && (await tr.getAttribute('lang')) === 'ar' && (await comment.getByText(/Translated by AI|مترجم بالذكاء الاصطناعي/).isVisible()));
  await shot(pg, '01-comment-translated');
  await comment.getByRole('button', { name: /Show original|إظهار الأصل/ }).click();
  check('"Show original" hides the translation', (await comment.locator('[data-translation]').count()) === 0);
  await drawer.locator('#task-desc-heading').locator('xpath=..').getByRole('button', { name: /Translate|ترجمة/ }).click();
  await drawer.locator('#task-desc-heading').locator('xpath=..').locator('[data-translation]').waitFor({ timeout: 20000 });
  check('the description is translated in place', true);
  await shot(pg, '02-description-translated');
  await ctx.close();
});

await block('Website: Sara (English) has no Translate; reads the invoice and fills a field after review', async () => {
  // Cost and PO number were filled above: clear them so the panel offers them again.
  must(await api(sara, 'PUT', `/tasks/${ids.task}/fields`, { values: { [ids.cost]: null, [ids.po]: null } }), 'clear');
  const ctx = await newCtx();
  const pg = await signIn(ctx, 'sara');
  pg.on('pageerror', (e) => pageErrors.push(e.message));
  await pg.goto(`${BASE}/dashboard?task=${ids.task}`);
  const drawer = pg.getByRole('dialog').first();
  await drawer.locator('[data-comment-body]').first().waitFor({ timeout: 20000 });
  await sleep(800);
  check('no Translate button for an English user', (await drawer.getByRole('button', { name: /Translate/ }).count()) === 0);
  check('no "Read this file" on… every PDF/photo has one', (await drawer.getByRole('button', { name: /^Read .* with AI$/ }).count()) === 2);
  await drawer.getByRole('button', { name: 'Read invoice.pdf with AI' }).click();
  const panel = drawer.getByRole('region', { name: 'Found in this file' });
  await panel.waitFor({ timeout: 20000 });
  check('"Found in this file" lists the facts', (await panel.getByText('INV-2026-0142').count()) > 0 && (await panel.getByText('1,250.5 OMR').count()) > 0);
  const boxes = panel.getByRole('checkbox');
  check('three fields are offered, empty ones ticked', (await boxes.count()) === 3);
  await panel.scrollIntoViewIfNeeded();
  await shot(pg, '03-found-in-this-file');
  await panel.getByRole('checkbox', { name: /Supplier/ }).uncheck();
  await panel.getByRole('button', { name: /Fill 2 fields/ }).click();
  await panel.getByText(/Filled Cost, PO number/).waitFor({ timeout: 15000 });
  const t = must(await api(sara, 'GET', `/tasks/${ids.task}`), 'task');
  const vals = t.fields ?? t.fieldValues ?? {};
  check('only the ticked fields were filled', JSON.stringify(vals).includes('1250.500') && !JSON.stringify(vals).includes('Contoso Trading'), JSON.stringify(vals));
  await panel.scrollIntoViewIfNeeded();
  await shot(pg, '04-filled');
  await ctx.close();
});

await block('Website: phone size and dark mode', async () => {
  const ctx = await newCtx({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', isMobile: true, hasTouch: true });
  const pg = await signIn(ctx, 'omar');
  await pg.goto(`${BASE}/dashboard?task=${ids.task}`);
  const drawer = pg.getByRole('dialog').first();
  const comment = drawer.locator('[data-comment-body]').filter({ hasText: stamp }).locator('xpath=..');
  await comment.waitFor({ timeout: 20000 });
  await comment.getByRole('button', { name: /Translate|ترجمة/ }).click();
  await comment.locator('[data-translation]').waitFor({ timeout: 20000 });
  await comment.scrollIntoViewIfNeeded();
  const box = await comment.locator('[data-translation]').boundingBox();
  check('on a phone the translation fits the screen', !!box && box.x >= 0 && box.x + box.width <= 390);
  // A phone keeps the drawn size and centres an invisible 44 × 44 px target on each button (index.css ::after).
  const target = await comment.getByRole('button', { name: /Show original|إظهار الأصل/ }).evaluate((el) => {
    const a = getComputedStyle(el, '::after');
    return Math.min(parseFloat(a.height) || el.getBoundingClientRect().height, parseFloat(a.width) || el.getBoundingClientRect().width);
  });
  check('its buttons have a finger-sized target (44 px)', target >= 43.9, String(target));
  await shot(pg, '05-phone-dark-translation');
  await drawer.getByRole('button', { name: /Read receipt.png with AI|قراءة receipt.png بالذكاء الاصطناعي/ }).scrollIntoViewIfNeeded();
  await drawer.getByRole('button', { name: /Read receipt.png with AI|قراءة receipt.png بالذكاء الاصطناعي/ }).click();
  await drawer.getByRole('region', { name: /Found in this file|وُجد في هذا الملف/ }).waitFor({ timeout: 20000 });
  await drawer.getByRole('region', { name: /Found in this file|وُجد في هذا الملف/ }).scrollIntoViewIfNeeded();
  await shot(pg, '06-phone-dark-photo-facts');
  check('the photo’s facts show on a phone', (await drawer.getByText('Fabrikam Supplies').count()) > 0);
  await ctx.close();
});

await block('Website: minutes export with the translation tick (Arabic user)', async () => {
  const ctx = await newCtx();
  const pg = await signIn(ctx, 'omar');
  await pg.goto(`${BASE}/meetings/${ids.meeting}`);
  await pg.getByRole('heading', { name: new RegExp(`Site progress ${stamp}`) }).first().waitFor({ timeout: 20000 });
  const exportBtn = pg.getByRole('button', { name: /Export minutes|تصدير المحضر/ });
  if (await exportBtn.count()) await exportBtn.first().click();
  else {
    await pg.getByRole('button', { name: /More|Actions|المزيد|الإجراءات|إجراءات أخرى/ }).first().click();
    await pg.getByRole('menuitem', { name: /Export minutes|تصدير المحضر/ }).click();
  }
  const dlg = pg.getByRole('dialog', { name: /^(Export minutes \(PDF\)|تصدير المحضر \(PDF\))$/ });
  await dlg.waitFor({ timeout: 10000 });
  check('the export window offers "Also include the translation", ticked', await dlg.getByRole('checkbox').isChecked());
  await shot(pg, '07-minutes-export');
  const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 60000 }), dlg.getByRole('button', { name: /^(Export PDF|تصدير PDF)$/ }).click()]);
  const file = path.join(OUT, 'minutes-download.pdf');
  await dl.saveAs(file);
  check('the PDF downloads', fs.readFileSync(file).subarray(0, 5).toString() === '%PDF-');
  await ctx.close();
});

await block('AI Management → AI features → Language & files: the switches, and AI off', async () => {
  const ctx = await newCtx();
  const pg = await signIn(ctx, 'admin');
  await pg.goto(`${BASE}/admin/ai#ai-features`);
  const card = pg.locator('[data-ai-feature-group="language-files"]');
  await card.waitFor({ timeout: 20000 });
  await card.scrollIntoViewIfNeeded();
  await shot(pg, '08-settings-ai-buttons');
  await card.getByRole('switch', { name: 'Read files with AI' }).click();
  await sleep(1000);
  check('turned off from the card', (await api(sara, 'GET', '/ai/files/status')).body?.data?.readFiles === false);
  const r = await api(sara, 'POST', `/ai/files/${ids.pdf}/read`, {});
  check('reading a file now says the feature is off (409)', r.status === 409 && r.body?.error?.code === 'AI_FEATURE_OFF');
  must(await api(admin, 'PUT', '/system-settings/aiFeature.translate', { value: false }), 'off');
  check('Translate off: Omar has no button and the API refuses', (await api(omar, 'GET', '/ai/files/status')).body?.data?.translate === false && (await api(omar, 'POST', '/ai/translate', { kind: 'comment', id: ids.comment })).status === 409);
  for (const key of ['aiFeature.translate', 'aiFeature.readFiles']) must(await api(admin, 'PUT', `/system-settings/${key}`, { value: true }), key);
  await ctx.close();
});

check('no errors in the pages', pageErrors.length === 0, pageErrors.join(' | '));
await browser.close();
fakeServer.close();
console.log(`\n${pass} passed, ${fail} failed (${n} checks). Screens: ${OUT}`);
process.exit(fail ? 1 : 0);
