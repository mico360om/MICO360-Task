import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { roomsApi, ROOMS_KEY, type PendingBooking } from '../api/rooms';
import { problemText } from '../components/company/company-admin';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadError } from '../components/ui/LoadError';
import { PageHeader } from '../components/ui/PageHeader';
import { RoomFormDialog } from '../components/rooms/RoomFormDialog';

const APPROVALS_KEY = [...ROOMS_KEY, 'approvals'] as const;
const when = (b: PendingBooking) => {
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: b.timeZone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(b.startAt));
  const t = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: b.timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso));
  return `${day}, ${t(b.startAt)} – ${t(b.endAt)}`;
};

/**
 * 1.28 Meeting rooms stage 1b: Admin › Room approvals — bookings of rooms that need an administrator's approval.
 * Approve, or decline with a reason; the organizer is told by bell and email. A booking still waiting at its start
 * time is declined by itself. A waiting booking holds the room.
 */
export function RoomApprovalsPage() {
  const qc = useQueryClient();
  const api = roomsApi(apiClient);
  const list = useQuery({ queryKey: APPROVALS_KEY, queryFn: () => api.admin.approvals() });
  const [declining, setDeclining] = useState<string[] | null>(null);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  // A decision changes the room's hold and the linked meeting's "Pending approval" notice.
  const done = () => {
    void qc.invalidateQueries({ queryKey: ROOMS_KEY });
    void qc.invalidateQueries({ queryKey: ['meetings'] });
    void qc.invalidateQueries({ queryKey: ['meeting'] });
  };
  const decide = useMutation({
    mutationFn: (input: { ids: string[]; decision: 'approve' | 'decline'; reason?: string }) => api.admin.decide(input),
    onSuccess: () => {
      setDeclining(null);
      setReason('');
      done();
    },
  });
  const rows = list.data ?? [];
  return (
    <div className="w-full">
      <PageHeader
        title="Room approvals"
        subtitle="Bookings of rooms that need an administrator’s approval. A waiting booking holds the room; one still waiting at its start is declined."
        actions={rows.length > 1 ? <Button onClick={() => decide.mutate({ ids: rows.map((r) => r.id), decision: 'approve' })} loading={decide.isPending && !declining}>Approve all {rows.length}</Button> : undefined}
      />
      {decide.isError && !declining ? (
        <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {problemText(decide.error, 'Couldn’t save the decision. Please try again.')}
        </p>
      ) : null}
      {list.isError ? (
        <LoadError what="the bookings waiting for approval" onRetry={() => void list.refetch()} />
      ) : list.isLoading ? (
        <p className="text-sm text-ink-2">Loading…</p>
      ) : !rows.length ? (
        <EmptyState title="Nothing waiting" description="Bookings of rooms that need approval appear here." />
      ) : (
        <div className="card overflow-hidden">
          <div aria-hidden="true" className="hidden border-b border-line bg-surface-2 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-ink-3 lg:grid lg:grid-cols-[minmax(0,2.2fr)_minmax(0,1.4fr)_minmax(0,1.4fr)_minmax(0,1fr)_auto] lg:gap-x-6">
            <span>Booking</span>
            <span>Room</span>
            <span>When</span>
            <span>Organizer</span>
            <span className="w-[10.5rem]" />
          </div>
          <ul className="divide-y divide-line">
            {rows.map((b) => (
              <li
                key={b.id}
                aria-label={`${b.title}, ${b.roomLabel}`}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4 lg:grid lg:grid-cols-[minmax(0,2.2fr)_minmax(0,1.4fr)_minmax(0,1.4fr)_minmax(0,1fr)_auto] lg:gap-x-6"
              >
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold text-ink">
                    {b.meetingId ? (
                      <Link to={`/meetings/${b.meetingId}`} className="hover:underline [overflow-wrap:anywhere]">
                        {b.title}
                      </Link>
                    ) : (
                      <span className="[overflow-wrap:anywhere]">{b.title}</span>
                    )}
                    {b.repeating ? <Badge tone="neutral">Repeating</Badge> : null}
                  </p>
                  <p className="text-sm text-ink-2 lg:hidden">
                    {b.roomLabel} · {when(b)} · {b.organizerName}
                  </p>
                </div>
                <p className="hidden min-w-0 text-sm text-ink [overflow-wrap:anywhere] lg:block">{b.roomLabel}</p>
                <p className="hidden min-w-0 text-sm text-ink-2 lg:block">{when(b)}</p>
                <p className="hidden min-w-0 text-sm text-ink-2 [overflow-wrap:anywhere] lg:block">{b.organizerName}</p>
                <div className="flex gap-2 lg:w-[10.5rem] lg:justify-end">
                  <Button size="sm" onClick={() => decide.mutate({ ids: [b.id], decision: 'approve' })} disabled={decide.isPending} aria-label={`Approve ${b.title} on ${when(b)}`}>
                    Approve
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => { setDeclining([b.id]); setProblem(null); }} disabled={decide.isPending} aria-label={`Decline ${b.title} on ${when(b)}`}>
                    Decline
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {declining ? (
        <RoomFormDialog
          title="Decline the booking"
          saving={decide.isPending}
          saveLabel="Decline"
          error={problem ?? (decide.isError ? problemText(decide.error, 'Couldn’t decline the booking.') : null)}
          onClose={() => {
            setDeclining(null);
            decide.reset();
          }}
          onSubmit={() => {
            if (reason.trim().length < 3) return setProblem('Say why the booking is declined.');
            setProblem(null);
            decide.mutate({ ids: declining, decision: 'decline', reason: reason.trim() });
          }}
        >
          <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
            Reason (the organizer sees it)
            <textarea value={reason} maxLength={300} rows={3} onChange={(e) => setReason(e.target.value)} className="rounded-lg border border-line bg-surface px-3 py-2 text-sm" />
          </label>
        </RoomFormDialog>
      ) : null}
    </div>
  );
}
