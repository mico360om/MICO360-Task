import { renderEmail, type Block, type EmailChip } from '../email/email-layout';
import type { EmailContent, TemplateOptions } from '../email/email-templates';
import type { WeeklyDigest } from './management-service';
import { formatDay } from '../../lib/export-format';
import { formatDate, type Lang, type Translator } from '../../lib/i18n-core';
import { translateText, translator } from '../../lib/server-i18n';

const base = (appUrl: string) => appUrl.replace(/\/+$/, '');
/** "Sunday 25 October" for a 'YYYY-MM-DD' day. */
const longDay = (key: string, lang: Lang = 'en') =>
  lang === 'ar'
    ? formatDate(new Date(`${key}T12:00:00Z`), 'ar', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
    : new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${key}T12:00:00Z`)).replace(',', '');
/** "18 Oct" for a 'YYYY-MM-DD' day ("27 Sep", never "Sept"). */
const shortDate = (key: string, lang: Lang = 'en') =>
  lang === 'ar' ? formatDate(new Date(`${key}T12:00:00Z`), 'ar', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : formatDay(key, { year: false });
/** Arabic version (Dec 2026): the summary is in its reader's language (`opts.locale`); English exactly as before. */
interface Words {
  tr: Translator;
  lang: Lang;
}
const lateTasks = (tr: Translator, n: number) => tr.plural(n, { one: '{count} late task', other: '{count} late tasks' }, undefined, 'weekly');

/**
 * The weekly management summary (the daily emails' card design): how the person's projects are doing
 * — red and amber counts with the worst projects and why, late tasks, missing checks, last week's
 * checks done late and pass rate, the people with the most late work, the tasks waiting for approval
 * (in all and per project, with a button to the To approve list) — and a button to the dashboard.
 */
/** One digest's figures: its marks, worst projects, the numbers, the most late work and the approvals. */
function figureBlocks(d: WeeklyDigest, app: string, { tr, lang }: Words): Block[] {
  // The red and amber projects the email doesn't name (it names the worst few): counted, never dropped silently.
  const more = Math.max(0, d.red + d.amber - d.worst.length);
  const approvals = d.approvals ?? { total: 0, projects: [] };
  const chips: EmailChip[] = [
    ...(d.red ? [{ text: tr.t('{count} red', { count: d.red }, 'weekly'), tone: 'danger' as const }] : []),
    ...(d.amber ? [{ text: tr.t('{count} amber', { count: d.amber }, 'weekly'), tone: 'warning' as const }] : []),
    ...(d.green ? [{ text: tr.t('{count} green', { count: d.green }, 'weekly'), tone: 'success' as const }] : []),
  ];
  // A project's reasons (lib: management-rules' sentences) in the reader's language; separated by "; " (Arabic "؛ ").
  const reasons = (w: WeeklyDigest['worst'][number]) => w.reasons.map((r) => translateText(r.text, lang)).join(lang === 'ar' ? '؛ ' : '; ');
  const worstLine = (w: WeeklyDigest['worst'][number]) =>
    w.rag === 'RED'
      ? tr.t('Red: {name} ({code}): {reasons}', { name: w.name, code: w.code, reasons: reasons(w) }, 'weekly')
      : w.rag === 'AMBER'
        ? tr.t('Amber: {name} ({code}): {reasons}', { name: w.name, code: w.code, reasons: reasons(w) }, 'weekly')
        : tr.t('Green: {name} ({code}): {reasons}', { name: w.name, code: w.code, reasons: reasons(w) }, 'weekly');
  return [
    ...(chips.length ? [{ kind: 'chips' as const, items: chips }] : []),
    ...(d.worst.length
      ? d.worst.map((w): Block => ({ kind: 'callout', tone: w.rag === 'RED' ? 'danger' : 'warning', text: worstLine(w) }))
      : [{ kind: 'callout' as const, tone: 'success' as const, text: tr.t('Every project is on track.') }]),
    ...(more ? [{ kind: 'links' as const, items: [{ label: tr.t('and {count} more on the Management page', { count: more }, 'weekly'), href: `${app}/management` }] }] : []),
    {
      kind: 'details',
      rows: [
        [tr.t('Late tasks'), String(d.lateTasks)],
        [tr.t('Missing checks'), String(d.missingChecks)],
        [tr.t('Checks done late last week ({from} – {to})', { from: shortDate(d.lastWeek.start, lang), to: shortDate(d.lastWeek.end, lang) }, 'weekly'), String(d.doneLateLastWeek)],
        [tr.t('Pass rate last week'), d.passRateLastWeek === null ? tr.t('No inspections finished') : `${d.passRateLastWeek}%`],
        [tr.t('Waiting for approval'), String(approvals.total)],
      ],
    },
    ...(d.mostLate.length
      ? [
          { kind: 'text' as const, text: tr.t('Most late work:') },
          { kind: 'list' as const, items: d.mostLate.map((m) => `${m.name}: ${lateTasks(tr, m.lateTasks)}`) },
        ]
      : []),
    ...(approvals.projects.length
      ? [
          { kind: 'text' as const, text: tr.t('Waiting for approval, by project:') },
          { kind: 'list' as const, items: approvals.projects.map((a) => `${a.name} (${a.code}): ${tr.plural(a.count, { one: '{count} task', other: '{count} tasks' }, undefined, 'weekly')}`) },
          { kind: 'button' as const, label: tr.t('Review them'), href: `${app}/my-tasks#to-approve` },
        ]
      : []),
  ];
}

const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

/**
 * `companies` (companies, MC1 Task 16): the person's projects in 2+ companies — the totals first, then
 * each company's figures under its name, companies in name order. With fewer it is today's email.
 */
export function weeklySummaryEmail(
  p: { name: string; digest: WeeklyDigest; week: string; appUrl: string; companies?: Array<{ name: string; digest: WeeklyDigest }> },
  opts: TemplateOptions = {},
): EmailContent {
  const d = p.digest;
  const app = base(p.appUrl);
  const lang: Lang = opts.locale === 'ar' ? 'ar' : 'en';
  const tr = translator(lang);
  const words: Words = { tr, lang };
  const companies = p.companies && p.companies.length >= 2 ? [...p.companies].sort((a, b) => collator.compare(a.name, b.name)) : null;
  const projects = tr.plural(d.projects, { one: '{count} project', other: '{count} projects' }, undefined, 'weekly');
  const missing = tr.plural(d.missingChecks, { one: '{count} missing check', other: '{count} missing checks' }, undefined, 'weekly');
  const blocks: Block[] = [
    {
      kind: 'text',
      text: d.scope === 'ALL' ? tr.t('Here is how all projects ({projects}) are doing.', { projects }, 'weekly') : tr.t('Here is how the projects you run ({projects}) are doing.', { projects }, 'weekly'),
    },
    ...(companies ? companies.flatMap((c): Block[] => [{ kind: 'heading', text: c.name }, ...figureBlocks(c.digest, app, words)]) : figureBlocks(d, app, words)),
    { kind: 'button', label: tr.t('Open the dashboard'), href: `${app}/management` },
    {
      kind: 'text',
      text: tr.t('You get this summary on the first working day of each week, at your daily email time. To turn it off, open Settings → Weekly management summary: {link}', { link: `${app}/settings` }, 'weekly'),
    },
  ];
  const subject =
    d.red || d.amber
      ? tr.t('Weekly summary: {red} red, {amber} amber · {late}', { red: d.red, amber: d.amber, late: lateTasks(tr, d.lateTasks) }, 'weekly')
      : tr.plural(d.projects, { one: 'Weekly summary: all {count} project on track', other: 'Weekly summary: all {count} projects on track' }, undefined, 'weekly');
  const preheader = tr.t('{red} red, {amber} amber · {late} · {missing}', { red: d.red, amber: d.amber, late: lateTasks(tr, d.lateTasks), missing }, 'weekly');
  const { html, text } = renderEmail({
    preheader,
    heading: tr.t('Hello, {name}', { name: p.name }, 'weekly'),
    headerNote: tr.t('Week of {day}', { day: longDay(p.week, lang) }, 'weekly'),
    blocks,
    brand: opts.brand,
    locale: opts.locale,
  });
  return { subject, html, text };
}
