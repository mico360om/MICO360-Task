import { useEffect, useMemo, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { PageHeader } from '../components/ui/PageHeader';
import { Badge, type BadgeTone } from '../components/ui/Badge';
import { isBackwards, isWholeDate } from '../lib/date-box';
import { EmptyState } from '../components/ui/EmptyState';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { apiClient } from '../api/client';
import { auditApi, type ApiAuditLog, type AuditQuery } from '../api/audit';
import { usersApi } from '../api/users';
import { zonedDayKey } from '../lib/due-date';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { TaskKey } from '../components/TaskKey';
import { auditActionWords, auditModuleWords } from '../lib/audit-words';
import { TOUCH_TALL } from '../lib/touch';
import { msg, plural, t } from '../lib/i18n';
import { dateTimeTextL, dayText } from '../lib/i18n/day-words-l10n';

/** How the Entity column names what an entry is about (go-live). */
const ENTITY_KIND = { user: msg('Person'), project: msg('Project'), meeting: msg('Meeting') } as const;

/** Entries per page ("Load older entries" fetches the next page before the oldest one shown). */
export const AUDIT_PAGE_SIZE = 100;

/** Colour an audit action by its verb: create=green, update=blue, delete=red. */
function actionTone(action: string): BadgeTone {
  const verb = action.split('.').pop() ?? action;
  if (/create|add|grant|login|activate/i.test(verb)) return 'success';
  if (/delete|remove|revoke|deactivate|lock/i.test(verb)) return 'danger';
  if (/update|change|edit|move|assign/i.test(verb)) return 'info';
  return 'neutral';
}

/** Field names whose values are never shown, even in an admin log. */
const SENSITIVE_FIELD = /password|hash|secret|token|api[-_]?key|otp|credential/i;
const MAX_CHANGE_LINES = 4;

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const MASK = '••••';
/** Details inside a value: this many of its fields are named. */
const MAX_DETAILS = 3;

/** A value in a line: a time in the company's time zone, a whole day as a date, details as "field: value". */
function short(v: unknown, timeZone: string, inside = false): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'string') {
    if (/^\d{4}-\d{2}-\d{2}T00:00:00(\.000)?Z$/.test(v)) return dayText(v.slice(0, 10)) || v;
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(v)) return dateTimeTextL(v, timeZone) || v;
    return v.length > 40 ? `${v.slice(0, 39)}…` : v;
  }
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.every((x) => typeof x === 'string' || typeof x === 'number') && v.length <= 4 ? v.join(', ') || '—' : plural(v.length, { one: '{count} item', other: '{count} items' });
  const fields = Object.entries(v as Record<string, unknown>);
  if (fields.length === 0) return '—';
  if (inside) return plural(fields.length, { one: '{count} item', other: '{count} items' });
  return `${fields.slice(0, MAX_DETAILS).map(([k, x]) => `${k}: ${SENSITIVE_FIELD.test(k) ? MASK : short(x, timeZone, true)}`).join(', ')}${fields.length > MAX_DETAILS ? ', …' : ''}`;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A short, human summary of what an entry changed: "status: ACTIVE → SUSPENDED". Secrets are masked. */
export function summarizeChange(oldValue: unknown, newValue: unknown, timeZone = 'UTC'): string[] {
  const lines: string[] = [];
  const show = (key: string, v: unknown) => (SENSITIVE_FIELD.test(key) ? MASK : short(v, timeZone));
  if (isRecord(oldValue) || isRecord(newValue)) {
    const before = isRecord(oldValue) ? oldValue : {};
    const after = isRecord(newValue) ? newValue : {};
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    for (const k of keys) {
      if (same(before[k], after[k])) continue;
      if (!isRecord(oldValue)) lines.push(`${k}: ${show(k, after[k])}`);
      else if (!isRecord(newValue)) lines.push(t('{field} was {value}', { field: k, value: show(k, before[k]) }));
      else if (isRecord(before[k]) && isRecord(after[k]) && !SENSITIVE_FIELD.test(k)) {
        // Details on both sides: only the ones that changed.
        const was = before[k];
        const now = after[k];
        for (const d of new Set([...Object.keys(was), ...Object.keys(now)])) if (!same(was[d], now[d])) lines.push(`${k} › ${d}: ${show(d, was[d])} → ${show(d, now[d])}`);
      } else lines.push(`${k}: ${show(k, before[k])} → ${show(k, after[k])}`);
    }
  } else if (!same(oldValue, newValue) && (oldValue !== undefined || newValue !== undefined)) {
    if (oldValue === undefined || oldValue === null) lines.push(short(newValue, timeZone));
    else lines.push(`${short(oldValue, timeZone)} → ${short(newValue, timeZone)}`);
  }
  if (lines.length > MAX_CHANGE_LINES) {
    const extra = lines.length - (MAX_CHANGE_LINES - 1);
    return [...lines.slice(0, MAX_CHANGE_LINES - 1), t('+{count} more', { count: extra })];
  }
  return lines;
}

interface Filters {
  module: string;
  userId: string;
  from: string;
  to: string;
}
const NO_FILTERS: Filters = { module: '', userId: '', from: '', to: '' };

export function AuditPage() {
  const timeZone = useCompanyTimeZone();
  // What the filter boxes show. A date box may hold an unfinished date while it is typed.
  const [boxes, setFilters] = useState<Filters>(NO_FILTERS);
  const filtersActive = Object.values(boxes).some(Boolean);
  const backwards = isBackwards(boxes.from, boxes.to);
  // What is asked of the server: only whole dates count, and never a range that ends before it starts.
  const from = isWholeDate(boxes.from) ? boxes.from : '';
  const to = isWholeDate(boxes.to) ? boxes.to : '';
  const filters = useMemo<Filters>(() => ({ module: boxes.module, userId: boxes.userId, from, to }), [boxes.module, boxes.userId, from, to]);

  const q = useInfiniteQuery({
    queryKey: ['audit', filters],
    enabled: !backwards,
    queryFn: ({ pageParam }) => {
      const query: AuditQuery = { limit: AUDIT_PAGE_SIZE, before: pageParam, ...filters };
      return auditApi(apiClient).list(query);
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage: ApiAuditLog[], allPages: ApiAuditLog[][]) => {
      if (!Array.isArray(lastPage) || lastPage.length < AUDIT_PAGE_SIZE) return undefined;
      // Stop if the server returned nothing new (e.g. it doesn't support paging yet).
      const seen = new Set(allPages.slice(0, -1).flat().map((r) => r.id));
      if (lastPage.every((r) => seen.has(r.id))) return undefined;
      return lastPage.reduce((oldest, r) => (r.createdAt < oldest ? r.createdAt : oldest), lastPage[0]!.createdAt);
    },
  });
  // Every module the log holds (the filter offers them all); without it, the modules seen so far.
  const modulesQ = useQuery({ queryKey: ['audit', 'modules'], queryFn: () => auditApi(apiClient).modules(), retry: false });
  const dirQ = useQuery({ queryKey: ['directory'], queryFn: () => usersApi(apiClient).directory() });
  const directory = Array.isArray(dirQ.data) ? dirQ.data : [];
  // Someone not in the directory (a deleted account, a client) gets the name the server sends; never a raw id.
  const nameOf = (userId: string | null, userName?: string | null): string => {
    if (!userId) return t('System');
    const u = directory.find((d) => d.id === userId);
    if (u) return `${u.firstName} ${u.lastName}`.trim() || u.username;
    return userName?.trim() || t('Removed account');
  };

  const allRows = useMemo(() => {
    const seen = new Set<string>();
    const out: ApiAuditLog[] = [];
    for (const page of q.data?.pages ?? []) {
      for (const r of Array.isArray(page) ? page : []) {
        if (seen.has(r.id)) continue;
        seen.add(r.id);
        out.push(r);
      }
    }
    return out;
  }, [q.data]);

  // Also filter what's loaded, so the filters work even before the server applies them.
  const rows = allRows.filter((r) => {
    if (filters.module && r.module !== filters.module) return false;
    if (filters.userId && r.userId !== filters.userId) return false;
    if (filters.from || filters.to) {
      const d = new Date(r.createdAt);
      if (Number.isNaN(d.getTime())) return false;
      const day = zonedDayKey(d, timeZone);
      if (filters.from && day < filters.from) return false;
      if (filters.to && day > filters.to) return false;
    }
    return true;
  });

  // Every module seen since the page opened. Once a module is chosen the server sends only that
  // one, so building the list from the rows on screen made the other choices disappear.
  const [knownModules, setKnownModules] = useState<string[]>([]);
  useEffect(() => {
    setKnownModules((known) => {
      const next = new Set(known);
      for (const r of allRows) if (r.module) next.add(r.module);
      return next.size === known.length ? known : [...next].sort();
    });
  }, [allRows]);
  const logModules = modulesQ.data;
  const moduleOptions = useMemo(() => {
    const mods = new Set(knownModules);
    // The whole log's modules, also those only in entries not loaded yet.
    if (Array.isArray(logModules)) for (const m of logModules) if (typeof m === 'string' && m) mods.add(m);
    if (filters.module) mods.add(filters.module);
    return [{ value: '', label: t('All modules') }, ...[...mods].sort().map((m) => ({ value: m, label: auditModuleWords(m) }))];
  }, [knownModules, logModules, filters.module]);
  const userOptions = [
    { value: '', label: t('Anyone') },
    ...directory.map((u) => ({ value: u.id, label: `${u.firstName} ${u.lastName}`.trim() || u.username, hint: `@${u.username}` })),
  ];
  // "15 Jun 2026, 16:00" in the company zone (day before month, 24-hour).
  const when = (iso: string) => dateTimeTextL(iso, timeZone) || '—';
  const set = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));

  return (
    <div>
      <PageHeader eyebrow={t('Admin')} title={t('Audit Logs')} subtitle={t('Security-relevant events across the workspace — who did what, from where, and what changed.')} />

      {/* On a phone two to a row (module and person, from and to); one wrapping line from sm up. */}
      <div className="card mb-4 grid grid-cols-2 items-end gap-2 p-2.5 sm:flex sm:flex-wrap">
        <span className="col-span-2 self-center px-1 text-xs font-semibold uppercase tracking-wide text-ink-2">{t('Filter')}</span>
        <div className="min-w-0 sm:w-44"><SearchableSelect ariaLabel={t('Filter by module')} value={boxes.module} onChange={(v) => set({ module: v })} options={moduleOptions} /></div>
        <div className="min-w-0 sm:w-48"><SearchableSelect ariaLabel={t('Filter by user')} value={boxes.userId} onChange={(v) => set({ userId: v })} options={userOptions} /></div>
        <label className="flex min-w-0 flex-col gap-0.5 text-[11px] text-ink-2">
          {t('From')}<input type="date" aria-label={t('From date')} value={boxes.from} max={to || undefined} aria-invalid={backwards || undefined} onChange={(e) => set({ from: e.target.value })} className={`w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-xs text-ink outline-none focus:border-brand sm:w-auto ${TOUCH_TALL}`} />
        </label>
        <label className="flex min-w-0 flex-col gap-0.5 text-[11px] text-ink-2">
          {t('To')}<input type="date" aria-label={t('To date')} value={boxes.to} min={from || undefined} aria-invalid={backwards || undefined} onChange={(e) => set({ to: e.target.value })} className={`w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-xs text-ink outline-none focus:border-brand sm:w-auto ${TOUCH_TALL}`} />
        </label>
        {filtersActive ? (
          <button type="button" onClick={() => setFilters(NO_FILTERS)} className="col-span-2 self-center justify-self-start rounded-lg px-2 py-1 text-xs font-medium text-ink-2 transition-colors hover:bg-ground hover:text-ink">{t('Clear')}</button>
        ) : null}
      </div>

      <div className="card table-scroll overflow-x-auto" tabIndex={0} role="region" aria-label={t('Audit log entries')}>
        {backwards ? (
          <p role="alert" className="p-4 text-sm text-danger">{t('The start date must be on or before the end date.')}</p>
        ) : q.isLoading ? (
          <p className="p-4 text-ink-2">{t('Loading…')}</p>
        ) : q.isError ? (
          <p role="alert" className="p-4 text-danger">
            {t('Couldn’t load the audit log.')}{' '}
            <button type="button" onClick={() => void q.refetch()} className="font-semibold underline">{t('Retry')}</button>
          </p>
        ) : rows.length === 0 ? (
          <EmptyState
            bare
            title={filtersActive ? t('No entries match these filters') : t('No audit entries yet')}
            description={filtersActive ? t('Try a wider date range or clear the filters.') : t('Security-relevant actions across the workspace will be logged here.')}
          />
        ) : (
          // Go-live: fits a 1280px window (actions in words that wrap, names instead of ids); only below
          // 44rem (a phone) does the table scroll sideways in the region above instead of squeezing "Changes".
          <table className="w-full min-w-[44rem] text-sm">
            <thead>
              <tr className="border-b border-line text-start text-xs uppercase tracking-wide text-ink-2">
                <th className="p-3 text-start">{t('When')}</th>
                <th className="p-3 text-start">{t('Who')}</th>
                <th className="p-3 text-start">{t('Action')}</th>
                <th className="p-3 text-start">{t('Module')}</th>
                <th className="p-3 text-start">{t('Entity')}</th>
                <th className="p-3 text-start">{t('Changes')}</th>
                <th className="p-3 text-start">{t('IP address')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => {
                const changes = summarizeChange(a.oldValue, a.newValue, timeZone);
                return (
                  <tr key={a.id} className="border-b border-line align-top last:border-0">
                    <td className="whitespace-nowrap p-3 text-ink-2">{a.createdAt ? when(a.createdAt) : '—'}</td>
                    {/* Sign in as (12 Dec 2026): "Admin X as User Y" — the administrator, then the person they were signed in as. */}
                    <td dir="auto" className="p-3 font-medium text-ink">
                      {a.actedById ? (
                        <span data-acted-by>
                          {nameOf(a.actedById, a.actedByName)} <span className="font-normal text-ink-2">{t('as')}</span> {nameOf(a.userId, a.userName)}
                        </span>
                      ) : (
                        nameOf(a.userId, a.userName)
                      )}
                    </td>
                    <td className="w-44 p-3" title={a.action}>
                      <Badge tone={actionTone(a.action)} dot className="whitespace-normal break-words text-start normal-case leading-snug tracking-normal">{auditActionWords(a.action)}</Badge>
                    </td>
                    <td dir="auto" className="p-3 text-ink-2">{auditModuleWords(a.module)}</td>
                    {/* 1.22.3: a task's entries name it by its number now (the chip) and its title. */}
                    {a.task ? (
                      <td className="p-3 text-xs text-ink-2">
                        <span className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                          <TaskKey value={a.task.key} />
                          <bdi className="break-words">{a.task.title}</bdi>
                        </span>
                      </td>
                    ) : a.entity ? (
                      <td className="p-3 text-xs text-ink-2">
                        <span className="block text-[11px] uppercase tracking-wide text-ink-3">{ENTITY_KIND[a.entity.kind] ? t(ENTITY_KIND[a.entity.kind]) : ''}</span>
                        <bdi className="break-words font-medium text-ink">{a.entity.name}</bdi>
                      </td>
                    ) : (
                      <td className="p-3 font-mono text-xs text-ink-2 [overflow-wrap:anywhere]">{a.entityId ?? '—'}</td>
                    )}
                    <td className="p-3 text-xs text-ink-2">
                      {changes.length === 0 ? '—' : (
                        <ul className="flex flex-col gap-0.5">
                          {changes.map((c, i) => <li key={i} dir="auto" className="break-words">{c}</li>)}
                        </ul>
                      )}
                    </td>
                    <td className="p-3 font-mono text-xs text-ink-2 [overflow-wrap:anywhere]"><bdi>{a.ip || '—'}</bdi></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* How many are shown (and Load more) once there is something; the empty state says enough. */}
      {!q.isLoading && !q.isError && rows.length > 0 ? (
        <div className="mt-3 flex items-center justify-center gap-3 text-xs text-ink-3">
          <span>{plural(rows.length, { one: '{count} entry shown', other: '{count} entries shown' })}</span>
          {q.hasNextPage ? (
            <button
              type="button"
              onClick={() => void q.fetchNextPage()}
              disabled={q.isFetchingNextPage}
              className="rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-brand hover:text-brand disabled:opacity-60"
            >
              {q.isFetchingNextPage ? t('Loading…') : t('Load older entries')}
            </button>
          ) : null}
          {q.isFetchNextPageError ? <span role="alert" className="text-danger">{t('Couldn’t load older entries.')}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
