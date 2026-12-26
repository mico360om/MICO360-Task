import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { useAuthStore } from '../stores/auth-store';
import { roomsApi, ROOMS_KEY, type PendingBooking } from '../api/rooms';
import { problemText } from '../components/company/company-admin';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadError } from '../components/ui/LoadError';
import { PageHeader } from '../components/ui/PageHeader';
import { RoomFormDialog } from '../components/rooms/RoomFormDialog';
import { RoomCover, RoomDetailsButton } from '../components/rooms/RoomDetailsDialog';
import { seatingStyleLabel } from '../components/rooms/seating-styles';
import { FacilityChips } from '../components/rooms/room-facilities';
import { currentLang, plural, t as tx } from '../lib/i18n';
import { intlLocale } from '../lib/i18n/format';
import { seatsLabel } from '../lib/room-booking';

const APPROVALS_KEY = [...ROOMS_KEY, 'approvals'] as const;
/** The clock's locale: en-US for English (as before), the language's own otherwise. */
const clockLocale = () => (currentLang() === 'ar' ? intlLocale() : 'en-US');
const when = (b: PendingBooking) => {
  const day = new Intl.DateTimeFormat(intlLocale(), { timeZone: b.timeZone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(b.startAt));
  const t = (iso: string) => new Intl.DateTimeFormat(clockLocale(), { timeZone: b.timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso));
  return `${day}, ${t(b.startAt)} – ${t(b.endAt)}`;
};
const dayOf = (b: PendingBooking) =>
  new Intl.DateTimeFormat(intlLocale(), { timeZone: b.timeZone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(b.startAt));
const timesOf = (b: PendingBooking) => {
  const t = (iso: string) => new Intl.DateTimeFormat(clockLocale(), { timeZone: b.timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso));
  return `${t(b.startAt)} – ${t(b.endAt)}`;
};
/** "30 minutes", "1 hour", "1 hour 30 minutes", "2 hours". */
export function lengthText(startAt: string, endAt: string): string {
  const mins = Math.max(0, Math.round((Date.parse(endAt) - Date.parse(startAt)) / 60_000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const hours = h ? plural(h, { one: '{count} hour', other: '{count} hours' }) : '';
  const minutes = m || !h ? plural(m, { one: '{count} minute', other: '{count} minutes' }) : '';
  return hours && minutes ? tx('{hours} {minutes}', { hours, minutes }, 'duration') : hours || minutes;
}
const askedOn = (b: PendingBooking) =>
  new Intl.DateTimeFormat(intlLocale(), { timeZone: b.timeZone, day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(b.requestedAt));
const SHOWN_EQUIPMENT = 4;

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium uppercase tracking-wide text-ink-3">{label}</dt>
      <dd className="mt-0.5 text-sm text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** 1.31: one waiting booking — the room (cover, building, floor, seats, seating, equipment) beside what was asked for. */
function ApprovalCard({ booking: b, busy, onApprove, onDecline }: { booking: PendingBooking; busy: boolean; onApprove: () => void; onDecline: () => void }) {
  const r = b.room;
  const seating = seatingStyleLabel(r.seatingStyle);
  const tooMany = b.invited != null && r.capacity != null && b.invited > r.capacity;
  const facts = [r.floor ? tx('Floor {floor}', { floor: r.floor }) : null, r.capacity ? seatsLabel(r.capacity) : null, seating ? tx('{style} seating', { style: seating }) : null].filter(Boolean) as string[];
  return (
    <li aria-label={tx('{title}, {room}', { title: b.title, room: b.roomLabel })} className="card flex flex-col overflow-hidden">
      <div className="flex gap-3 border-b border-line bg-surface-2 p-4">
        <RoomCover url={r.coverUrl} className="h-16 w-24 sm:h-20 sm:w-28" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-ink [overflow-wrap:anywhere]"><bdi>{r.name}</bdi></p>
          <p className="text-sm text-ink-2 [overflow-wrap:anywhere]"><bdi>{r.buildingName}</bdi></p>
          {facts.length ? <p dir="auto" className="mt-0.5 text-xs text-ink-2">{facts.join(' · ')}</p> : null}
          {/* 16 Dec 2026: the shared facility chips (icon + plain name, as on the door), four and "+N more". */}
          <FacilityChips items={r.equipment} max={SHOWN_EQUIPMENT} className="mt-2" />
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <p className="flex flex-wrap items-center gap-2 text-base font-semibold text-ink">
          {b.meetingId ? (
            <Link to={`/meetings/${b.meetingId}`} dir="auto" className="hover:underline [overflow-wrap:anywhere]">
              {b.title}
            </Link>
          ) : (
            <span dir="auto" className="[overflow-wrap:anywhere]">{b.title}</span>
          )}
          {b.repeating ? <Badge tone="neutral">{tx('Repeating')}</Badge> : null}
          {b.private ? <Badge tone="info">{tx('Private')}</Badge> : null}
        </p>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
          <Fact label={tx('When')}>
            {dayOf(b)}
            <br />
            <span className="text-ink-2">
              {timesOf(b)} · {lengthText(b.startAt, b.endAt)}
            </span>
          </Fact>
          <Fact label={tx('Organizer')}>
            <bdi>{b.organizerName}</bdi>
            {b.organizerJobTitle ? (
              <>
                <br />
                <bdi className="text-ink-2">{b.organizerJobTitle}</bdi>
              </>
            ) : null}
          </Fact>
          {b.invited != null ? (
            <Fact label={tx('People')}>
              {plural(b.invited, { one: '1 person invited', other: '{count} people invited' })}
              {tooMany ? (
                <>
                  <br />
                  <span className="font-medium text-warning">{tx('More people than seats ({count})', { count: r.capacity })}</span>
                </>
              ) : null}
            </Fact>
          ) : null}
          <Fact label={tx('Asked for')}>{askedOn(b)}</Fact>
        </dl>
        <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <Button size="sm" onClick={onApprove} disabled={busy} aria-label={tx('Approve {title} on {when}', { title: b.title, when: when(b) })}>
            {tx('Approve')}</Button>
          <Button size="sm" variant="secondary" onClick={onDecline} disabled={busy} aria-label={tx('Decline {title} on {when}', { title: b.title, when: when(b) })}>
            {tx('Decline')}</Button>
          <RoomDetailsButton room={{ id: r.id, label: b.roomLabel, coverUrl: r.coverUrl }} className="ms-auto inline-flex min-h-[2.25rem] items-center rounded-lg px-3 text-sm font-medium text-brand hover:bg-brand/10">
            <span aria-hidden="true">{tx('Room details')}</span>
            <span className="sr-only">{tx('Room details: {room}', { room: b.roomLabel })}</span>
          </RoomDetailsButton>
        </div>
      </div>
    </li>
  );
}

/**
 * 1.28 Meeting rooms stage 1b: Admin › Room approvals — bookings of rooms that need an administrator's approval.
 * Approve, or decline with a reason; the organizer is told by bell and email. A booking still waiting at its start
 * time is declined by itself. A waiting booking holds the room.
 */
export function RoomApprovalsPage() {
  const isAdmin = useAuthStore((s) => s.isAdmin());
  const qc = useQueryClient();
  const api = roomsApi(apiClient);
  const list = useQuery({ queryKey: APPROVALS_KEY, queryFn: () => api.admin.approvals() });
  const [declining, setDeclining] = useState<string[] | null>(null);
  // "Approve all" asks first (video findings, Dec 2026): the bookings listed when it was pressed.
  const [approvingAll, setApprovingAll] = useState<string[] | null>(null);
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
      setApprovingAll(null);
      setReason('');
      done();
    },
  });
  const rows = list.data ?? [];
  return (
    <div className="w-full">
      <PageHeader
        eyebrow={isAdmin ? tx('Admin') : tx('Manage')}
        title={tx('Room approvals')}
        learn="rooms"
        learnFor="admins"
        subtitle={tx('For managers and administrators. A request holds the room until answered, or is declined at its start.')}
        actions={rows.length > 1 ? <Button onClick={() => { decide.reset(); setApprovingAll(rows.map((r) => r.id)); }} disabled={decide.isPending}>{tx('Approve all {count}', { count: rows.length })}</Button> : undefined}
      />
      {decide.isError && !declining && !approvingAll ? (
        <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {problemText(decide.error, tx('Couldn’t save the decision. Please try again.'))}
        </p>
      ) : null}
      {list.isError ? (
        <LoadError what={tx('the bookings waiting for approval')} onRetry={() => void list.refetch()} />
      ) : list.isLoading ? (
        <p className="text-sm text-ink-2">{tx('Loading…')}</p>
      ) : !rows.length ? (
        <EmptyState title={tx('Nothing waiting')} description={tx('Bookings of rooms that need approval appear here.')} />
      ) : (
        <ul className="grid gap-4 xl:grid-cols-2">
          {rows.map((b) => (
            <ApprovalCard
              key={b.id}
              booking={b}
              busy={decide.isPending}
              onApprove={() => decide.mutate({ ids: [b.id], decision: 'approve' })}
              onDecline={() => {
                setDeclining([b.id]);
                setProblem(null);
              }}
            />
          ))}
        </ul>
      )}
      {approvingAll ? (
        <ConfirmDialog
          title={plural(approvingAll.length, { one: 'Approve {count} booking?', other: 'Approve all {count} bookings?' })}
          confirmLabel={tx('Approve all')}
          keepLabel={tx('Cancel')}
          tone="primary"
          busy={decide.isPending}
          error={decide.isError ? problemText(decide.error, tx('Couldn’t save the decision. Please try again.')) : null}
          onConfirm={() => decide.mutate({ ids: approvingAll, decision: 'approve' })}
          onClose={() => {
            setApprovingAll(null);
            decide.reset();
          }}
        >
          {tx('Are you sure? Every booking waiting here will be approved, and the organizers will be told.')}
        </ConfirmDialog>
      ) : null}
      {declining ? (
        <RoomFormDialog
          title={tx('Decline the booking')}
          saving={decide.isPending}
          saveLabel={tx('Decline')}
          error={problem ?? (decide.isError ? problemText(decide.error, tx('Couldn’t decline the booking.')) : null)}
          onClose={() => {
            setDeclining(null);
            decide.reset();
          }}
          onSubmit={() => {
            if (reason.trim().length < 3) return setProblem(tx('Say why the booking is declined.'));
            setProblem(null);
            decide.mutate({ ids: declining, decision: 'decline', reason: reason.trim() });
          }}
        >
          <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
            {tx('Reason (the organizer sees it)')}<textarea value={reason} maxLength={300} rows={3} onChange={(e) => setReason(e.target.value)} dir="auto" className="rounded-lg border border-line bg-surface px-3 py-2 text-sm" />
          </label>
        </RoomFormDialog>
      ) : null}
    </div>
  );
}
