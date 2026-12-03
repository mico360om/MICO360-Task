import { useId, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { roomsApi, ROOMS_KEY, type RoomReportKind } from '../../api/rooms';
import { downloadBlob, fileNameOf } from '../../lib/download';
import { shiftDayKey, todayKey } from '../../lib/due-date';
import { useCompanyTimeZone } from '../../lib/useCompanyTimeZone';
import { Button } from '../ui/Button';
import { fieldClass } from '../ui/Field';
import { LoadError } from '../ui/LoadError';

const KINDS: Array<[RoomReportKind, string]> = [
  ['usage', 'Room usage'],
  ['no-shows', 'No-shows and releases'],
  ['bookings', 'Bookings list'],
  ['tablets', 'Door screen health'],
];

/**
 * 1.28 Meeting rooms stage 1b: Reports › Meeting rooms — room usage, no-shows and releases, every booking, and
 * the door screens' health; on screen, as a PDF or in Excel, for a period and (optionally) one building.
 */
export function RoomReportsSection() {
  const id = useId();
  const tz = useCompanyTimeZone();
  const api = roomsApi(apiClient);
  const [kind, setKind] = useState<RoomReportKind>('usage');
  const [to, setTo] = useState(() => todayKey(tz));
  const [from, setFrom] = useState(() => shiftDayKey(todayKey(tz), -29));
  const [buildingId, setBuildingId] = useState('');
  const [busy, setBusy] = useState<'pdf' | 'xlsx' | null>(null);
  const [failed, setFailed] = useState(false);
  // Opened on demand: the task reports above load first, the rooms' only when asked for.
  const [open, setOpen] = useState(false);
  const buildings = useQuery({ queryKey: [...ROOMS_KEY, 'admin', 'buildings'], queryFn: () => api.admin.buildings(), enabled: open });
  const q = { from, to, buildingId: buildingId || null };
  const report = useQuery({ queryKey: [...ROOMS_KEY, 'report', kind, q], queryFn: () => api.admin.report(kind, q), placeholderData: keepPreviousData, enabled: open && from <= to });
  async function download(format: 'pdf' | 'xlsx') {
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
            Meeting rooms
          </h2>
          <p className="text-sm text-ink-2">Room usage, no-shows and releases, every booking, and door screen health.</p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
          Show room reports
        </Button>
      </section>
    );
  }
  return (
    <section className="card card-pad mt-4" aria-labelledby={`${id}-h`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id={`${id}-h`} className="eyebrow">
          Meeting rooms
        </h2>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => void download('pdf')} loading={busy === 'pdf'} disabled={busy !== null}>
            PDF
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void download('xlsx')} loading={busy === 'xlsx'} disabled={busy !== null}>
            Excel
          </Button>
        </div>
      </div>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium text-ink">
          Report
          <select value={kind} onChange={(e) => setKind(e.target.value as RoomReportKind)} className={fieldClass(false)}>
            {KINDS.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {kind !== 'tablets' ? (
          <>
            <label className="flex flex-col gap-1 text-sm font-medium text-ink">
              From
              <input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className={fieldClass(false)} />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-ink">
              To
              <input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} className={fieldClass(false)} />
            </label>
          </>
        ) : null}
        <label className="flex flex-col gap-1 text-sm font-medium text-ink">
          Building
          <select value={buildingId} onChange={(e) => setBuildingId(e.target.value)} className={fieldClass(false)}>
            <option value="">All buildings</option>
            {(Array.isArray(buildings.data) ? buildings.data : []).map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {failed ? (
        <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          Couldn’t export the report. Please try again.
        </p>
      ) : null}
      {report.isError ? (
        <LoadError what="the room report" onRetry={() => void report.refetch()} />
      ) : !r ? (
        <p className="text-sm text-ink-2">Loading…</p>
      ) : !r.rows.length ? (
        <p className="text-sm text-ink-2">Nothing for this period.</p>
      ) : (
        <div className="overflow-x-auto" tabIndex={0} aria-label={r.title}>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-ink-2">
                {r.columns.map((c) => (
                  <th key={c.key} scope="col" className={`p-2 font-semibold ${c.kind && c.kind !== 'text' ? 'text-right' : ''}`}>
                    {c.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {r.rows.map((row, i) => (
                <tr key={i} className="border-b border-line/60 last:border-0">
                  {r.columns.map((c) => (
                    <td key={c.key} className={`p-2 ${c.kind && c.kind !== 'text' ? 'text-right tabular-nums' : ''}`}>
                      {row[c.key] == null || row[c.key] === '' ? '—' : c.kind === 'percent' ? `${row[c.key]}%` : String(row[c.key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
