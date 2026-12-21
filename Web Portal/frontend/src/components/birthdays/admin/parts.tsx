import { useState, type ReactNode } from 'react';
import type { BirthdayPlace, ChannelOutcome, Channels } from '../../../api/birthdays';
import { ApiError } from '../../../lib/api-client';
import { BIRTHDAY_MONTHS, birthdayText } from '../../../lib/birthday';
import { clockText, dayKeyIn } from '../../../lib/day-words';
import { filterRows, pageOf, sortRows, type Filters, type ListRow, type SortBy } from '../../../lib/birthday-lists';
import { msg, t } from '../../../lib/i18n';
import { Avatar } from '../../ui/Avatar';
import { Badge, type BadgeTone } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { SearchableSelect } from '../../ui/SearchableSelect';

/** 44px on a touch screen. */
export const TOUCH = 'touch-wide:!min-h-11';
/** The lists' cards: more beside each other the wider the window. */
export const LIST_GRID = 'grid gap-2.5 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4';

/** '2026-12-21' as "21 December" (with the year: "21 December 2026"), in the reader's language. */
export function dayWords(day: string, withYear = false): string {
  const [year, month, d] = day.slice(0, 10).split('-').map(Number);
  return birthdayText({ year, month: month!, day: d! }, withYear);
}
/** A moment in the company's time zone: "21 December 2026, 08:00". */
export const momentWords = (iso: string, zone: string, withYear = true) => t('{day}, {time}', { day: dayWords(dayKeyIn(new Date(iso), zone), withYear), time: clockText(iso, zone) }, 'birthday');

/** The server's own words for a refusal, else ours. */
export const problemText = (e: unknown, fallback = t('Couldn’t save. Try again.')) => (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.message ? e.message : fallback);

const SORT_WORDS: Record<SortBy, string> = {
  date: msg('Date: soonest first'),
  name: msg('Name: A to Z'),
  nameDown: msg('Name: Z to A'),
  newest: msg('Newest first'),
  oldest: msg('Oldest first'),
  told: msg('Most people told'),
  asked: msg('Not asked yet first'),
};

export interface Places {
  companies: { id: string; name: string }[];
  departments: { id: string; name: string; companyId: string | null }[];
}

/** A list's search, filters, sorting and page. */
export function useBirthdayList<T extends ListRow>(rows: readonly T[], sort: SortBy) {
  const [f, setF] = useState<Filters>({ search: '', company: '', department: '', month: '', sort });
  const [page, setPage] = useState(1);
  const shown = sortRows(filterRows(rows, f), f.sort);
  return {
    f,
    set: (patch: Partial<Filters>) => {
      setPage(1);
      setF((x) => ({ ...x, ...patch }));
    },
    filtered: !!(f.search.trim() || f.company || f.department || f.month),
    all: shown,
    ...pageOf(shown, page),
    setPage,
  };
}
export type BirthdayList<T extends ListRow> = ReturnType<typeof useBirthdayList<T>>;

export function ListTools<T extends ListRow>({ list, places, sorts, months = false, before, after, name }: { list: BirthdayList<T>; places: Places; sorts: SortBy[]; months?: boolean; before?: ReactNode; after?: ReactNode; name: string }) {
  const { f, set } = list;
  const departments = places.departments.filter((d) => !f.company || !d.companyId || d.companyId === f.company);
  const box = 'w-full sm:w-44';
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2" data-birthday-tools>
      {before}
      <input
        type="search"
        value={f.search}
        onChange={(e) => set({ search: e.target.value })}
        placeholder={t('Find a person…')}
        aria-label={t('Find a person in {list}', { list: name })}
        data-page-search
        className="min-h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink sm:w-56 touch-wide:!min-h-11"
      />
      {places.companies.length > 1 ? (
        <SearchableSelect className={box} ariaLabel={t('Company')} value={f.company} onChange={(company) => set({ company, department: '' })} options={[{ value: '', label: t('All companies') }, ...places.companies.map((c) => ({ value: c.id, label: c.name }))]} />
      ) : null}
      {departments.length ? (
        <SearchableSelect className={box} ariaLabel={t('Department')} value={f.department} onChange={(department) => set({ department })} options={[{ value: '', label: t('All departments') }, ...departments.map((d) => ({ value: d.id, label: d.name }))]} />
      ) : null}
      {months ? (
        <SearchableSelect className="w-full sm:w-36" ariaLabel={t('Month')} value={f.month} onChange={(month) => set({ month })} options={[{ value: '', label: t('Any month') }, ...BIRTHDAY_MONTHS.map((m, i) => ({ value: String(i + 1), label: t(m) }))]} />
      ) : null}
      <SearchableSelect className={box} ariaLabel={t('Sort by')} value={f.sort} onChange={(sort) => set({ sort: sort as SortBy })} options={sorts.map((s) => ({ value: s, label: t(SORT_WORDS[s]) }))} />
      {after ? <div className="flex w-full flex-wrap items-center gap-2 lg:ms-auto lg:w-auto">{after}</div> : null}
    </div>
  );
}

/** "1–25 of 63" with Previous and Next (nothing when it all fits on one page). */
export function Pager({ page, pages, from, to, total, onPage }: { page: number; pages: number; from: number; to: number; total: number; onPage: (p: number) => void }) {
  if (pages < 2) return null;
  return (
    <nav aria-label={t('Pages')} className="mt-3 flex flex-wrap items-center justify-between gap-2" data-birthday-pager>
      <p role="status" className="text-sm text-ink-2">
        {t('{from}–{to} of {total}', { from, to, total }, 'list')}
      </p>
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" className={TOUCH} disabled={page <= 1} onClick={() => onPage(page - 1)}>
          {t('Previous')}
        </Button>
        <Button variant="secondary" size="sm" className={TOUCH} disabled={page >= pages} onClick={() => onPage(page + 1)}>
          {t('Next')}
        </Button>
      </div>
    </nav>
  );
}

/** Someone in a list: picture, name, what they do and where they work; `children` at the end of the line. */
export function PersonLine({ p, note, children }: { p: { name: string; avatarUrl: string | null; jobTitle?: string | null } & Pick<BirthdayPlace, 'department'>; note?: ReactNode; children?: ReactNode }) {
  const what = [p.jobTitle, p.department].filter(Boolean).join(' · ');
  return (
    <>
      <Avatar name={p.name} src={p.avatarUrl} size="sm" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-ink">
          <bdi>{p.name}</bdi>
        </p>
        {what ? (
          <p className="truncate text-xs text-ink-2">
            <bdi>{what}</bdi>
          </p>
        ) : null}
        {note}
      </div>
      {children}
    </>
  );
}

const OUTCOME: Record<ChannelOutcome, { word: string; tone: BadgeTone }> = {
  SENT: { word: msg('Sent'), tone: 'success' },
  FAILED: { word: msg('Failed'), tone: 'danger' },
  OFF: { word: msg('Turned off by the person'), tone: 'neutral' },
  HELD: { word: msg('Waiting for their quiet hours to end'), tone: 'warning' },
  LATE: { word: msg('Not sent: their quiet hours lasted all day'), tone: 'neutral' },
  NONE: { word: msg('No phone signed up'), tone: 'neutral' },
  RETRY: { word: msg('Being tried again'), tone: 'warning' },
  UNKNOWN: { word: msg('Not confirmed'), tone: 'neutral' },
};
const CHANNELS = [
  ['bell', msg('Bell')],
  ['push', msg('Phone')],
  ['email', msg('Email')],
] as const;

/** Each channel a notice used and what became of it. */
export function ChannelBadges({ of }: { of: Channels }) {
  return (
    <ul className="flex flex-wrap gap-1.5">
      {CHANNELS.map(([key, label]) => {
        const o = of[key];
        if (!o) return null;
        return (
          <li key={key}>
            <Badge tone={OUTCOME[o].tone} className="!normal-case !tracking-normal">
              {t('{channel}: {outcome}', { channel: t(label), outcome: t(OUTCOME[o].word) }, 'birthday')}
            </Badge>
          </li>
        );
      })}
    </ul>
  );
}
