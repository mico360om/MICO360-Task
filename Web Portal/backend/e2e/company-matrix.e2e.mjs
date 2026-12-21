// The live company access matrix (MC1 Task 17): builds the two-company world on a running server
// (company-world.mjs) and walks the route-class table over HTTP and sockets. A FAIL is a leak (or a
// pick that widened); every check prints PASS — … or FAIL — …, and the script exits 1 on any FAIL.
//
//   E2E_BASE           http://localhost:4601/api/v1
//   E2E_BACKEND_DIST   …/Web Portal/backend/dist  (route-classes, pdf/xlsx readers, socket.io-client)
//   E2E_OUTBOX         the server's test mailbox (start.mjs: t1181/runs/<folder>/outbox)
//   E2E_WORLD          a world JSON printed by company-world.mjs (else a new world is made)
//
// (a) every `list` and `people` GET: no foreign marker for ana, ben, bob, cat (no pick, pick A, pick B), gus;
//     exports and PDFs read as text; routes with an :id are asked with the persona's own and foreign ids.
// (b) every `object` GET with a foreign id → 403/404 (400 is a refusal too: nothing is read).
// (c) a foreign pick on every `list` GET → 403 (never widened).
// (d) sockets: joins, live events, and a company removed while connected.
// (e) emails: cat's grouped morning email preview; the MA invitation's company name.
// (f) the meeting-invitation exception, over HTTP.
// (g) departments; (h) birthdays (told only within shared companies, the Birthdays page with a pick).
// (i) monthly reports: the admin makes a template and an assignment (Alpha project PA, ana submits); the cycle sweep opens the
//     month (a test server with MONTHLY_REPORTS_SWEEP_MS=1500 MONTHLY_REPORTS_SPREAD_MS=0); people not on the assignment
//     (ben, bob, cat, gus) get 403/404 on every report and management-report route, a foreign pick 403, and Beta sees no
//     Alpha marker in the lists, reports or PDFs. Since 21 Dec: drafts and restore, ready-made templates, the approval, note,
//     cards and distribution preview are asked too, and Beta's own report and cards hold nothing of Alpha.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { client, seedCompanyWorld } from './company-world.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.E2E_BASE ?? 'http://localhost:4601/api/v1';
const ORIGIN = new URL(BASE).origin;
const DIST = path.resolve(process.env.E2E_BACKEND_DIST ?? path.join(HERE, '..', 'dist'));
const OUTBOX = process.env.E2E_OUTBOX ?? null;
const require = createRequire(path.join(HERE, '..', 'package.json'));
const { ROUTE_CLASSES } = require(path.join(DIST, 'src', 'modules', 'companies', 'route-classes.js'));
const { inspectPdf } = require(path.join(DIST, 'src', 'lib', 'pdf-inspect.js'));
const { inspectXlsx } = require(path.join(DIST, 'src', 'lib', 'xlsx-inspect.js'));
const { io } = require('socket.io-client');

let failures = 0;
let passes = 0;
const ck = (name, ok, detail = '') => {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'} — ${name}${!ok && detail ? ` | ${String(detail).slice(0, 400)}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const c = client(BASE);
const world = process.env.E2E_WORLD ? JSON.parse(fs.readFileSync(process.env.E2E_WORLD, 'utf8')) : await seedCompanyWorld(BASE);
console.log(`world ${world.tag}: ${JSON.stringify({ companies: world.companies, projects: world.projects })}`);
const { companies: CO, people: PE, projects: PR, tasks: TK, meetings: MT, chats: CH } = world;
const tokens = { admin: await c.login(process.env.E2E_ADMIN ?? 'admin@mico360.test', world.password) };
for (const n of Object.keys(PE)) tokens[n] = await c.login(world.emails[n], world.password);

/** A response as text: JSON, CSV, an xlsx workbook's cells or a PDF's text. */
function textOf(r) {
  if (r.type.includes('pdf') || r.buf.subarray(0, 4).toString() === '%PDF') {
    try {
      return inspectPdf(r.buf).pages.flat().join('\n');
    } catch (err) {
      return `<<pdf unreadable: ${err.message}>>`;
    }
  }
  if (r.type.includes('spreadsheet') || r.buf.subarray(0, 2).toString() === 'PK') {
    try {
      return inspectXlsx(r.buf).text.flat().join('\n');
    } catch (err) {
      return `<<xlsx unreadable: ${err.message}>>`;
    }
  }
  return r.buf.toString('utf8');
}

const today = new Date().toISOString().slice(0, 10);
const shift = (d) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
const QUERY = {
  '/calendar': `?from=${shift(-30)}&to=${shift(30)}`,
  '/timeline': `?from=${shift(-30)}&to=${shift(60)}`,
  '/workload': `?week=${today}`,
  '/management/items': '?metric=late-tasks',
  '/search': '?q=ZZ',
  '/search/tasks': '?q=ZZ',
  // 1.23.6: a saved search's count (an id no one has: nothing to count, the pick still checked first).
  '/search/saved/counts': '?ids=x',
  '/chat/search': '?q=ZZ',
  '/activity/summary': `?from=${shift(-29)}&to=${today}`,
  '/activity/tasks': `?from=${shift(-29)}&to=${today}`,
  '/reports/timeseries': `?from=${shift(-60)}&to=${today}`,
  // Final test (19 Dec 2026): lists that need their dates — without them the request was refused as invalid (400)
  // before the picked company was looked at, so (a) read nothing and (c) never reached the company check.
  '/calendar/layers': `?from=${shift(-30)}&to=${shift(30)}`,
  '/workload.pdf': `?week=${today}`,
  '/timeline.pdf': `?from=${shift(-30)}&to=${shift(60)}`,
  '/rooms/availability': `?startAt=${shift(1)}T06:00:00Z&endAt=${shift(1)}T07:00:00Z`,
  '/rooms/day': `?date=${shift(1)}`,
  '/rooms/right-size': `?roomId=x&startAt=${shift(1)}T06:00:00Z&endAt=${shift(1)}T07:00:00Z&people=4`,
};
const REPORT_KEYS = ['status', 'projects', 'workload'];
/** Concrete URLs for one route path (template paths expanded, params from the ids given). */
function urlsOf(p, ids) {
  let paths = [p];
  if (p.includes('${def.key}')) paths = REPORT_KEYS.map((k) => p.replace('${def.key}', k));
  if (p.includes('${format}')) paths = paths.flatMap((x) => ['xlsx', 'pdf'].map((f) => x.replace('${format}', f)));
  const out = [];
  for (const x of paths) {
    let ok = true;
    const filled = x.replace(/:([A-Za-z]+)/g, (_m, name) => {
      const v = ids(x, name);
      if (!v) ok = false;
      return v ?? '';
    });
    if (ok) out.push(filled);
  }
  return out.map((u) => (u.startsWith('/api/v1') ? u.slice('/api/v1'.length) : u) + (QUERY[u] ?? (u.startsWith('/timeline/projects/') ? QUERY['/timeline'] : '')));
}
const kindOf = (p) => (p.startsWith('/projects/') || p.startsWith('/timeline/projects/') || p.includes('/from-project/') ? 'project' : p.startsWith('/tasks/') ? 'task' : p.startsWith('/meetings/') ? 'meeting' : p.startsWith('/conversations/') ? 'chat' : p.startsWith('/attachments/') ? 'attachment' : null);
const routes = Object.entries(ROUTE_CLASSES).map(([k, cls]) => ({ method: k.split(' ')[0], path: k.slice(k.indexOf(' ') + 1), cls }));
const gets = (cls) => routes.filter((r) => r.method === 'GET' && cls.includes(r.cls));

// ── personas: what is theirs, what is foreign, which markers they must never see ──
const ALL = ['ZZALPHA', 'ZZBETA', 'ZZGAMMA', 'ZZSHARED', 'ZZMEETA', 'ZZDIRECT', 'ZZCATANA', 'Alphaonly', 'Betaonly'];
const PERSONAS = [
  { name: 'ana', own: { project: PR.PA, task: TK.TA1, meeting: MT.MA, chat: CH.PA }, foreign: { project: PR.PB, task: TK.TB1, meeting: MT.MB, chat: CH.PB }, markers: ['ZZBETA', 'ZZGAMMA', 'Gammaonly'], picks: [null], foreignPick: CO.B },
  { name: 'ben', own: { project: PR.PB, task: TK.TB1, meeting: MT.MB, chat: CH.PB }, foreign: { project: PR.PA, task: TK.TA1, meeting: MT.MA, chat: CH.PA, attachment: world.attachments.TA1 }, markers: ['ZZALPHA', 'ZZGAMMA', 'ZZMEETA', 'ZZCATANA', 'Alphaonly', 'Gammaonly'], picks: [null], foreignPick: CO.A },
  { name: 'bob', own: { meeting: MT.MA }, foreign: { project: PR.PA, task: TK.TA1, meeting: MT.MB, chat: CH.PA, attachment: world.attachments.TA1 }, markers: ['ZZALPHA', 'ZZSHARED', 'ZZGAMMA', 'ZZDIRECT', 'ZZCATANA', 'Alphaonly', 'Gammaonly'], picks: [null], foreignPick: CO.A },
  { name: 'cat', own: { project: PR.PA, task: TK.TA2, meeting: MT.MA, chat: CH.PA }, foreign: { project: PR.PAB, task: TK.TAB1, meeting: MT.MN_A, chat: CH.PAB }, markers: ['ZZGAMMA', 'ZZSHARED', 'ZZDIRECT', 'Gammaonly'], picks: [null, CO.A, CO.B], pickMarkers: { [CO.A]: ['ZZBETA'], [CO.B]: ['ZZALPHA', 'ZZMEETA'] }, foreignPick: CO.C },
  { name: 'gus', own: {}, foreign: { project: PR.PC, task: TK.TC1, meeting: MT.MA, chat: CH.PC, attachment: world.attachments.TA1 }, markers: ALL, picks: [null], foreignPick: CO.C },
  // An administrator sees everything; with a pick, every list (reports and exports included) holds only
  // that company's projects: with Alpha picked nothing of Beta's or Gamma's. (Only (a) runs for them.)
  { name: 'admin', own: { project: PR.PA, task: TK.TA1, meeting: MT.MA, chat: CH.PA }, foreign: {}, markers: [], picks: [CO.A], pickMarkers: { [CO.A]: ['ZZBETA', 'ZZGAMMA'] }, onlyLists: true },
];

// ── (e) emails first (before (d) changes cat's companies) ──
{
  const r = await c.call(tokens.admin, 'GET', `/admin/daily-emails/preview?userId=${PE.cat}&kind=PENDING`);
  const text = textOf(r);
  const a = text.indexOf(`Alpha ${world.tag}`);
  const b = text.indexOf(`Beta ${world.tag}`);
  ck('(e) cat’s morning email preview: Alpha’s heading, then Beta’s', r.status === 200 && a >= 0 && b > a, `status ${r.status}; alpha@${a} beta@${b}; ${text.slice(0, 300)}`);
  ck('(e) cat’s morning email: nothing of PAB or Gamma', !/ZZSHARED|ZZGAMMA/.test(text), text.match(/ZZSHARED|ZZGAMMA/)?.[0]);
  if (OUTBOX) {
    const before = new Set(fs.existsSync(OUTBOX) ? fs.readdirSync(OUTBOX) : []);
    const sent = await c.call(tokens.ana, 'POST', `/meetings/${MT.MA}/invites`, {});
    await sleep(1500);
    const fresh = (fs.existsSync(OUTBOX) ? fs.readdirSync(OUTBOX) : []).filter((f) => !before.has(f)).map((f) => fs.readFileSync(path.join(OUTBOX, f), 'utf8'));
    const toBob = fresh.find((m) => m.includes(world.emails.bob)) ?? '';
    ck('(e) the MA invitation is sent, and names Alpha (2+ companies)', sent.status === 200 && toBob.includes(`Alpha ${world.tag}`), `status ${sent.status}; ${fresh.length} new emails; bob's: ${toBob.slice(0, 200)}`);
  } else console.log('NOTE — (e) the invitation email check needs E2E_OUTBOX');
}

// ── (a) list and people GETs: no foreign marker ──
for (const p of PERSONAS) {
  const idsFor = (which) => (route, name) => {
    const k = kindOf(route);
    if (name === 'userId') return null;
    return k ? p[which][k] ?? null : null;
  };
  for (const pick of p.picks) {
    const markers = [...p.markers, ...(pick ? p.pickMarkers?.[pick] ?? [] : [])];
    const re = new RegExp(markers.join('|'));
    const headers = pick ? { 'x-company-id': pick } : {};
    for (const r of gets(p.onlyLists ? ['list'] : ['list', 'people'])) {
      for (const which of ['own', 'foreign']) {
        if (which === 'foreign' && !/:[A-Za-z]+/.test(r.path)) continue;
        for (const url of urlsOf(r.path, idsFor(which))) {
          const res = await c.call(tokens[p.name], 'GET', url, undefined, headers);
          const text = textOf(res);
          const hit = text.match(re)?.[0];
          const label = `(a) ${p.name}${pick ? ` pick ${pick === CO.A ? 'A' : pick === CO.B ? 'B' : 'C'}` : ''} ${r.cls} GET ${url} [${which}] ${res.status}`;
          ck(label, !hit && res.status < 500, hit ? `shows ${hit}: …${text.slice(Math.max(0, text.indexOf(hit) - 120), text.indexOf(hit) + 80)}…` : `status ${res.status}`);
        }
      }
    }
  }
}

// ── (b) object GETs with a foreign id ──
for (const p of PERSONAS.filter((x) => !x.onlyLists)) {
  for (const r of gets(['object', 'list', 'people'])) {
    if (!/:[A-Za-z]+/.test(r.path) || r.path.startsWith('/client/')) continue;
    const k = kindOf(r.path);
    if (!k || !p.foreign[k]) continue;
    for (const url of urlsOf(r.path, (_route, name) => (name === 'userId' ? null : p.foreign[k]))) {
      const res = await c.call(tokens[p.name], 'GET', url);
      ck(`(b) ${p.name} GET ${url} (foreign ${k}) → ${res.status}`, [400, 403, 404].includes(res.status), textOf(res).slice(0, 200));
    }
  }
}

// ── (c) a foreign pick on every list GET ──
for (const p of PERSONAS.filter((x) => x.foreignPick)) {
  for (const r of gets(['list'])) {
    for (const url of urlsOf(r.path, (route) => (kindOf(route) ? p.own[kindOf(route)] ?? null : null))) {
      const res = await c.call(tokens[p.name], 'GET', url, undefined, { 'x-company-id': p.foreignPick });
      const code = res.json?.error?.code;
      ck(`(c) ${p.name} foreign pick GET ${url} → ${res.status} ${code ?? ''}`, res.status === 403, textOf(res).slice(0, 200));
    }
  }
}

// ── (f) the meeting-invitation exception (bob on MA) ──
{
  const get = (who, url) => c.call(tokens[who], 'GET', url);
  const m = await get('bob', `/meetings/${MT.MA}`);
  ck('(f) bob opens MA in the invitee view', m.status === 200 && m.json?.data?.view === 'invitee', `${m.status} ${JSON.stringify(m.json?.data?.view)}`);
  const notes = await get('bob', `/meetings/${MT.MA}/notes`);
  ck('(f) MA’s notes stay with the team (403 INVITEE_ONLY)', notes.status === 403 && notes.json?.error?.code === 'INVITEE_ONLY', `${notes.status} ${notes.json?.error?.code}`);
  ck('(f) no minutes PDF before they are final (404)', (await get('bob', `/meetings/${MT.MA}/minutes.pdf`)).status === 404);
  const items = await get('bob', `/meetings/${MT.MA}/action-items`);
  ck('(f) bob sees his own action item only', items.status === 200 && textOf(items).includes('ZZMEETA action for bob') && !textOf(items).includes('ZZALPHA'), textOf(items).slice(0, 300));
  const final = { summary: 'Agreed ZZMEETA final', discussion: [], decisions: ['Go ahead'], risks: [], nextSteps: [] };
  const approve = await c.call(tokens.ana, 'POST', `/meetings/${MT.MA}/final-minutes/approve`, { content: final });
  ck('(f) ana marks MA’s minutes final', approve.status === 200, textOf(approve).slice(0, 200));
  const pdf = await get('bob', `/meetings/${MT.MA}/minutes.pdf`);
  const text = textOf(pdf);
  ck('(f) bob’s minutes PDF: final minutes and his item, no live notes or ana’s item', pdf.status === 200 && text.includes('Agreed ZZMEETA final') && text.includes('ZZMEETA action for bob') && !/ZZALPHA/.test(text), `${pdf.status} ${text.match(/ZZALPHA[^\n]*/)?.[0] ?? ''}`);
  for (const url of [`/projects/${PR.PA}`, `/tasks/${TK.TA1}`, `/projects/${PR.PA}/members`, `/conversations/${CH.PA}/messages`]) {
    const r = await get('bob', url);
    ck(`(f) bob can’t open the rest of PA: GET ${url} → ${r.status}`, [403, 404].includes(r.status));
  }
  if (OUTBOX) {
    const before = new Set(fs.readdirSync(OUTBOX));
    const sent = await c.call(tokens.ana, 'POST', `/meetings/${MT.MA}/minutes/send`, {});
    await sleep(1500);
    const mails = fs.readdirSync(OUTBOX).filter((f) => !before.has(f)).map((f) => fs.readFileSync(path.join(OUTBOX, f)));
    const toBob = mails.find((m) => m.toString('latin1').includes(world.emails.bob));
    // The attachment is base64 in the saved email; decode it and read the PDF.
    let attached = '';
    if (toBob) {
      const raw = toBob.toString('latin1');
      const b64 = raw.match(/application\/pdf[\s\S]*?\r?\n\r?\n([A-Za-z0-9+/=\r\n]+)/)?.[1] ?? raw.match(/"content"\s*:\s*"([A-Za-z0-9+/=]+)"/)?.[1] ?? '';
      try {
        attached = b64 ? inspectPdf(Buffer.from(b64.replace(/\s+/g, ''), 'base64')).pages.flat().join('\n') : '';
      } catch {
        attached = '';
      }
    }
    ck('(f) the minutes email gives bob his own copy (no live notes, no ana’s item)', sent.status === 200 && !!toBob && (attached ? !/ZZALPHA/.test(attached) && attached.includes('ZZMEETA action for bob') : !toBob.toString('latin1').includes('ZZALPHA note')), `status ${sent.status}; to bob: ${!!toBob}; pdf read: ${!!attached}; ${attached.match(/ZZALPHA[^\n]*/)?.[0] ?? ''}`);
  }
  await c.call(tokens.ana, 'POST', `/meetings/${MT.MA}/final-minutes/reopen`, {});
}

// ── (d) sockets ──
{
  const connect = (who) =>
    new Promise((resolve, reject) => {
      const s = io(ORIGIN, { auth: { token: tokens[who] }, transports: ['websocket'], reconnection: false });
      const events = [];
      s.onAny((event, payload) => events.push({ event, payload }));
      s.on('connect', () => resolve({ s, events }));
      s.on('connect_error', reject);
      setTimeout(() => reject(new Error(`${who}: no connection`)), 8000);
    });
  const wait = async (events, test, ms) => {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const e = events.find(test);
      if (e) return e;
      await sleep(100);
    }
    return null;
  };
  const ana = await connect('ana');
  ana.s.emit('join', { projectId: PR.PB });
  ck('(d) ana’s join of PB → join:denied', !!(await wait(ana.events, (e) => e.event === 'join:denied' && e.payload?.projectId === PR.PB, 3000)));
  ana.s.emit('join', { projectId: PR.PA });
  await wait(ana.events, (e) => e.event === 'joined', 3000);
  const mark = ana.events.length;
  await c.call(tokens.admin, 'PUT', `/tasks/${TK.TB1}`, { title: 'TB1 ZZBETA task (edited)' });
  await sleep(1500);
  const heard = ana.events.slice(mark).filter((e) => JSON.stringify(e.payload ?? '').includes(TK.TB1) || /ZZBETA/.test(JSON.stringify(e.payload ?? '')));
  ck('(d) while the admin edits TB1, ana hears nothing of it', heard.length === 0, JSON.stringify(heard).slice(0, 300));

  const cat = await connect('cat');
  cat.s.emit('join', { projectId: PR.PB });
  ck('(d) cat joins PB', !!(await wait(cat.events, (e) => e.event === 'joined' && e.payload?.projectId === PR.PB, 3000)));
  const removed = await c.call(tokens.admin, 'POST', '/users/companies', { userIds: [PE.cat], removeCompanyIds: [CO.B] });
  ck('(d) admin takes cat out of Beta', removed.status === 200 && removed.json?.data?.changed === 1, textOf(removed).slice(0, 200));
  ck('(d) cat’s socket hears project:removed {PB} within 2 s', !!(await wait(cat.events, (e) => e.event === 'project:removed' && e.payload?.projectId === PR.PB, 2000)), JSON.stringify(cat.events.map((e) => e.event)));
  const after = await c.call(tokens.cat, 'GET', '/projects');
  ck('(d) her next GET /projects has no PB', after.status === 200 && !textOf(after).includes(PR.PB) && !/ZZBETA/.test(textOf(after)));
  const back = await c.call(tokens.admin, 'POST', '/users/companies', { userIds: [PE.cat], addCompanyIds: [CO.B] });
  await c.call(tokens.admin, 'PUT', `/users/${PE.cat}`, { primaryCompanyId: CO.B });
  ck('(d) cat is put back in Beta', back.status === 200);
  ana.s.close();
  cat.s.close();
}

// (g) Department Management (follow-up review, owner: no unauthorised access): an Alpha-only person who runs the
//     shared project PAB can't attach Beta's own department to it over the API (403/409), and it stays unattached;
//     Alpha's own and shared departments still attach. The world is put back afterwards.
{
  const made = async (name, companyId) => (await c.call(tokens.admin, 'POST', '/departments', { name: `${name} ${world.tag}`, companyId })).json?.data?.id;
  const betaDept = await made('ZZBETA Dept', CO.B);
  const alphaDept = await made('ZZALPHA Dept', CO.A);
  const sharedDept = await made('Shared Dept', null);
  ck('(g) the admin makes a Beta, an Alpha and a shared department', !!betaDept && !!alphaDept && !!sharedDept);
  const ownerBefore = (await c.call(tokens.admin, 'GET', `/projects/${PR.PAB}`)).json?.data?.ownerId ?? null;
  const owner = await c.call(tokens.admin, 'PUT', `/projects/${PR.PAB}`, { ownerId: PE.ana });
  ck('(g) ana runs PAB (owner)', owner.status === 200, textOf(owner).slice(0, 200));
  const foreign = await c.call(tokens.ana, 'PUT', `/projects/${PR.PAB}/departments`, { departmentIds: [betaDept] });
  ck('(g) ana attaching Beta’s department to PAB → 403/409', [403, 409].includes(foreign.status), `${foreign.status} ${textOf(foreign).slice(0, 200)}`);
  const seen = await c.call(tokens.admin, 'GET', `/projects/${PR.PAB}`);
  ck('(g) PAB has no Beta department afterwards', seen.status === 200 && !textOf(seen).includes(betaDept));
  const own = await c.call(tokens.ana, 'PUT', `/projects/${PR.PAB}/departments`, { departmentIds: [alphaDept, sharedDept] });
  ck('(g) ana attaching Alpha’s own and a shared department → 200', own.status === 200, `${own.status} ${textOf(own).slice(0, 200)}`);
  const bens = await c.call(tokens.ben, 'GET', `/projects/${PR.PAB}`);
  ck('(g) ben (Beta) sees no Alpha-only marker on PAB', bens.status === 200 && !/ZZALPHA/.test(textOf(bens)), textOf(bens).slice(0, 300));
  const ana2 = await c.call(tokens.ana, 'GET', `/projects/${PR.PAB}`);
  ck('(g) ana (Alpha) sees Alpha’s department on PAB', ana2.status === 200 && textOf(ana2).includes(alphaDept));
  const found = await c.call(tokens.ben, 'GET', '/search/all?q=ZZALPHA');
  ck('(g) ben’s Search page never finds, names or counts PAB by Alpha’s department', found.status === 200 && !/ZZALPHA/.test(JSON.stringify(found.json?.data ?? '')) && found.json?.total === 0, textOf(found).slice(0, 300)); // ZZALPHA: only Alpha's items (and its department) hold it; the query is echoed in `understood`
  const benEdit = await c.call(tokens.admin, 'PUT', `/projects/${PR.PAB}`, { ownerId: PE.ben });
  const benSave = await c.call(tokens.ben, 'PUT', `/projects/${PR.PAB}/departments`, { departmentIds: [sharedDept] });
  const kept = await c.call(tokens.admin, 'GET', `/projects/${PR.PAB}`);
  ck('(g) ben saving PAB’s departments keeps Alpha’s (never offered to him) and is answered without it', benEdit.status === 200 && benSave.status === 200 && !/ZZALPHA/.test(textOf(benSave)) && textOf(kept).includes(alphaDept), `${benSave.status} ${textOf(benSave).slice(0, 200)}`);
  await c.call(tokens.admin, 'PUT', `/projects/${PR.PAB}/departments`, { departmentIds: [] });
  await c.call(tokens.admin, 'PUT', `/projects/${PR.PAB}`, { ownerId: ownerBefore });
  for (const id of [betaDept, alphaDept, sharedDept]) await c.call(tokens.admin, 'DELETE', `/departments/${id}`);
}

// (h) Birthdays (owner, 20 Dec 2026): a birthday is told only inside the companies the person shares (or their close
//     circle). amy (Alpha only) and gus (Gamma only) have one today: ben (Beta) is never told, can't read theirs or
//     set anyone's, and has no Birthdays page; an administrator with Beta picked sees neither on it or in its Excel.
{
  const muscat = new Date(Date.now() + 4 * 3600_000);
  const on = { month: muscat.getUTCMonth() + 1, day: muscat.getUTCDate() };
  const set = async (who) => (await c.call(tokens.admin, 'PUT', `/users/${PE[who]}/birthday`, on)).status;
  ck('(h) the admin sets amy’s and gus’s birthday to today', (await set('amy')) === 200 && (await set('gus')) === 200);
  for (const who of ['ben', 'gus']) {
    const t = await c.call(tokens[who], 'GET', '/birthdays/today');
    const bad = who === 'ben' ? /Alphaonly|Gammaonly/ : /Alphaonly/;
    ck(`(h) ${who}’s Today’s birthdays names no one from another company`, t.status === 200 && !bad.test(textOf(t)), textOf(t).slice(0, 300));
  }
  const ana = await c.call(tokens.ana, 'GET', '/birthdays/today');
  ck('(h) ana (Alpha) is told about amy (Alpha) but not gus (Gamma)', ana.status === 200 && /Alphaonly/.test(textOf(ana)) && !/Gammaonly/.test(textOf(ana)), textOf(ana).slice(0, 300));
  ck('(h) ben can’t read amy’s birthday', [403, 404].includes((await c.call(tokens.ben, 'GET', `/users/${PE.amy}/birthday`)).status));
  ck('(h) ben can’t set amy’s birthday', [403, 404].includes((await c.call(tokens.ben, 'PUT', `/users/${PE.amy}/birthday`, { month: 1, day: 1 })).status));
  const card = await c.call(tokens.ben, 'GET', `/people/${PE.amy}/card`);
  ck('(h) ben’s view of amy’s card holds no birthday', card.status !== 200 || !/"birthday"/.test(textOf(card)), textOf(card).slice(0, 300));
  ck('(h) ben (employee) has no Birthdays page', (await c.call(tokens.ben, 'GET', '/birthdays/manage')).status === 403);
  const page = await c.call(tokens.admin, 'GET', '/birthdays/manage', undefined, { 'x-company-id': CO.B });
  ck('(h) the admin with Beta picked: no Alpha-only or Gamma-only person on the Birthdays page', page.status === 200 && !/Alphaonly|Gammaonly/.test(textOf(page)), textOf(page).slice(0, 300));
  const xlsx = await c.call(tokens.admin, 'GET', '/birthdays/manage/missing.xlsx', undefined, { 'x-company-id': CO.B });
  ck('(h) …nor in its “no birthday yet” Excel', xlsx.status === 200 && !/Alphaonly|Gammaonly/.test(textOf(xlsx)), `${xlsx.status} ${textOf(xlsx).slice(0, 200)}`);
  const cos = page.json?.data?.companies ?? [];
  ck('(h) the Beta pick lists only Beta’s “Phone alert to the close circle” switch', cos.length === 1 && cos[0].id === CO.B && cos[0].circlePush === true, JSON.stringify(cos));
  ck('(h) ben (employee) can’t switch Beta’s phone alert, nor Alpha’s', (await c.call(tokens.ben, 'PUT', `/birthdays/companies/${CO.B}`, { circlePush: false })).status === 403 && (await c.call(tokens.ben, 'PUT', `/birthdays/companies/${CO.A}`, { circlePush: false })).status === 403);
  const flip = await c.call(tokens.admin, 'PUT', `/birthdays/companies/${CO.B}`, { circlePush: false });
  const back = await c.call(tokens.admin, 'PUT', `/birthdays/companies/${CO.B}`, { circlePush: true });
  ck('(h) an administrator switches Beta’s off and back on', flip.status === 200 && flip.json?.data?.circlePush === false && back.status === 200 && back.json?.data?.circlePush === true, `${flip.status} ${back.status}`);
  // 21 Dec 2026: the history, the settings and "Ask for it" keep to the same walls.
  const hist = await c.call(tokens.admin, 'GET', '/birthdays/history', undefined, { 'x-company-id': CO.B });
  ck('(h) the history with Beta picked names no Alpha-only or Gamma-only person', hist.status === 200 && !/Alphaonly|Gammaonly/.test(textOf(hist)), textOf(hist).slice(0, 300));
  for (const [m, p, body] of [['GET', '/birthdays/history'], ['GET', '/birthdays/settings'], ['GET', '/birthdays/activity'], ['GET', `/birthdays/history/${PE.amy}/${muscat.getUTCFullYear()}`], ['POST', '/birthdays/ask', { userIds: [PE.amy] }], ['PUT', `/birthdays/people/${PE.amy}/declined`, { declined: true }], ['POST', `/birthdays/companies/${CO.A}/wordings`, { titleEn: 'a', bodyEn: 'b' }], ['POST', `/birthdays/companies/${CO.A}/preview`, {}]]) {
    ck(`(h) ben (employee): ${m} ${p.replace(/c[a-z0-9]{20,}/g, ':id')} → 403`, (await c.call(tokens.ben, m, p, body)).status === 403);
  }
  ck('(h) a foreign pick on the Birthdays page → 403', (await c.call(tokens.ben, 'GET', '/birthdays/manage', undefined, { 'x-company-id': CO.A })).status === 403);
  for (const who of ['amy', 'gus']) await c.call(tokens.admin, 'PUT', `/users/${PE[who]}/birthday`, { month: null, day: null, year: null });
}

// (i) Monthly reports (owner, 20 Dec 2026): who sees a report is the people on its assignment (and the administrators). A project
//     member who is not on it, another company, and a foreign pick all get nothing. Needs a test server that sweeps often.
{
  const muscat = new Date(Date.now() + 4 * 3600_000);
  const day = Math.min(muscat.getUTCDate(), 28);
  const month = muscat.toISOString().slice(0, 7);
  const MARK = `ZZALPHA Monthly ${world.tag}`;
  const adminCall = (m, u, b, h) => c.call(tokens.admin, m, u, b, h);
  const refused = (r) => [403, 404].includes(r.status);
  const template = await adminCall('POST', '/monthly-reports/templates', { name: MARK, sections: [{ id: 's_main', title: `${MARK} progress`, fields: [{ id: 'f_done', type: 'LONG_TEXT', label: `${MARK} what was achieved`, required: true }] }] });
  const tplId = template.json?.data?.id;
  ck('(i) the admin makes a template', template.status === 201 && !!tplId, `${template.status} ${textOf(template).slice(0, 200)}`);
  const assignBody = { templateId: tplId, targets: [{ kind: 'PROJECT', id: PR.PA }], submitterIds: [PE.ana], reviewerIds: [], openDay: day, dueDay: 5, startMonth: month };
  const asg = await adminCall('POST', '/monthly-reports/assignments', assignBody);
  ck('(i) the admin assigns it to PA with ana as submitter', asg.status === 201, `${asg.status} ${textOf(asg).slice(0, 300)}`);
  // The sweep opens this month's report (a test server: MONTHLY_REPORTS_SWEEP_MS=1500 MONTHLY_REPORTS_SPREAD_MS=0).
  let rid = null;
  for (let i = 0; i < 25 && !rid; i++) {
    const l = await c.call(tokens.ana, 'GET', '/monthly-reports');
    rid = (l.json?.data ?? []).find((r) => r.targetKey === `project:${PR.PA}`)?.id ?? null;
    if (!rid) await sleep(1000);
  }
  ck('(i) the cycle sweep opens PA’s report and ana (submitter) lists it', !!rid, 'no report after 25 s: start the server with MONTHLY_REPORTS_SWEEP_MS=1500 MONTHLY_REPORTS_SPREAD_MS=0');
  if (rid) {
    const R = `/monthly-reports/${rid}`;
    ck('(i) ana opens it', (await c.call(tokens.ana, 'GET', R)).status === 200);
    ck('(i) the admin opens it', (await adminCall('GET', R)).status === 200);
    // Not on the assignment: ben (Beta), bob (invited to an Alpha meeting only), gus (Gamma), cat (an Alpha project member).
    for (const who of ['ben', 'bob', 'gus', 'cat']) {
      const probes = [
        ['GET', R],
        ['GET', `${R}/history`],
        ['GET', `${R}/files/x`],
        ['PUT', `${R}/answers`, { version: 0, answers: { f_done: `ZZALPHA leak ${who}` } }],
        ['POST', `${R}/lock`, {}],
        ['POST', `${R}/submit`, {}],
        ['POST', `${R}/recall`, {}],
        ['POST', `${R}/start-review`, {}],
        ['POST', `${R}/return`, { reason: 'not yours to return' }],
        ['POST', `${R}/approve`, {}],
        ['POST', `${R}/reopen`, { reason: 'not yours to reopen' }],
        ['POST', `${R}/comments`, { fieldId: null, body: 'not mine' }],
        ['DELETE', `${R}/files/x`],
      ];
      const bad = [];
      for (const [m, u, b] of probes) {
        const r = await c.call(tokens[who], m, u, b);
        if (!refused(r)) bad.push(`${m} ${u} → ${r.status}`);
      }
      const tr = await c.call(tokens[who], 'GET', `/monthly-reports/trends?targetKey=project:${PR.PA}&key=f_done`);
      if (!refused(tr) && tr.status !== 400 && /ZZALPHA|f_done/.test(textOf(tr))) bad.push(`GET trends → ${tr.status} naming the report`);
      ck(`(i) ${who} (not on the assignment) is refused on every report route`, bad.length === 0, bad.join('; '));
      const l = await c.call(tokens[who], 'GET', '/monthly-reports');
      ck(`(i) ${who}’s report list holds nothing of PA`, l.status === 200 && !(l.json?.data ?? []).some((r) => r.id === rid) && !textOf(l).includes('ZZALPHA'), textOf(l).slice(0, 200));
      const a = await c.call(tokens[who], 'GET', '/monthly-reports/access');
      ck(`(i) ${who}’s access answer names no Alpha marker`, a.status === 200 && !textOf(a).includes('ZZALPHA'), textOf(a).slice(0, 200));
    }
    const setupUrls = ['/monthly-reports/templates', '/monthly-reports/assignments', '/monthly-reports/options', `/monthly-reports/settings/company:${CO.A}`];
    ck('(i) the setup (templates, assignments, options, settings) is admin-only: ben → 403', (await Promise.all(setupUrls.map((u) => c.call(tokens.ben, 'GET', u)))).every((r) => r.status === 403));
    ck('(i) ben can’t make a template or an assignment', (await c.call(tokens.ben, 'POST', '/monthly-reports/templates', { name: 'x' })).status === 403 && (await c.call(tokens.ben, 'POST', '/monthly-reports/assignments', {})).status === 403);
    {
      const T = `/monthly-reports/templates/${tplId}`;
      const setup = [
        ['GET', '/monthly-reports/templates/ready'],
        ['POST', '/monthly-reports/templates/ready/import', { keys: ['hr'], lang: 'en' }],
        ['GET', T],
        ['GET', `${T}/versions`],
        ['PUT', `${T}/draft`, { rev: 0, name: 'x' }],
        ['POST', `${T}/draft/discard`, { rev: 0 }],
        ['POST', `${T}/publish`, { rev: 0 }],
        ['POST', `${T}/versions/1/restore`, { rev: 0 }],
        ['POST', `/monthly-reports/settings/company:${CO.A}/preview`, {}],
        ['PUT', `/monthly-reports/settings/company:${CO.A}`, {}],
        ['GET', `/management-reports/overview?scopeKey=company:${CO.A}&month=${month}`],
        ['GET', `/management-reports/overview?scopeKey=all&month=${month}`],
      ];
      for (const who of ['ana', 'ben', 'gus']) {
        const bad = [];
        for (const [m, u, b] of setup) {
          const x = await c.call(tokens[who], m, u, b);
          if (x.status !== 403) bad.push(`${m} ${u} → ${x.status}`);
        }
        ck(`(i) ${who} is refused (403) on templates, drafts, ready-made ones, the settings preview and the cards`, bad.length === 0, bad.join('; '));
      }
      const beta = await adminCall('GET', `/management-reports/overview?scopeKey=company:${CO.B}&month=${month}`);
      ck('(i) Beta’s cards count nothing of Alpha', beta.status === 200 && beta.json?.data?.expected === 0 && !textOf(beta).includes('ZZALPHA'), textOf(beta).slice(0, 200));
    }
    // A foreign pick: 403 on the list, the report and the management reports.
    for (const [who, pick] of [['ana', CO.B], ['ben', CO.A], ['gus', CO.A]]) {
      const h = { 'x-company-id': pick };
      const codes = [(await c.call(tokens[who], 'GET', '/monthly-reports', undefined, h)).status, (await c.call(tokens[who], 'GET', R, undefined, h)).status, (await c.call(tokens[who], 'GET', '/management-reports', undefined, h)).status];
      ck(`(i) ${who} with a foreign pick: report list, report, management list → 403`, codes.every((x) => x === 403), codes.join(','));
    }
    // The administrator with Beta picked sees nothing of Alpha's report.
    const bl = await adminCall('GET', '/monthly-reports', undefined, { 'x-company-id': CO.B });
    ck('(i) the admin with Beta picked: PA’s report is not in the list', bl.status === 200 && !(bl.json?.data ?? []).some((r) => r.id === rid) && !textOf(bl).includes('ZZALPHA'), textOf(bl).slice(0, 200));
    // Alpha's consolidated report: built by the admin, read by the people its list names, never by Beta.
    const set = await adminCall('PUT', `/monthly-reports/settings/company:${CO.A}`, { consolidationDay: 10, autoBuild: false, autoSend: false, distribution: { admins: true, managers: false, userIds: [PE.ana] } });
    ck('(i) the admin names ana on Alpha’s distribution list', set.status === 200, `${set.status} ${textOf(set).slice(0, 200)}`);
    const built = await adminCall('POST', '/management-reports/build', { scopeKey: `company:${CO.A}`, month });
    const mid = built.json?.data?.id;
    ck('(i) the admin builds Alpha’s management report', built.status === 201 && !!mid, `${built.status} ${textOf(built).slice(0, 300)}`);
    if (mid) {
      const M = `/management-reports/${mid}`;
      ck('(i) a draft is for administrators only: ana (on the list) → 404', (await c.call(tokens.ana, 'GET', M)).status === 404 && (await c.call(tokens.ana, 'GET', `${M}/pdf`)).status === 404);
      const rev = (await adminCall('GET', M)).json?.data?.rev;
      const okd = await adminCall('POST', `${M}/approve`, { rev });
      ck('(i) the admin approves it', okd.status === 200, `${okd.status} ${textOf(okd).slice(0, 200)}`);
      // Beta's own consolidated report (when it has something to report) and All companies' preview name no one of Alpha's to Beta.
      const own = await adminCall('POST', '/management-reports/build', { scopeKey: `company:${CO.B}`, month });
      ck('(i) a report for Beta holds nothing of Alpha', (own.status === 409 || own.status === 201) && !textOf(own).includes('ZZALPHA') && (own.status !== 201 || !textOf(await adminCall('GET', `/management-reports/${own.json.data.id}`)).includes('ZZALPHA')), `${own.status} ${textOf(own).slice(0, 200)}`);
      const plan = await adminCall('GET', `${M}/distribution`);
      ck('(i) Alpha’s distribution preview names nobody of Beta', plan.status === 200 && plan.json.data.people.length > 0 && !plan.json.data.people.some((p) => [PE.ben, PE.gus].includes(p.userId)), textOf(plan).slice(0, 300));
      ck('(i) ana (on the list) opens it and its PDF', (await c.call(tokens.ana, 'GET', M)).status === 200 && (await c.call(tokens.ana, 'GET', `${M}/pdf`)).status === 200);
      for (const who of ['ben', 'bob', 'gus', 'cat']) {
        const bad = [];
        const probes = [
          ['GET', M],
          ['GET', `${M}/versions`],
          ['GET', `${M}/pdf`],
          ['PUT', `${M}/summary`, { summary: {} }],
          ['PUT', `${M}/notes`, { note: 'x', rev: 0 }],
          ['POST', `${M}/approve`, { rev: 0 }],
          ['GET', `${M}/distribution`],
          ['POST', `${M}/summary/regenerate`, { lang: 'en' }],
          ['POST', `${M}/send`, {}],
          ['POST', '/management-reports/build', { scopeKey: `company:${CO.A}`, month }],
        ];
        for (const [m, u, b] of probes) {
          const r = await c.call(tokens[who], m, u, b);
          if (!refused(r)) bad.push(`${m} ${u} → ${r.status}`);
        }
        ck(`(i) ${who} (not on the list) is refused on every management-report route`, bad.length === 0, bad.join('; '));
        const l = await c.call(tokens[who], 'GET', '/management-reports');
        ck(`(i) ${who}’s management list holds nothing of Alpha`, l.status === 200 && !(l.json?.data ?? []).some((r) => r.id === mid) && !textOf(l).includes('ZZALPHA'), textOf(l).slice(0, 200));
      }
      const bm = await adminCall('GET', '/management-reports', undefined, { 'x-company-id': CO.B });
      ck('(i) the admin with Beta picked: Alpha’s management report is not listed', bm.status === 200 && !(bm.json?.data ?? []).some((r) => r.id === mid), textOf(bm).slice(0, 200));
      const bp = await adminCall('GET', `${M}/pdf`, undefined, { 'x-company-id': CO.B });
      ck('(i) the admin opening its PDF with Beta picked: refused, or no Alpha marker (a pick narrows lists only)', refused(bp) || !textOf(bp).includes('ZZALPHA'), `${bp.status}`);
    }
    await adminCall('PUT', `/monthly-reports/settings/company:${CO.A}`, { consolidationDay: 10, autoBuild: true, autoSend: false, distribution: { admins: false, managers: false, userIds: [] } });
  }
  const aid = asg.json?.data?.id;
  if (aid) await adminCall('PUT', `/monthly-reports/assignments/${aid}`, { ...assignBody, active: false });
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exitCode = failures ? 1 : 0;
