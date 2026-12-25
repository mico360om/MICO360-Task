import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { roomsApi, ROOMS_KEY, type DayBooking, type MyBooking, type RoomBookingStatus, type RoomOption } from '../api/rooms';
import { MeetingFormModal } from '../components/MeetingFormModal';
import { BookRoomDialog } from '../components/rooms/BookRoomDialog';
import { BookingBlock } from '../components/rooms/BookingBlock';
import { MyBookingsList } from '../components/rooms/MyBookingsList';
import { RoomPinCard } from '../components/rooms/RoomPinCard';
import { RoomFinder } from '../components/rooms/RoomFinder';
import { RoomChecks } from '../components/rooms/RoomChecks';
import { RoomDayLane } from '../components/rooms/RoomDayLane';
import { RoomCover, RoomDetailsButton } from '../components/rooms/RoomDetailsDialog';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadError } from '../components/ui/LoadError';
import { Button, buttonClass } from '../components/ui/Button';
import { PageHeader } from '../components/ui/PageHeader';
import { useAuthStore } from '../stores/auth-store';
import { useEffectiveAdmin } from '../lib/manager-view';
import { useElementWidth } from '../lib/useElementWidth';
import { shiftDayKey, todayKey } from '../lib/due-date';
import { blockOf, dayRange, defaultSlot, timeRange } from '../lib/room-day';
import { bookingStartFor, hhmm, nowMinutes } from '../lib/room-slot';
import { neighbourId, useFocusAfterRemove } from '../lib/focus-after-remove';
import { TOUCH_SQUARE, TOUCH_TALL } from '../lib/touch';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { currentLang, msg, plural, t as tx } from '../lib/i18n';
import { intlLocale } from '../lib/i18n/format';
import { seatsLabel } from '../lib/room-booking';

// Room AI (16 Dec 2026): Rooms › Insights (administrators and Managers) — its own chunk.
const RoomInsightsCard = lazy(() => import('../components/rooms/RoomInsightsPanel').then((m) => ({ default: m.RoomInsightsCard })));
const RoomNoShowsCard = lazy(() => import('../components/rooms/RoomInsightsPanel').then((m) => ({ default: m.RoomNoShowsCard })));

const ACTION = `rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-ink-2 transition-colors hover:border-brand/30 hover:bg-ground hover:text-ink ${TOUCH_TALL}`;
const SELECT = `rounded-lg border border-line bg-surface px-2 py-1.5 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 ${TOUCH_TALL}`;
const tab = (on: boolean) => `rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${TOUCH_TALL} ${on ? 'bg-brand text-white shadow-brand' : 'text-ink-2 hover:bg-ground hover:text-ink'}`;
const dayLabel = (iso: string, timeZone: string) => new Intl.DateTimeFormat(intlLocale(), { timeZone, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso)).replace(',', '');
const NAV = `grid h-10 w-10 flex-none place-items-center rounded-lg border border-line bg-surface text-ink-2 transition-colors hover:border-brand/30 hover:bg-ground hover:text-ink ${TOUCH_SQUARE}`;
const longDay = (key: string) => new Intl.DateTimeFormat(intlLocale(), { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${key}T12:00:00Z`));
const Chevron = ({ dir }: { dir: 'left' | 'right' }) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="rtl:-scale-x-100">
    <path d={dir === 'left' ? 'm15 18-6-6 6-6' : 'm9 18 6-6-6-6'} />
  </svg>
);
const PlusIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
);
// The room column on the timeline (the hour row starts after a spacer as wide).
const ROOM_COL = 'w-[11rem] sm:w-[16rem] 2xl:w-[18rem]';
// 1.29.1: the room's own Book button — brand-tinted, so it reads as the row's action.
const BOOK = `inline-flex items-center gap-1 rounded-lg border border-brand/30 bg-brand/5 px-2 py-1 sm:px-2.5 text-xs font-semibold text-brand transition-colors hover:bg-brand hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${TOUCH_TALL}`;
/** Owner 4 Dec: finished bookings stay on the day, faded, saying how they ended. */
const FINISHED_NOTE: Partial<Record<RoomBookingStatus, string>> = { ENDED_EARLY: msg('Ended early'), RELEASED: msg('Released, nobody checked in') };
type View = 'find' | 'mine' | 'insights';
const hourLabel = (h: number) =>
  currentLang() === 'ar'
    ? new Intl.DateTimeFormat(intlLocale(), { timeZone: 'UTC', hour: 'numeric' }).format(Date.UTC(2000, 0, 1, h))
    : `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;

/** An hour's name needs about this much room (px) so that two never touch. */
const HOUR_LABEL_PX = 44;
/** The hours above the timeline (owner, 4 Dec: the whole day): every hour named where there is room, else every 2nd, 3rd… */
function HourRow({ hours }: { hours: number[] }) {
  const lane = useRef<HTMLDivElement>(null);
  const width = useElementWidth(lane);
  const step = width ? Math.max(1, Math.ceil((HOUR_LABEL_PX * hours.length) / width)) : 2;
  return (
    <div aria-hidden="true" className="flex whitespace-nowrap text-[11px] font-medium tabular-nums text-ink-3">
      <span className={`${ROOM_COL} sticky start-0 z-10 flex-none bg-surface`} />
      <div ref={lane} className="flex min-w-0 flex-1" data-hour-row>
        {hours.map((h, i) => (
          <span key={h} className="min-w-0 flex-1 border-s border-line ps-1 pb-0.5">
            {i % step === 0 ? <span className="relative z-[1] whitespace-nowrap bg-surface pe-1">{hourLabel(h)}</span> : <>&nbsp;</>}
          </span>
        ))}
      </div>
    </div>
  );
}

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
  // Room AI (16 Dec 2026): Insights for administrators and company Managers; `?tab=` and `?check=` from a bell.
  const isAdmin = useAuthStore((st) => st.isAdmin());
  // Manage rooms is an Admin page: no link to it while Manager View is on (it closes the page).
  const settingsAdmin = useEffectiveAdmin();
  const isManager = useAuthStore((st) => st.isCompanyManager());
  const seesInsights = isAdmin || isManager;
  const wanted = params.get('tab');
  const [view, setView] = useState<View>(wanted === 'mine' ? 'mine' : wanted === 'insights' && seesInsights ? 'insights' : 'find');
  const checkId = params.get('check');
  // 1.29.1: `start` — a clicked time on a room's lane (the form's local value, room time).
  // Room AI: `minutes` / `people` — from a Find a room match.
  const [booking, setBooking] = useState<{ room: RoomOption; choices?: RoomOption[]; start?: string; editing?: DayBooking; minutes?: number; people?: number | null } | null>(null);
  const [cancelling, setCancelling] = useState<DayBooking | null>(null);
  const [making, setMaking] = useState<DayBooking | null>(null);

  const all = useQuery({ queryKey: [...ROOMS_KEY, 'list'], queryFn: () => api.list() });
  const day = useQuery({ queryKey: [...ROOMS_KEY, 'day', date, buildingId], queryFn: () => api.day(date, buildingId || null), placeholderData: keepPreviousData });
  const mine = useQuery({ queryKey: [...ROOMS_KEY, 'mine'], queryFn: () => api.mine() });
  const refresh = () => qc.invalidateQueries({ queryKey: ROOMS_KEY });
  const tabsId = useId();
  const tabRefs = useRef(new Map<View, HTMLButtonElement>());
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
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
  // Owner, 5 Dec 2026: a booking of mine can be changed before it starts, in a room I may still book.
  const changeable = (b: MyBooking): RoomOption | null =>
    !b.meetingId && b.status !== 'CHECKED_IN' && Date.parse(b.startAt) > Date.now() ? (all.data?.find((r) => r.id === b.roomId) ?? null) : null;
  const labelOf = (b: MyBooking) => b.roomLabel ?? all.data?.find((r) => r.id === b.roomId)?.label ?? tx('Room');
  // The "now" line moves on its own: a tick each minute.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const rooms = (day.data?.rooms ?? []).filter(
    (r) => !freeNow || date !== today || !(day.data?.bookings ?? []).some((b) => b.roomId === r.id && !(b.status in FINISHED_NOTE) && Date.parse(b.startAt) <= now && now < Date.parse(b.endAt)),
  );
  // Owner 4 Dec: the whole day, 12 AM to 12 AM.
  const hours = dayRange(
    (day.data?.bookings ?? []).flatMap((b) => {
      const room = rooms.find((r) => r.id === b.roomId);
      return room ? [{ ...b, timeZone: room.timeZone }] : [];
    }),
    date,
  );
  const HOURS = Array.from({ length: hours.to - hours.from }, (_, i) => hours.from + i);
  const TABS: ReadonlyArray<{ key: View; label: string }> = [
    { key: 'find', label: tx('Find a room') },
    { key: 'mine', label: tx('My bookings') },
    ...(seesInsights ? [{ key: 'insights' as const, label: tx('Insights') }] : []),
  ];
  const show = (key: View, focus = false) => {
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
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    if (e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) go(at + 1);
    else if (e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(TABS.length - 1);
  }

  // When the timeline is wider than the screen (phones), start it at the working day (or the hour before now).
  const scrollRef = useRef<HTMLDivElement>(null);
  const showing = rooms.length > 0 && view === 'find';
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth + 1) return;
    const nowHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: companyTz, hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
    const target = Math.min(hours.to - 1, Math.max(hours.from, date === today ? nowHour - 1 : 7));
    const col = el.querySelector<HTMLElement>('[role=group] > div')?.offsetWidth ?? 0;
    el.scrollLeft = ((target - hours.from) / (hours.to - hours.from)) * (el.scrollWidth - col);
  }, [date, today, hours.from, hours.to, showing, companyTz]);
  const dayId = useId();
  const goTo = (d: string) => setParams({ date: d }, { replace: true });
  // The header's "Book a room": the person picks the room in the dialog (it starts on the first room shown).
  const firstRoom = rooms[0] ?? all.data?.[0] ?? null;
  // Design pass: the next 3 of My bookings, beside the timeline.
  const next = [...(mine.data ?? [])]
    .filter((b) => Date.parse(b.endAt) > now)
    .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))
    .slice(0, 3);
  const tzOf = (b: MyBooking) => b.timeZone ?? all.data?.find((r) => r.id === b.roomId)?.timeZone ?? companyTz;

  return (
    <div className="w-full">
      <PageHeader
        eyebrow={tx('Meetings')}
        title={tx('Rooms')}
        learn="rooms"
        subtitle={tx('Find a free meeting room and book it — on its own, or for a meeting.')}
        actions={
          <>
            <div role="tablist" aria-label={tx('Rooms')} onKeyDown={onTabKey} className="inline-flex gap-1 rounded-xl border border-line bg-surface p-1">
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
            {settingsAdmin ? (
              <Link to="/admin/rooms" className={buttonClass('secondary', 'md', TOUCH_TALL)}>
                {tx('Manage rooms')}</Link>
            ) : null}
            {firstRoom ? (
              <Button type="button" className={TOUCH_TALL} onClick={() => setBooking({ room: firstRoom, choices: all.data ?? [firstRoom] })}>
                <PlusIcon />
                {tx('Book a room')}</Button>
            ) : null}
          </>
        }
      />

      <div className="grid items-start gap-4 2xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div ref={panelRef} key={view} role="tabpanel" id={`${tabsId}-panel-${view}`} aria-labelledby={`${tabsId}-tab-${view}`} tabIndex={-1} className="min-w-0 outline-none">
          {view === 'insights' ? (
            <Suspense fallback={<p className="text-sm text-ink-2">{tx('Loading…')}</p>}>
              <div className="grid gap-4">
                <RoomInsightsCard />
                <RoomNoShowsCard />
              </div>
            </Suspense>
          ) : view === 'find' ? (
            <>
              <RoomFinder
                onBook={(m, c) =>
                  setBooking({
                    room: m.room,
                    choices: all.data?.some((r) => r.id === m.room.id) ? all.data : [m.room, ...(all.data ?? [])],
                    start: `${c.date}T${new Intl.DateTimeFormat('en-GB', { timeZone: m.room.timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(m.startAt))}`,
                    minutes: Math.round((Date.parse(m.endAt) - Date.parse(m.startAt)) / 60_000),
                    people: c.people,
                  })
                }
              />
              <div className="card mb-4 flex flex-wrap items-end gap-x-6 gap-y-3 p-3 sm:px-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <label htmlFor={dayId} className="text-xs font-semibold text-ink-2">
                    {tx('Day')}</label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button type="button" aria-label={tx('Previous day')} title={tx('Previous day')} className={NAV} onClick={() => goTo(shiftDayKey(date, -1))}>
                      <Chevron dir="left" />
                    </button>
                    <input id={dayId} type="date" value={date} onChange={(e) => e.target.value && goTo(e.target.value)} className={SELECT} />
                    <button type="button" aria-label={tx('Next day')} title={tx('Next day')} className={NAV} onClick={() => goTo(shiftDayKey(date, 1))}>
                      <Chevron dir="right" />
                    </button>
                    <button type="button" className={`${ACTION} min-h-10 px-3 text-sm`} onClick={() => goTo(today)}>
                      {tx('Today')}</button>
                  </div>
                </div>
                {buildings.length > 1 ? (
                  <div className="flex min-w-0 flex-col gap-1">
                    <label htmlFor={`${dayId}-b`} className="text-xs font-semibold text-ink-2">
                      {tx('Building')}</label>
                    <select id={`${dayId}-b`} value={buildingId} onChange={(e) => setBuildingId(e.target.value)} className={SELECT}>
                      <option value="">{tx('All buildings')}</option>
                      {buildings.map((b) => (
                        <option key={b.id} value={b.id} dir="auto">
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
                {date === today ? (
                  <label className={`inline-flex min-h-10 items-center gap-2 text-sm text-ink ${TOUCH_TALL}`}>
                    <input type="checkbox" checked={freeNow} onChange={(e) => setFreeNow(e.target.checked)} className="h-4 w-4 accent-brand" />
                    {tx('Free now')}</label>
                ) : null}
              </div>
              {day.isError ? (
                <LoadError what={tx('the rooms')} onRetry={() => void day.refetch()} />
              ) : day.isLoading ? (
                <p className="text-sm text-ink-2">{tx('Loading rooms…')}</p>
              ) : !rooms.length ? (
                <EmptyState
                  compact
                  title={freeNow ? tx('No room is free right now') : tx('No rooms to book')}
                  description={
                    freeNow
                      ? tx('Untick “Free now” to see when they free up.')
                      : settingsAdmin
                        ? tx('Add the meeting rooms people can book.')
                        : tx('Ask an administrator to add the meeting rooms (Admin › Manage rooms).')
                  }
                  action={
                    !freeNow && settingsAdmin ? (
                      <Link to="/admin/rooms" className={buttonClass('primary', 'sm', TOUCH_TALL)}>
                        {tx('Add rooms')}</Link>
                    ) : undefined
                  }
                />
              ) : (
                <section className="card p-3 sm:p-4" aria-labelledby={`${dayId}-h`}>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                    <h2 id={`${dayId}-h`} className="font-display text-base font-bold text-ink">
                      {longDay(date)}
                      <span className="ms-2 inline-block text-sm font-normal text-ink-3">
                        {plural(rooms.length, { one: '{count} room', other: '{count} rooms' })}
                      </span>
                    </h2>
                    <p className="flex items-center gap-3 text-xs text-ink-2">
                      <span className="inline-flex items-center gap-1.5">
                        <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-brand" />
                        {tx('Your bookings')}</span>
                      <span className="inline-flex items-center gap-1.5">
                        <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-line" />
                        {tx('Booked')}</span>
                    </p>
                  </div>
                  {/* Phones: the room names stay put (sticky) while the hours scroll under them. */}
                  <div ref={scrollRef} className="overflow-x-auto">
                    <div className="space-y-2" style={{ minWidth: `max(36rem, ${11 + HOURS.length * 1.6}rem)` }}>
                      <HourRow hours={HOURS} />
                      {rooms.map((r) => {
                        const mineToday = (day.data?.bookings ?? []).filter((b) => b.roomId === r.id);
                        const roomToday = todayKey(r.timeZone);
                        const nowAt = date === roomToday ? nowMinutes(r.timeZone, new Date(now)) : null;
                        return (
                          <div key={r.id} role="group" aria-label={r.label} className="flex items-stretch">
                            <div className={`${ROOM_COL} sticky start-0 z-10 flex flex-none items-center justify-between gap-2 bg-surface pe-3`}>
                              <div className="flex min-w-0 items-center gap-2">
                                {/* 1.28.1 room details: the cover and name open the room's photos, plan and layout. */}
                                <RoomDetailsButton room={r} label={tx('{room}: photos and details', { room: r.name })} className="flex-none rounded-md max-sm:hidden">
                                  <RoomCover url={r.coverUrl} />
                                </RoomDetailsButton>
                                <div className="min-w-0">
                                <RoomDetailsButton room={r} className="line-clamp-2 max-w-full break-words rounded-md text-start font-semibold leading-snug text-ink hover:text-brand">
                                  <bdi>{r.name}</bdi>
                                </RoomDetailsButton>
                                <span className="line-clamp-2 text-xs text-ink-2">
                                  <bdi>{r.buildingName}</bdi>
                                  {r.capacity ? (
                                    <>
                                      {' · '}
                                      <span>{seatsLabel(r.capacity)}</span>
                                    </>
                                  ) : null}
                                </span>
                                </div>
                              </div>
                              <button type="button" className={`${BOOK} flex-none`} aria-label={tx('Book {room}', { room: r.label })} onClick={() => setBooking({ room: r })}>
                                {/* Phones: the word only, so the room's name keeps its room. */}
                                <span className="hidden sm:inline-flex">
                                  <PlusIcon />
                                </span>
                                {tx('Book')}
                              </button>
                            </div>
                            {/* 1.29.1: click (or Enter on) an empty time to book the room then. */}
                            <RoomDayLane
                              label={r.label}
                              hours={hours}
                              nowAt={nowAt}
                              firstSlot={nowAt !== null ? bookingStartFor(date, roomToday, 0, nowAt) : 9 * 60}
                              onPick={(m) =>
                                setBooking({ room: r, start: `${date}T${hhmm(nowAt !== null ? bookingStartFor(date, roomToday, m, nowAt) : m)}` })
                              }
                            >
                              <ul className="contents">
                                {mineToday.map((b) => {
                                  const at = blockOf(b, date, r.timeZone, hours);
                                  if (!at) return null;
                                  return (
                                    <BookingBlock
                                      key={b.id}
                                      title={b.title ?? tx('Booked')}
                                      time={timeRange(b.startAt, b.endAt, r.timeZone)}
                                      mine={!!b.mine}
                                      left={at.left}
                                      width={at.width}
                                      note={FINISHED_NOTE[b.status] ? tx(FINISHED_NOTE[b.status]!) : undefined}
                                      finished={b.status in FINISHED_NOTE}
                                    />
                                  );
                                })}
                              </ul>
                            </RoomDayLane>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </section>
              )}
            </>
          ) : mine.isError ? (
            <>
              <RoomChecks focusId={checkId} />
              <LoadError what={tx('your bookings')} onRetry={() => void mine.refetch()} />
            </>
          ) : mine.isLoading ? (
            <p className="text-sm text-ink-2">{tx('Loading your bookings…')}</p>
          ) : !(mine.data ?? []).length ? (
            <EmptyState compact title={tx('No bookings')} description={tx('Rooms you book, on their own or for your meetings, are listed here.')} />
          ) : (
            <>
              <RoomChecks focusId={checkId} />
              <MyBookingsList
              listRef={listRef}
              bookings={mine.data ?? []}
              now={now}
              tzOf={tzOf}
              labelOf={labelOf}
              canChange={(b) => !!changeable(b)}
              onChange={(b) => setBooking({ room: changeable(b)!, editing: b })}
              onMakeMeeting={setMaking}
              onCancel={setCancelling}
            />
            </>
          )}
        </div>

        {/* Design pass: a slim side column on wide screens (under the timeline below 1280px). */}
        <aside className="grid min-w-0 items-start gap-4 md:grid-cols-2 2xl:grid-cols-1" aria-label={tx('Your rooms')}>
          {view === 'find' && next.length ? (
            <section className="card card-pad" aria-labelledby={`${dayId}-next`}>
              <div className="flex items-center justify-between gap-2">
                <h2 id={`${dayId}-next`} className="font-display text-base font-bold text-ink">
                  {tx('Your next bookings')}</h2>
                <button type="button" className={`rounded-md px-1.5 text-sm font-semibold text-brand hover:underline ${TOUCH_TALL}`} onClick={() => show('mine', true)}>
                  {tx('See all')}</button>
              </div>
              <ul className="mt-2 divide-y divide-line">
                {next.map((b) => {
                  const tz = tzOf(b);
                  return (
                    <li key={b.id} className="py-2">
                      <p dir="auto" className="truncate text-sm font-semibold text-ink" title={b.title ?? tx('Booked')}>
                        {b.title ?? tx('Booked')}
                      </p>
                      <p className="text-xs text-ink-2">
                        {dayLabel(b.startAt, tz)} · {timeRange(b.startAt, b.endAt, tz)}
                      </p>
                      <p dir="auto" className="truncate text-xs text-ink-3">{labelOf(b)}</p>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
          {/* 1.28 (owner change 3 Dec): the PIN people type at a room's door screen after tapping their name. */}
          <RoomPinCard />
        </aside>
      </div>

      {booking ? (
        <BookRoomDialog
          room={booking.room}
          choices={booking.choices}
          {...(booking.editing ? { editing: booking.editing } : {})}
          {...defaultSlot(date, todayKey(booking.room.timeZone), booking.room.timeZone)}
          {...(booking.start ? { start: booking.start } : {})}
          {...(booking.minutes ? { minutes: booking.minutes } : {})}
          {...(booking.people ? { people: booking.people } : {})}
          onClose={() => setBooking(null)}
          onBooked={() => {
            setBooking(null);
            void refresh();
          }}
        />
      ) : null}
      {cancelling ? (
        <ConfirmDialog
          title={tx('Cancel “{title}”?', { title: cancelling.title ?? tx('Booked') })}
          confirmLabel={tx('Yes, cancel it')}
          busy={cancel.isPending}
          error={cancel.isError ? tx('Couldn’t cancel the booking. Please try again.') : undefined}
          onConfirm={() => cancel.mutate(cancelling)}
          onClose={() => setCancelling(null)}
        >
          {tx('The room is free again for anyone to book.')}</ConfirmDialog>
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
