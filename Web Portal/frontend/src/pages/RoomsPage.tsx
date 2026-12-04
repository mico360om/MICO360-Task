import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { roomsApi, ROOMS_KEY, type DayBooking, type MyBooking, type RoomOption } from '../api/rooms';
import { MeetingFormModal } from '../components/MeetingFormModal';
import { BookRoomDialog } from '../components/rooms/BookRoomDialog';
import { RoomPinCard } from '../components/rooms/RoomPinCard';
import { RoomDetailsButton } from '../components/rooms/RoomDetailsDialog';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadError } from '../components/ui/LoadError';
import { PageHeader } from '../components/ui/PageHeader';
import { todayKey } from '../lib/due-date';
import { blockOf, dayRange, defaultSlot, timeRange } from '../lib/room-day';
import { neighbourId, useFocusAfterRemove } from '../lib/focus-after-remove';
import { TOUCH_TALL } from '../lib/touch';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';

const ACTION = `rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-ink-2 transition-colors hover:border-brand/30 hover:bg-ground hover:text-ink ${TOUCH_TALL}`;
const SELECT = `rounded-lg border border-line bg-surface px-2 py-1.5 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 ${TOUCH_TALL}`;
const tab = (on: boolean) => `rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${TOUCH_TALL} ${on ? 'bg-brand text-white shadow-brand' : 'text-ink-2 hover:bg-ground hover:text-ink'}`;
const dayLabel = (iso: string, timeZone: string) => new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso)).replace(',', '');
const hourLabel = (h: number) => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;

/**
 * 1.28 Rooms (staff): find a room for a day — each room's bookings on a 7 AM–8 PM timeline in its own time,
 * wider when a booking falls outside it (someone else's shown only as "Booked"), book one on its own, and My bookings: cancel, or make a booking a
 * meeting (the meeting takes the booking over, so the room stays held).
 */
export function RoomsPage() {
  const qc = useQueryClient();
  const api = roomsApi(apiClient);
  const companyTz = useCompanyTimeZone();
  const today = todayKey(companyTz);
  const [params, setParams] = useSearchParams();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '') ? params.get('date')! : today;
  const [buildingId, setBuildingId] = useState('');
  const [freeNow, setFreeNow] = useState(false);
  const [view, setView] = useState<'find' | 'mine'>('find');
  const [booking, setBooking] = useState<RoomOption | null>(null);
  const [cancelling, setCancelling] = useState<DayBooking | null>(null);
  const [making, setMaking] = useState<DayBooking | null>(null);

  const all = useQuery({ queryKey: [...ROOMS_KEY, 'list'], queryFn: () => api.list() });
  const day = useQuery({ queryKey: [...ROOMS_KEY, 'day', date, buildingId], queryFn: () => api.day(date, buildingId || null), placeholderData: keepPreviousData });
  const mine = useQuery({ queryKey: [...ROOMS_KEY, 'mine'], queryFn: () => api.mine(), enabled: view === 'mine' });
  const refresh = () => qc.invalidateQueries({ queryKey: ROOMS_KEY });
  const tabsId = useId();
  const tabRefs = useRef(new Map<'find' | 'mine', HTMLButtonElement>());
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  // QA 1.28: after cancelling, focus goes to the next booking's first button (else the panel), not the page body.
  const focusLater = useFocusAfterRemove(cancelling !== null);
  const cancel = useMutation({
    mutationFn: (b: DayBooking) => api.cancel(b.id),
    onSuccess: (_r, b) => {
      const next = neighbourId(mine.data ?? [], b.id);
      focusLater(
        () =>
          [...(listRef.current?.querySelectorAll<HTMLElement>('[data-booking]') ?? [])]
            .find((li) => li.dataset.booking === next)
            ?.querySelector<HTMLElement>('a, button') ?? panelRef.current,
      );
      setCancelling(null);
      void refresh();
    },
  });

  const buildings = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of all.data ?? []) seen.set(r.buildingId, r.buildingName);
    return [...seen].map(([id, name]) => ({ id, name }));
  }, [all.data]);
  // QA 1.28: the server names the room (it may no longer be one this person can book).
  const labelOf = (b: MyBooking) => b.roomLabel ?? all.data?.find((r) => r.id === b.roomId)?.label ?? 'Room';
  const now = Date.now();
  const rooms = (day.data?.rooms ?? []).filter(
    (r) => !freeNow || date !== today || !(day.data?.bookings ?? []).some((b) => b.roomId === r.id && Date.parse(b.startAt) <= now && now < Date.parse(b.endAt)),
  );
  // QA 1.28: 7 AM–8 PM, wider when a shown booking is earlier or later (else a 10:30 PM booking looked free).
  const hours = dayRange(
    (day.data?.bookings ?? []).flatMap((b) => {
      const room = rooms.find((r) => r.id === b.roomId);
      return room ? [{ ...b, timeZone: room.timeZone }] : [];
    }),
    date,
  );
  const HOURS = Array.from({ length: hours.to - hours.from }, (_, i) => hours.from + i);
  const TABS = [
    { key: 'find', label: 'Find a room' },
    { key: 'mine', label: 'My bookings' },
  ] as const;
  const show = (key: 'find' | 'mine', focus = false) => {
    setView(key);
    if (focus) tabRefs.current.get(key)?.focus();
  };
  // Arrow keys, Home and End move along the tabs (the open one is the only Tab stop).
  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    const at = TABS.findIndex((t) => t.key === view);
    const go = (i: number) => {
      e.preventDefault();
      show(TABS[(i + TABS.length) % TABS.length]!.key, true);
    };
    if (e.key === 'ArrowRight') go(at + 1);
    else if (e.key === 'ArrowLeft') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(TABS.length - 1);
  }

  return (
    <div className="mx-auto w-full max-w-6xl">
      <PageHeader title="Rooms" subtitle="Find a free meeting room and book it — on its own, or for a meeting." />
      <div role="tablist" aria-label="Rooms" onKeyDown={onTabKey} className="mb-4 inline-flex gap-1 rounded-xl border border-line bg-surface p-1">
        {TABS.map((t) => (
          <button
            key={t.key}
            ref={(el) => {
              if (el) tabRefs.current.set(t.key, el);
              else tabRefs.current.delete(t.key);
            }}
            type="button"
            role="tab"
            id={`${tabsId}-tab-${t.key}`}
            aria-controls={`${tabsId}-panel-${t.key}`}
            aria-selected={view === t.key}
            tabIndex={view === t.key ? 0 : -1}
            className={tab(view === t.key)}
            onClick={() => show(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div ref={panelRef} key={view} role="tabpanel" id={`${tabsId}-panel-${view}`} aria-labelledby={`${tabsId}-tab-${view}`} tabIndex={-1} className="outline-none">
        {view === 'find' ? (
          <>
            <div className="mb-4 flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-1 text-sm font-medium text-ink">
                Day
                <input type="date" value={date} onChange={(e) => e.target.value && setParams({ date: e.target.value }, { replace: true })} className={SELECT} />
              </label>
              {buildings.length > 1 ? (
                <label className="flex flex-col gap-1 text-sm font-medium text-ink">
                  Building
                  <select value={buildingId} onChange={(e) => setBuildingId(e.target.value)} className={SELECT}>
                    <option value="">All buildings</option>
                    {buildings.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {date === today ? (
                <label className="inline-flex min-h-10 items-center gap-2 text-sm text-ink [@media(pointer:coarse)]:min-h-11">
                  <input type="checkbox" checked={freeNow} onChange={(e) => setFreeNow(e.target.checked)} className="h-4 w-4 accent-brand" />
                  Free now
                </label>
              ) : null}
            </div>
            {day.isError ? (
              <LoadError what="the rooms" onRetry={() => void day.refetch()} />
            ) : day.isLoading ? (
              <p className="text-sm text-ink-2">Loading rooms…</p>
            ) : !rooms.length ? (
              <EmptyState title={freeNow ? 'No room is free right now' : 'No rooms to book'} description={freeNow ? 'Untick “Free now” to see when they free up.' : 'Ask an administrator to add the meeting rooms (Admin › Manage rooms).'} />
            ) : (
              <div className="card overflow-x-auto p-3 sm:p-4">
                <div className="min-w-[44rem] space-y-2">
                  <div aria-hidden="true" className="ms-[13rem] flex text-[11px] text-ink-3">
                    {HOURS.map((h) => (
                      <span key={h} className="flex-1 border-s border-line ps-1">
                        {hourLabel(h)}
                      </span>
                    ))}
                  </div>
                  {rooms.map((r) => {
                    const mineToday = (day.data?.bookings ?? []).filter((b) => b.roomId === r.id);
                    return (
                      <div key={r.id} role="group" aria-label={r.label} className="flex items-stretch gap-3">
                        <div className="flex w-[12.25rem] flex-none flex-col justify-center gap-1">
                          {/* 1.29 room details: the cover and name open the room's photos, plan and layout. */}
                          <RoomDetailsButton room={r} className="flex min-w-0 items-center gap-2 rounded-md text-start font-semibold text-ink hover:text-brand" />
                          <span className="flex items-center justify-between gap-2 text-xs text-ink-2">
                            {r.capacity ? <span>{r.capacity} seats</span> : <span />}
                            <button type="button" className={ACTION} aria-label={`Book ${r.label}`} onClick={() => setBooking(r)}>
                              Book
                            </button>
                          </span>
                        </div>
                        <div className="relative min-h-14 flex-1 rounded-lg bg-ground">
                          {HOURS.slice(1).map((h, i) => (
                            <span key={h} aria-hidden="true" className="absolute inset-y-0 border-s border-line/70" style={{ insetInlineStart: `${((i + 1) / HOURS.length) * 100}%` }} />
                          ))}
                          <ul className="contents">
                            {mineToday.map((b) => {
                              const at = blockOf(b, date, r.timeZone, hours);
                              if (!at) return null;
                              return (
                                <li
                                  key={b.id}
                                  className={`absolute inset-y-1 overflow-hidden rounded-md px-1.5 py-1 text-[11px] leading-tight ${b.mine ? 'bg-brand text-white' : 'bg-line text-ink'}`}
                                  style={{ insetInlineStart: `${at.left}%`, width: `${at.width}%` }}
                                  title={`${b.title ?? 'Booked'} · ${timeRange(b.startAt, b.endAt, r.timeZone)}`}
                                >
                                  <span className="block truncate font-semibold">{b.title ?? 'Booked'}</span>
                                  <span className="block truncate">{timeRange(b.startAt, b.endAt, r.timeZone)}</span>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        ) : mine.isError ? (
          <LoadError what="your bookings" onRetry={() => void mine.refetch()} />
        ) : mine.isLoading ? (
          <p className="text-sm text-ink-2">Loading your bookings…</p>
        ) : !(mine.data ?? []).length ? (
          <EmptyState title="No bookings" description="Rooms you book, on their own or for your meetings, are listed here." />
        ) : (
          <ul ref={listRef} className="card divide-y divide-line">
            {(mine.data ?? []).map((b) => {
              const tz = b.timeZone ?? all.data?.find((r) => r.id === b.roomId)?.timeZone ?? companyTz;
              const name = b.title ?? 'Booked';
              return (
                <li key={b.id} data-booking={b.id} aria-label={name} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-ink [overflow-wrap:anywhere]">{name}</p>
                    <p className="text-sm text-ink-2">
                      {labelOf(b)} · {dayLabel(b.startAt, tz)} · {timeRange(b.startAt, b.endAt, tz)}
                      {b.meetingId ? ' · Meeting' : ''}
                      {b.status === 'PENDING' ? ' · Pending approval' : ''}
                      {b.status === 'CHECKED_IN' ? ' · Checked in' : ''}
                      {b.private ? ' · Private' : ''}
                    </p>
                  </div>
                  {b.meetingId ? (
                    <Link to={`/meetings/${b.meetingId}`} className={ACTION}>
                      Open meeting
                    </Link>
                  ) : (
                    <div className="flex gap-2">
                      <button type="button" className={ACTION} onClick={() => setMaking(b)}>
                        Make it a meeting
                      </button>
                      <button type="button" className={ACTION} onClick={() => setCancelling(b)}>
                        Cancel booking
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* 1.28 (owner change 3 Dec): the PIN people type at a room's door screen after tapping their name. */}
      <div className="mt-4">
        <RoomPinCard />
      </div>

      {booking ? (
        <BookRoomDialog
          room={booking}
          {...defaultSlot(date, todayKey(booking.timeZone), booking.timeZone)}
          onClose={() => setBooking(null)}
          onBooked={() => {
            setBooking(null);
            void refresh();
          }}
        />
      ) : null}
      {cancelling ? (
        <ConfirmDialog
          title={`Cancel “${cancelling.title ?? 'Booked'}”?`}
          confirmLabel="Yes, cancel it"
          busy={cancel.isPending}
          error={cancel.isError ? 'Couldn’t cancel the booking. Please try again.' : undefined}
          onConfirm={() => cancel.mutate(cancelling)}
          onClose={() => setCancelling(null)}
        >
          The room is free again for anyone to book.
        </ConfirmDialog>
      ) : null}
      {making ? (
        <MeetingFormModal
          fromBooking={{ id: making.id, roomId: making.roomId, title: making.title ?? '', startAt: making.startAt, endAt: making.endAt }}
          onClose={() => setMaking(null)}
          onSaved={() => {
            setMaking(null);
            void refresh();
          }}
        />
      ) : null}
    </div>
  );
}
