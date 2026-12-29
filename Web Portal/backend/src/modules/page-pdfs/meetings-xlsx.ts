import { buildXlsx, type XlsxColumn, type XlsxValue } from '../../lib/xlsx-writer';
import { formatDateTime, wallClock } from '../../lib/export-format';
import { words, type Lang } from '../../lib/export-i18n';

/** Board Excel (30 Dec 2026): the Meetings page's list as an Excel file. What GET /meetings gives of a meeting. */
export interface MeetingListWire {
  id: string;
  title: string;
  description?: string | null;
  status?: string;
  projectId?: string | null;
  organizerId?: string;
  location?: string | null;
  onlineLink?: string | null;
  startAt: string;
  endAt?: string | null;
  attendeeCount?: number;
  openActionItemCount?: number;
  decisionCount?: number;
  minutes?: string;
  myResponse?: string | null;
  seriesName?: string | null;
}

const STATUS: Record<string, string> = { DRAFT: 'Draft', SCHEDULED: 'Scheduled', IN_PROGRESS: 'In Progress', COMPLETED: 'Completed', CANCELLED: 'Cancelled' };
const MINUTES: Record<string, string> = { FINAL: 'Final minutes', DRAFT: 'Minutes drafted', NOTES: 'Notes taken' };
const ANSWER: Record<string, string> = { PENDING: 'No response', ACCEPTED: 'Accepted', TENTATIVE: 'Maybe', DECLINED: 'Declined' };

export interface MeetingsXlsxOptions {
  lang?: Lang;
  now: Date;
  timeZone: string;
  by?: string | null;
  /** The page's search and filters in words. */
  filters: string[];
  projectName: (id: string) => string | null;
  personName: (id: string) => string | null;
}

/** One meeting a row, the header in row 1 (so Excel sorts and filters it), then a Summary: who made it, the filters, how many of each status. */
export function buildMeetingsXlsx(list: MeetingListWire[], opts: MeetingsXlsxOptions): Buffer {
  const lang = opts.lang ?? 'en';
  const { t } = words(lang);
  const at = (iso?: string | null): XlsxValue => (iso && !Number.isNaN(Date.parse(iso)) ? { date: wallClock(new Date(iso), opts.timeZone) } : '');
  const word = (map: Record<string, string>, key?: string | null) => (key && map[key] ? t(map[key]!) : '');
  const columns: XlsxColumn[] = [
    { header: t('Title') },
    { header: t('Starts'), kind: 'datetime' },
    { header: t('Ends'), kind: 'datetime' },
    { header: t('Status') },
    { header: t('Project') },
    { header: t('Organizer') },
    { header: t('Place') },
    { header: t('Online link') },
    { header: t('Series') },
    { header: t('People'), kind: 'integer' },
    { header: t('Your answer') },
    { header: t('Minutes') },
    { header: t('Decisions'), kind: 'integer' },
    { header: t('Open action items'), kind: 'integer' },
    { header: t('Description'), wrap: true },
  ];
  const rows = list.map((m): XlsxValue[] => [
    m.title,
    at(m.startAt),
    at(m.endAt),
    word(STATUS, m.status),
    (m.projectId && opts.projectName(m.projectId)) || '',
    (m.organizerId && opts.personName(m.organizerId)) || '',
    m.location ?? '',
    m.onlineLink ?? '',
    m.seriesName ?? '',
    m.attendeeCount ?? 0,
    word(ANSWER, m.myResponse),
    word(MINUTES, m.minutes),
    m.decisionCount ?? 0,
    m.openActionItemCount ?? 0,
    m.description ?? '',
  ]);
  const when = `${formatDateTime(opts.now, opts.timeZone, lang)} (${opts.timeZone})`;
  return buildXlsx(
    [
      { name: t('Meetings'), columns, rows, empty: t('No meetings.') },
      {
        name: t('Summary'),
        title: t('Meetings'),
        notes: [opts.by ? t('Generated {when} by {name}', { when, name: opts.by }) : t('Generated {when}', { when }), ...opts.filters],
        columns: [{ header: t('Status') }, { header: t('Meetings'), kind: 'integer' }],
        rows: [...Object.entries(STATUS).map(([key, label]): XlsxValue[] => [t(label), list.filter((m) => m.status === key).length]), [t('Total'), list.length]],
      },
    ],
    { title: t('Meetings'), lang },
    opts.now,
  );
}
