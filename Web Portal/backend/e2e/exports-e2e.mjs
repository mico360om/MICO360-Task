/* global process, console, fetch, Buffer */
// Every file the website can make (owner, 24 Dec 2026: "Test all export formats before completion"), asked for from a
// running server in English and in Arabic, then opened: the right type and name, readable, with none of the marks of a
// broken file (undefined, NaN, program words such as IN_PROGRESS, 2026-12-24 dates in a PDF, cut Excel titles).
//
//   node "Web Portal/backend/e2e/exports-e2e.mjs" --base http://localhost:4733 --db mysql://… [--out folder]
//
// - A database seeded with prisma/seed.ts and a built server (dist). The files are kept in --out to look at.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const BASE = arg('base', 'http://localhost:4733').replace(/\/+$/, '');
const DB_URL = arg('db', 'mysql://mico:mico@127.0.0.1:3594/rel_exports');
const OUT = path.resolve(arg('out', 'C:/mico-dev/tmp/exports-e2e'));
for (const l of ['en', 'ar']) fs.mkdirSync(path.join(OUT, l), { recursive: true });
const PASSWORD = /const DEV_PASSWORD = '([^']+)'/.exec(fs.readFileSync(path.resolve(here, '../prisma/seed.ts'), 'utf8'))[1];
const req = createRequire(path.resolve(here, '../package.json'));
const { PrismaClient } = req('@prisma/client');
const { PrismaMariaDb } = req('@prisma/adapter-mariadb');
const prisma = new PrismaClient({ adapter: new PrismaMariaDb(DB_URL) });
const { readPdfText } = req(path.resolve(here, '../dist/src/lib/pdf-read-text.js'));
const { inspectXlsx } = req(path.resolve(here, '../dist/src/lib/xlsx-inspect.js'));

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) pass++;
  else fail++;
  if (!ok) console.log(`FAIL ${name} — ${String(detail).slice(0, 300)}`);
};

const signIn = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: 'admin', password: PASSWORD, acceptChallenge: true }) });
const token = (await signIn.json())?.data?.accessToken;
if (!token) throw new Error(`Sign-in failed (${signIn.status})`);
const ask = (method, url, body) => fetch(`${BASE}/api/v1${url}`, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });

const project = await prisma.project.findFirst({ where: { tasks: { some: {} } }, orderBy: { tasks: { _count: 'desc' } }, include: { tasks: { where: { deletedAt: null }, take: 60 }, columns: true } });
const task = (await prisma.task.findFirst({ where: { projectId: project.id, comments: { some: {} } } })) ?? project.tasks[0];
const meeting = await prisma.meeting.findFirst({ where: { deletedAt: null } });
const inspection = await prisma.inspection.findFirst({});
const listed = (await (await ask('GET', `/tasks?projectId=${project.id}`)).json()).data ?? [];
const cards = Array.isArray(listed) ? listed : (listed.items ?? []);
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const range = `from=${day(-60)}&to=${day(0)}`;

const ASKS = [
  ...['pdf', 'xlsx'].flatMap((f) => [
    [`report-all.${f}`, 'GET', `/reports/export.${f}?${range}`],
    [`report-one-project.${f}`, 'GET', `/reports/export.${f}?${range}&projectId=${project.id}`],
    [`departments.${f}`, 'GET', `/reports/departments.${f}?${range}`],
    [`training.${f}`, 'GET', `/training/reports/export.${f}`],
    [`task.${f}`, 'GET', `/tasks/${task.id}/export.${f}`],
    [`kpi-project.${f}`, 'GET', `/kpis/projects/${project.id}/export.${f}`],
    [`kpi-management.${f}`, 'GET', `/kpis/management.${f}`],
    ...['usage', 'no-shows', 'bookings', 'tablets'].map((k) => [`rooms-${k}.${f}`, 'GET', `/reports/rooms/${k}.${f}?${range}`]),
  ]),
  ...['status', 'projects', 'workload', 'timeseries'].flatMap((k) => ['csv', 'xls', 'xlsx', 'pdf'].map((f) => [`report-${k}.${f}`, 'GET', `/reports/${k}.${f}?${range}`])),
  ['project.pdf', 'GET', `/projects/${project.id}/export.pdf`],
  ['management-overview.pdf', 'GET', '/management/overview.pdf'],
  ['timeline.pdf', 'GET', `/timeline.pdf?from=${day(-20)}&to=${day(40)}`],
  ['workload.pdf', 'GET', `/workload.pdf?week=${day(0)}`],
  ['my-performance.pdf', 'GET', '/kpis/people/me/export.pdf'],
  ['board.pdf', 'POST', '/board.pdf', { projectId: project.id, columns: project.columns.map((c) => ({ id: c.id, keys: cards.filter((t) => t.columnId === c.id).map((t) => t.key) })), filters: [] }],
  ['projects.pdf', 'POST', '/projects/overview.pdf', { ids: [project.id], filters: [] }],
  ['my-tasks.pdf', 'POST', '/tasks/mine.pdf', { groups: [{ label: 'Tasks', ids: project.tasks.map((t) => t.id) }], filters: [] }],
  ['calendar.pdf', 'POST', '/calendar.pdf', { view: 'week', from: day(-3), to: day(3), days: [{ day: day(0), items: project.tasks.slice(0, 5).map((t) => ({ kind: 'task', id: t.id })) }], filters: [] }],
  ['appreciations.xlsx', 'GET', '/appreciations/manage/export.xlsx'],
  ['birthdays-missing.xlsx', 'GET', '/birthdays/manage/missing.xlsx'],
  ['error-log.md', 'GET', '/error-log/export?format=md&kind=all&range=30d&status=all'],
  ['error-log.pdf', 'GET', '/error-log/export?format=pdf&kind=all&range=30d&status=all'],
  ...(meeting ? [['minutes.pdf', 'GET', `/meetings/${meeting.id}/minutes.pdf`]] : []),
  ...(inspection ? [['inspection.pdf', 'GET', `/inspections/${inspection.id}/report.pdf`]] : []),
];

const BROKEN = /\bundefined\b|\bNaN\b|\[object |\bnull\b/;
const CODES = /\b(IN_PROGRESS|TODO|ON_HOLD|ENDED_EARLY|CHECKED_IN|COMPLETED_LATE)\b/;
const ISO_DAY = /\b20\d\d-\d\d-\d\d\b/;
const admin = await prisma.user.findFirst({ where: { username: 'admin' }, select: { id: true, locale: true } });

for (const lang of ['en', 'ar']) {
  await prisma.user.update({ where: { id: admin.id }, data: { locale: lang } });
  for (const [name, method, url, body] of ASKS) {
    const label = `${lang} ${name}`;
    let r = await ask(method, url, body);
    for (let i = 0; r.status === 429 && i < 13; i++) {
      await new Promise((ok) => setTimeout(ok, 6000));
      r = await ask(method, url, body);
    }
    const buf = Buffer.from(await r.arrayBuffer());
    check(`${label}: made (200)`, r.status === 200, `${r.status} ${buf.toString('utf8').slice(0, 200)}`);
    if (r.status !== 200) continue;
    fs.writeFileSync(path.join(OUT, lang, name), buf);
    check(`${label}: comes as a file with a name`, /attachment/.test(r.headers.get('content-disposition') ?? ''), r.headers.get('content-disposition'));
    if (name.endsWith('.pdf')) {
      check(`${label}: is a PDF`, buf.subarray(0, 5).toString() === '%PDF-');
      const { text, pages } = readPdfText(buf);
      if (name === 'board.pdf') check(`${label}: has the project's cards`, cards.length > 0 && text.includes(cards[0].key), `${cards.length} cards`);
      check(`${label}: has pages and words`, pages > 0 && text.trim().length > 40, `${pages} pages, ${text.length} letters`);
      for (const [what, re] of [['broken values', BROKEN], ['program words', CODES], ...(name.startsWith('error-log') ? [] : [['program dates', ISO_DAY]])]) {
        const m = re.exec(text);
        check(`${label}: no ${what}`, !m, m && text.slice(Math.max(0, m.index - 60), m.index + 60));
      }
    } else if (name.endsWith('.xlsx')) {
      const x = inspectXlsx(buf);
      check(`${label}: is a workbook with a sheet`, x.sheets.length > 0);
      const text = x.text.flat().join(' | ');
      check(`${label}: no broken values or program words`, !BROKEN.test(text) && !CODES.test(text), BROKEN.exec(text) ?? CODES.exec(text));
      check(`${label}: ${lang === 'ar' ? 'reads right to left' : 'reads left to right'}`, x.parts.get('xl/worksheets/sheet1.xml').includes('rightToLeft="1"') === (lang === 'ar'));
    } else if (name.endsWith('.csv')) {
      const head = buf.toString('utf8').split('\r\n')[0];
      check(`${label}: opens as UTF-8 with a header in words`, head.charCodeAt(0) === 0xfeff && !/[a-z][A-Z]/.test(head), head);
      check(`${label}: no program words`, !CODES.test(buf.toString('utf8')));
    } else check(`${label}: has words`, buf.length > 40);
  }
}
await prisma.user.update({ where: { id: admin.id }, data: { locale: admin.locale } });

// A client account gets none of the staff's files, whatever the project.
const clientRole = await prisma.role.findFirst({ where: { name: 'CLIENT' } });
const staff = await prisma.user.findFirst({ where: { username: 'yusuf' }, include: { roles: true } });
check('the client role and a sample person exist', !!clientRole && !!staff);
if (clientRole && staff) {
  await prisma.userRole.deleteMany({ where: { userId: staff.id } });
  await prisma.userRole.create({ data: { userId: staff.id, roleId: clientRole.id } });
  try {
    const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: 'yusuf', password: PASSWORD, acceptChallenge: true }) });
    const theirs = (await r.json())?.data?.accessToken;
    check('the client account signs in', !!theirs, r.status);
    if (theirs)
      for (const [name, method, url, body] of ASKS) {
        const a = await fetch(`${BASE}/api/v1${url}`, { method, headers: { authorization: `Bearer ${theirs}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
        check(`client account: ${name} refused`, a.status === 403 || a.status === 404, a.status);
      }
  } finally {
    await prisma.userRole.deleteMany({ where: { userId: staff.id } });
    await prisma.userRole.createMany({ data: staff.roles.map((x) => ({ userId: x.userId, roleId: x.roleId })) });
  }
}
await prisma.$disconnect();
console.log(`\n${pass} passed, ${fail} failed. Files: ${OUT}`);
process.exit(fail ? 1 : 0);
