import { lazy, Suspense, useId, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { companiesApi } from '../../api/companies';
import { COMPANIES_KEY } from '../company/company-admin';
import { projectsApi } from '../../api/projects';
import { roomsApi, ROOMS_KEY, type RoomBookingStatusKey, type RoomReportKind } from '../../api/rooms';
import { usersApi } from '../../api/users';
import { downloadBlob, fileNameOf } from '../../lib/download';
import { shiftDayKey, todayKey } from '../../lib/due-date';
import { useCompanyTimeZone } from '../../lib/useCompanyTimeZone';
import { Button } from '../ui/Button';
import { fieldClass } from '../ui/Field';
import { LoadError } from '../ui/LoadError';
import { msg, t } from '../../lib/i18n';
import { intlLocale } from '../../lib/i18n/format';

// 1.34.0: the summaries and charts, and a booking's history — their own chunk, loaded with the bookings list.
const RoomBookingInsights = lazy(() => import('./RoomBookingInsights'));
const RoomBookingHistoryPanel = lazy(() => import('./RoomBookingHistoryPanel'));
// Room AI (16 Dec 2026): last month's room use in a few sentences (its own chunk).
const RoomInsightsCard = lazy(() => import('./RoomInsightsPanel').then((m) => ({ default: m.RoomInsightsCard })));

const KINDS: Array<[RoomReportKind, string]> = [
  ['usage', msg('Room usage')],
  ['no-shows', msg('No-shows and releases')],
  ['bookings', msg('Bookings list')],
  ['tablets', msg('Door screen health')],
];

/** Owner, 4 Dec 2026: the bookings record's Status filter, in the words the record uses. */
const STATUSES: Array<[RoomBookingStatusKey, string]> = [
  ['CONFIRMED', msg('Booked')],
  ['CHECKED_IN', msg('Checked in')],
  ['RELEASED', msg('Released (no check-in)')],
  ['ENDED_EARLY', msg('Ended early')],
  ['CANCELLED', msg('Cancelled')],
  ['DECLINED', msg('Declined')],
  ['PENDING', msg('Waiting for approval')],
  ['CLASH', msg('No room (taken)')],
];

/**
 * 1.28 Meeting rooms stage 1b: Reports › Meeting rooms — room usage, no-shows and releases, every booking, and
 * the door screens' health; on screen, as a PDF or in Excel, for a period and (optionally) one building.
 * Owner, 4 Dec 2026: the bookings list is the full record — also by room, person and status, with its totals
 * above; its wide table scrolls sideways on its own, never the page.
 * Reports date range (owner, 16 Dec 2026): on the Reports page the page's one period (`range`) drives it — no date
 * boxes of its own then.
 */
export function RoomReportsSection({ range }: { range?: { from: string; to: string } } = {}) {
  const id = useId();
  const tz = useCompanyTimeZone();
  const api = roomsApi(apiClient);
  const [kind, setKind] = useState<RoomReportKind>('usage');
  const [ownTo, setTo] = useState(() => todayKey(tz));
  const [ownFrom, setFrom] = useState(() => shiftDayKey(todayKey(tz), -29));
  const from = range?.from ?? ownFrom;
  const to = range?.to ?? ownTo;
  const [buildingId, setBuildingId] = useState('');
  const [roomId, setRoomId] = useState('');
  const [personId, setPersonId] = useState('');
  const [status, setStatus] = useState<RoomBookingStatusKey | ''>('');
  const [companyId, setCompanyId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [historyOf, setHistoryOf] = useState<string | null>(null);
  const [busy, setBusy] = useState<'pdf' | 'xlsx' | null>(null);
  const [failed, setFailed] = useState(false);
  // Opened on demand: the task reports above load first, the rooms' only when asked for.
  const [open, setOpen] = useState(false);
  const buildings = useQuery({
    queryKey: [...ROOMS_KEY, 'admin', 'buildings'],
    queryFn: () => api.admin.buildings(),
    enabled: open,
  });
  const record = kind === 'bookings';
  const roomList = useQuery({
    queryKey: [...ROOMS_KEY, 'admin', 'rooms', true],
    queryFn: () => api.admin.rooms(true),
    enabled: open && kind !== 'tablets',
  });
  const people = useQuery({
    queryKey: ['directory'],
    queryFn: () => usersApi(apiClient).directory(),
    staleTime: 60_000,
    enabled: open && record,
  });
  // 1.34.0: who a booking is for — a company, and a project (of that company when one is picked).
  const companies = useQuery({ queryKey: COMPANIES_KEY, queryFn: () => companiesApi(apiClient).list(), enabled: open && record });
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => projectsApi(apiClient).list(), enabled: open && record });
  // (The lists are shared with other pages' caches: anything without a name is left out.)
  const byName = (x: { name?: string | null }, y: { name?: string | null }) => (x.name ?? '').localeCompare(y.name ?? '', intlLocale());
  const companiesShown = (Array.isArray(companies.data) ? companies.data : []).filter((c) => !!c?.name).sort(byName);
  const projectsShown = (Array.isArray(projects.data) ? projects.data : [])
    .filter((p) => !!p?.name && (!companyId || p.mainCompanyId === companyId || (p.companies ?? []).some((c) => c.id === companyId)))
    .sort(byName);
  const roomsShown = (Array.isArray(roomList.data) ? roomList.data : []).filter((x) => !buildingId || x.buildingId === buildingId).sort((a, b) => a.name.localeCompare(b.name, intlLocale()));
  const peopleShown = (Array.isArray(people.data) ? people.data : [])
    .map((u) => ({
      id: u.id,
      name: `${u.firstName} ${u.lastName}`.trim() || u.username,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, intlLocale()));
  const q = {
    from,
    to,
    buildingId: buildingId || null,
    roomId: kind !== 'tablets' ? roomId || null : null,
    personId: record ? personId || null : null,
    status: record ? status || null : null,
    companyId: record ? companyId || null : null,
    projectId: record ? projectId || null : null,
  };
  const report = useQuery({
    queryKey: [...ROOMS_KEY, 'report', kind, q],
    queryFn: () => api.admin.report(kind, q),
    placeholderData: keepPreviousData,
    enabled: open && from <= to,
  });
  // 1.34.1 (review 7 Dec 2026, row 67 item 6): a From day typed after the To day (the date box's max doesn't stop
  // typing) stopped the report but left the last period's table on screen, and the export failed. Now it says so,
  // shows no table and offers no export until the days are put right. (The door screens report has no period.)
  const badRange = kind !== 'tablets' && from > to;
  async function download(format: 'pdf' | 'xlsx') {
    if (badRange) return;
    setBusy(format);
    setFailed(false);
    try {
      const blob = await api.admin.reportFile(kind, format, q);
      downloadBlob(fileNameOf(blob) ?? `${kind}-${from}-to-${to}.${format}`, blob);
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  }
  const r = report.data && Array.isArray(report.data.rows) ? report.data : undefined;
  if (!open) {
    return (
      <section className="card card-pad mt-4 flex flex-wrap items-center justify-between gap-2" aria-labelledby={`${id}-h`}>
        <div>
          <h2 id={`${id}-h`} className="eyebrow">
            {t('Meeting rooms')}</h2>
          <p className="text-sm text-ink-2">{t('Room usage, no-shows and releases, every booking, and door screen health.')}</p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
          {t('Show room reports')}</Button>
      </section>
    );
  }
  return (
    <>
      <div className="mt-4">
        <Suspense fallback={null}>
          <RoomInsightsCard />
        </Suspense>
      </div>
      <section className="card card-pad mt-4 min-w-0" aria-labelledby={`${id}-h`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id={`${id}-h`} className="eyebrow">
          {t('Meeting rooms')}</h2>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => void download('pdf')} loading={busy === 'pdf'} disabled={busy !== null || badRange}>
            {t('PDF')}</Button>
          <Button size="sm" variant="secondary" onClick={() => void download('xlsx')} loading={busy === 'xlsx'} disabled={busy !== null || badRange}>
            {t('Excel')}</Button>
        </div>
      </div>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium text-ink">
          {t('Report')}<select value={kind} onChange={(e) => setKind(e.target.value as RoomReportKind)} className={fieldClass(false)}>
            {KINDS.map(([k, label]) => (
              <option key={k} value={k}>
                {t(label)}
              </option>
            ))}
          </select>
        </label>
        {kind !== 'tablets' && !range ? (
          <>
            <label className="flex flex-col gap-1 text-sm font-medium text-ink">
              {t('From')}<input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className={fieldClass(false)} />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-ink">
              {t('To')}<input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} className={fieldClass(false)} />
            </label>
          </>
        ) : null}
        <label className="flex flex-col gap-1 text-sm font-medium text-ink">
          {t('Building')}<select
            value={buildingId}
            onChange={(e) => {
              setBuildingId(e.target.value);
              setRoomId('');
            }}
            className={fieldClass(false)}
          >
            <option value="">{t('All buildings')}</option>
            {(Array.isArray(buildings.data) ? buildings.data : []).map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        {kind !== 'tablets' ? (
          <label className="flex flex-col gap-1 text-sm font-medium text-ink">
            {t('Room')}<select value={roomId} onChange={(e) => setRoomId(e.target.value)} className={fieldClass(false)}>
              <option value="">{t('All rooms')}</option>
              {roomsShown.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.archived ? t('{name} (archived)', { name: x.name }) : x.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {record ? (
          <>
            <label className="flex flex-col gap-1 text-sm font-medium text-ink">
              {t('Person')}<select value={personId} onChange={(e) => setPersonId(e.target.value)} className={fieldClass(false)}>
                <option value="">{t('Everyone')}</option>
                {peopleShown.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-ink">
              {t('Status')}<select value={status} onChange={(e) => setStatus(e.target.value as RoomBookingStatusKey | '')} className={fieldClass(false)}>
                <option value="">{t('All statuses')}</option>
                {STATUSES.map(([k, label]) => (
                  <option key={k} value={k}>
                    {t(label)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-ink">
              {t('Company')}<select
                value={companyId}
                onChange={(e) => {
                  setCompanyId(e.target.value);
                  setProjectId('');
                }}
                className={fieldClass(false)}
              >
                <option value="">{t('All companies')}</option>
                {companiesShown.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-ink">
              {t('Project')}<select value={projectId} onChange={(e) => setProjectId(e.target.value)} className={fieldClass(false)}>
                <option value="">{t('All projects')}</option>
                {projectsShown.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : null}
      </div>
      {record ? <p className="mb-3 text-xs text-ink-3">{t('Person: bookings they organized or booked for someone else. Pick a booking to see its history.')}</p> : null}
      {failed ? (
        <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {t('Couldn’t export the report. Please try again.')}</p>
      ) : null}
      {badRange ? (
        <p role="alert" className="text-sm text-danger">
          {t('The From day is after the To day. Pick a From day on or before the To day.')}</p>
      ) : report.isError ? (
        <LoadError what={t('the room report')} onRetry={() => void report.refetch()} />
      ) : !r ? (
        <p className="text-sm text-ink-2">{t('Loading…')}</p>
      ) : (
        <>
          {r.summary?.length ? (
            <ul aria-label={t('Totals')} className="mb-3 flex flex-wrap gap-x-5 gap-y-1 rounded-lg bg-ground/60 px-3 py-2 text-sm">
              {r.summary.map((x) => (
                <li key={x.label} className="min-w-0">
                  <span className="text-ink-2">{x.label}</span> <span className="font-semibold text-ink">{x.value}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {record && r.insights && r.rows.length ? (
            <Suspense fallback={<p className="mb-3 text-sm text-ink-2">{t('Loading the charts…')}</p>}>
              <RoomBookingInsights insights={r.insights} />
            </Suspense>
          ) : null}
          {!r.rows.length ? (
            <p className="text-sm text-ink-2">{t('Nothing for this period.')}</p>
          ) : (
            <div className="max-w-full table-scroll overflow-x-auto" tabIndex={0} aria-label={r.title}>
              <table className="w-full text-sm" aria-label={r.title}>
                <thead>
                  <tr className="border-b border-line text-start text-xs text-ink-2">
                    {r.columns.map((c) => (
                      <th key={c.key} scope="col" className={`p-2 align-bottom font-semibold ${record ? 'min-w-[6rem]' : ''} ${c.kind && c.kind !== 'text' ? 'text-end' : ''}`}>
                        {c.header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {r.rows.map((row, i) => {
                    // 1.34.0: a booking opens its history (the whole row by pointer; its title is the button).
                    const bookingId = record && typeof row.id === 'string' ? row.id : null;
                    return (
                      <tr
                        key={bookingId ?? i}
                        className={`border-b border-line/60 last:border-0 ${bookingId ? 'cursor-pointer hover:bg-ground/60' : ''}`}
                        onClick={bookingId ? () => setHistoryOf(bookingId) : undefined}
                      >
                        {r.columns.map((c) => {
                          const text = row[c.key] == null || row[c.key] === '' ? '—' : c.kind === 'percent' ? `${row[c.key]}%` : String(row[c.key]);
                          return (
                            <td
                              key={c.key}
                              dir={c.kind && c.kind !== 'text' ? undefined : 'auto'}
                              className={`p-2 align-top ${record && (c.key === 'title' || c.key === 'declineReason' || c.key === 'notes') ? 'min-w-[12rem]' : ''} ${c.kind && c.kind !== 'text' ? 'text-end tabular-nums' : ''}`}
                            >
                              {bookingId && c.key === 'title' ? (
                                <button
                                  type="button"
                                  className="text-start font-medium text-brand underline-offset-2 hover:underline focus-visible:underline"
                                  aria-label={t('{title}: history', { title: text })}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setHistoryOf(bookingId);
                                  }}
                                >
                                  {text}
                                </button>
                              ) : (
                                text
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {historyOf ? (
        <Suspense fallback={null}>
          <RoomBookingHistoryPanel bookingId={historyOf} onClose={() => setHistoryOf(null)} />
        </Suspense>
      ) : null}
    </section>
    </>
  );
}
