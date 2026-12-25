import { useId, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { roomsApi, ROOMS_KEY, type DayBooking, type RoomOption } from '../../api/rooms';
import { useMyCompanies } from '../../hooks/useMyCompanies';
import { useProjectsWith } from '../../lib/useProjectsWith';
import { projectOption } from '../project-option';
import { SearchableSelect } from '../ui/SearchableSelect';
import { ApiError } from '../../lib/api-client';
import { fromLocalInputValue, toLocalInputValue } from '../../lib/meetingFormat';
import { blockOf, dayRange, timeRange } from '../../lib/room-day';
import { hhmm, minutesOf, type DragMode } from '../../lib/room-slot';
import { bookingClash, LENGTHS, lengthLabel, ruleHints, seatsLabel, zoneNote } from '../../lib/room-booking';
import { TOUCH_TALL } from '../../lib/touch';
import { FieldLabel, fieldClass } from '../ui/Field';
import { Toggle } from '../ui/Toggle';
import { BookingTimeline } from './BookingTimeline';
import { RoomFormDialog } from './RoomFormDialog';
import { FacilityChips } from './room-facilities';
import { RightSizeHint } from './RightSizeHint';
import { RoomFinder } from './RoomFinder';
import { t } from '../../lib/i18n';

const HOLDING = new Set(['PENDING', 'CONFIRMED', 'CHECKED_IN']);
const chip = (on: boolean) =>
  `min-h-9 rounded-lg border px-3 text-sm font-medium transition-colors ${TOUCH_TALL} ${on ? 'border-brand bg-brand text-white shadow-brand' : 'border-line bg-surface text-ink-2 hover:border-brand/30 hover:bg-ground hover:text-ink'}`;
const addMinutes = (iso: string, min: number) => new Date(Date.parse(iso) + min * 60_000).toISOString();

/**
 * 1.28 Rooms page → Book: a room on its own (no meeting) — a title, a day, a start time and a length; it can be
 * made a meeting later. From a room's own Book button the room is fixed; from the page's "Book a room" button
 * (`choices`) the person picks the room at the top.
 *
 * Design pass (owner, 4 Dec): one date + a start time, then length chips (15 · 30 · 45 · 60 · 90 min · Custom,
 * starting on the room's default length) — the end is always after the start. Under the times, a live line says
 * whether the room is free then (from the room's day, the same list the page shows), with a slim timeline of the
 * room's day. The server stays the final check (its rules and a booking made a moment ago).
 *
 * Owner, 5 Dec 2026: who the booking is for — a Company (the room's companies that are mine; my current company
 * first) and, optionally, one of its open projects (shown on the door). `editing`: the same window changes a booking
 * of mine ("Change booking"), filled in from it; its own time doesn't count as a clash.
 */
export function BookRoomDialog({
  room: firstRoom,
  choices,
  start: firstStart,
  onClose,
  onBooked,
  editing,
  minutes: firstMinutes,
  people: firstPeople,
}: {
  room: RoomOption;
  /** Owner, 5 Dec 2026: change this booking instead of making a new one. */
  editing?: DayBooking;
  choices?: RoomOption[];
  /** The form's local value ("YYYY-MM-DDTHH:MM", room time) the booking starts at. */
  start: string;
  /** Kept for callers; the length starts on the room's default length. */
  end?: string;
  /** Room AI (16 Dec 2026): from Find a room — how long (minutes) and how many people. */
  minutes?: number;
  people?: number | null;
  onClose: () => void;
  onBooked: () => void;
}) {
  const id = useId();
  const [roomId, setRoomId] = useState(firstRoom.id);
  // Room AI: "A smaller room is free — Switch" (or a room picked from Find a room) may be one not in `choices`.
  const [picked, setPicked] = useState<RoomOption | null>(null);
  const room = (picked?.id === roomId ? picked : null) ?? choices?.find((r) => r.id === roomId) ?? firstRoom;
  const tz = room.timeZone;
  // Changing a booking: its own day, time and length (a length without a chip: Custom with its end).
  const was = editing ? { start: toLocalInputValue(editing.startAt, tz), end: toLocalInputValue(editing.endAt, tz), minutes: Math.round((Date.parse(editing.endAt) - Date.parse(editing.startAt)) / 60_000) } : null;
  const firstLengths = LENGTHS.includes(firstRoom.defaultLength) || firstRoom.defaultLength <= 0 ? LENGTHS : [...LENGTHS, firstRoom.defaultLength];
  const [title, setTitle] = useState(editing?.title ?? '');
  const [date, setDate] = useState((was?.start ?? firstStart).slice(0, 10));
  const [time, setTime] = useState((was?.start ?? firstStart).slice(11, 16));
  const asked = !was && firstMinutes && firstMinutes > 0 ? { minutes: firstMinutes, end: toLocalInputValue(addMinutes(fromLocalInputValue(firstStart, firstRoom.timeZone) ?? new Date().toISOString(), firstMinutes), firstRoom.timeZone) } : null;
  const [length, setLength] = useState<number | 'custom'>(
    was
      ? firstLengths.includes(was.minutes)
        ? was.minutes
        : 'custom'
      : asked
        ? firstLengths.includes(asked.minutes)
          ? asked.minutes
          : 'custom'
        : firstRoom.defaultLength > 0
          ? firstRoom.defaultLength
          : 30,
  );
  const [endTime, setEndTime] = useState(
    was && !firstLengths.includes(was.minutes) ? was.end.slice(11, 16) : asked && !firstLengths.includes(asked.minutes) ? asked.end.slice(11, 16) : '',
  );
  // Room AI (16 Dec 2026): how many people (optional) — the right-size hint and the room insights use it.
  const [people, setPeople] = useState<number | null>(editing?.people ?? firstPeople ?? null);
  const [problem, setProblem] = useState<string | null>(null);
  const [isPrivate, setPrivate] = useState(!!editing?.private);

  // Owner, 5 Dec 2026: the company (the room's, that are mine) and an optional project of it.
  const myCompanies = useMyCompanies();
  const companyChoices = room.companies ?? [];
  const [companyPick, setCompanyPick] = useState<string | null>(editing ? (editing.companyId ?? null) : null);
  const fallbackCompany =
    companyChoices.find((c) => c.id === myCompanies.effective?.id)?.id ?? companyChoices.find((c) => c.id === myCompanies.data?.primaryCompanyId)?.id ?? companyChoices[0]?.id ?? null;
  const companyId = companyPick && companyChoices.some((c) => c.id === companyPick) ? companyPick : fallbackCompany;
  const [projectPick, setProjectPick] = useState(editing?.projectId ?? '');
  const { projects: projectList } = useProjectsWith(editing?.projectId ?? null);
  const companyProjects = useMemo(
    () => projectList.filter((p) => (p.id === editing?.projectId || !p.archived) && (!companyId || (p.companies ?? []).some((c) => c.id === companyId))),
    [projectList, companyId, editing?.projectId],
  );
  // A project not in the chosen company is dropped (picking another company clears it).
  const projectId = projectPick && companyProjects.some((p) => p.id === projectPick) ? projectPick : '';
  const projectOptions = [{ value: '', label: t('No project') }, ...companyProjects.map(projectOption)];

  const startAt = date && time ? fromLocalInputValue(`${date}T${time}`, tz) : null;
  const customEndAt = length === 'custom' && date && endTime ? fromLocalInputValue(`${date}T${endTime}`, tz) : null;
  const endAt = !startAt ? null : length === 'custom' ? customEndAt : addMinutes(startAt, length);
  const endBeforeStart = length === 'custom' && !!startAt && !!customEndAt && customEndAt <= startAt;
  const ok = !!startAt && !!endAt && !endBeforeStart;
  const minutes = ok ? Math.round((Date.parse(endAt!) - Date.parse(startAt!)) / 60_000) : null;

  // The room's day: the same query (and cache) as the Rooms page's timeline.
  const api = roomsApi(apiClient);
  const day = useQuery({ queryKey: [...ROOMS_KEY, 'day', date, ''], queryFn: () => api.day(date, null), enabled: /^\d{4}-\d{2}-\d{2}$/.test(date) });
  const roomBookings = (day.data?.bookings ?? []).filter((b) => b.roomId === room.id && HOLDING.has(b.status) && b.id !== editing?.id);
  const clash = ok ? bookingClash(roomBookings, startAt!, endAt!) : null;
  const hints = ruleHints(room, { startAt, minutes, timeZone: tz });
  const hours = dayRange([...roomBookings, ...(ok ? [{ startAt: startAt!, endAt: endAt! }] : [])].map((b) => ({ ...b, timeZone: tz })), date);
  // 1.29.1: the booking on the timeline, in minutes after midnight (room time), kept on the day.
  const startMin = minutesOf(time);
  const endMin = ok && startMin !== null ? Math.min(24 * 60, startMin + minutes!) : null;

  const lengths = LENGTHS.includes(room.defaultLength) || room.defaultLength <= 0 ? LENGTHS : [...LENGTHS, room.defaultLength].sort((a, b) => a - b);
  function chooseLength(v: number | 'custom') {
    if (v === 'custom' && length !== 'custom' && endAt) setEndTime(toLocalInputValue(endAt, tz).slice(11, 16));
    setLength(v);
  }
  // 1.29.1: the timeline was dragged (or moved with the keys): the Start time and How long follow. Moving keeps
  // the length; changing an edge picks the matching chip, or Custom with the new end.
  function fromTimeline(next: { start: number; end: number }, mode: DragMode) {
    setTime(hhmm(next.start));
    const len = next.end - next.start;
    if (mode === 'move') {
      if (length === 'custom') setEndTime(hhmm(next.end));
    } else if (lengths.includes(len)) setLength(len);
    else {
      setLength('custom');
      setEndTime(hhmm(next.end));
    }
  }
  // Custom: moving the start keeps the length (the end moves with it), so the end doesn't fall behind the start.
  function changeTime(next: string) {
    if (length === 'custom' && ok && next) {
      const newStart = fromLocalInputValue(`${date}T${next}`, tz);
      if (newStart) {
        const moved = toLocalInputValue(addMinutes(newStart, minutes!), tz);
        if (moved.slice(0, 10) === date) setEndTime(moved.slice(11, 16));
      }
    }
    setTime(next);
  }

  const book = useMutation({
    mutationFn: (input: { startAt: string; endAt: string; title: string }) => {
      const body = {
        roomId: room.id,
        ...input,
        ...(isPrivate || editing ? { private: isPrivate } : {}),
        ...(people || editing ? { people } : {}),
        // An older server lists no companies for the room: nothing to send.
        ...(room.companies ? { companyId, projectId: projectId || null } : {}),
      };
      return editing ? api.edit(editing.id, body) : api.book(body);
    },
    onSuccess: onBooked,
  });
  function submit() {
    const why = !title.trim()
      ? t('Give the booking a title.')
      : !startAt || !endAt
        ? t('Choose the day, the start time and how long.')
        : endBeforeStart || endAt <= startAt
          ? t('The end time must be after the start time.')
          : null;
    setProblem(why);
    if (!why) book.mutate({ startAt: startAt!, endAt: endAt!, title: title.trim() });
  }
  const serverWords =
    book.error instanceof ApiError && book.error.message && !/^Request failed/.test(book.error.message)
      ? book.error.message
      : editing
        ? t('Couldn’t change the booking. Please try again.')
        : t('Couldn’t book the room. Please try again.');
  const error = problem ?? (book.isError ? serverWords : null);
  const hint = (h: { text: string | null; broken: boolean }) => (h.text ? <span className={`text-xs ${h.broken ? 'font-medium text-warning' : 'text-ink-3'}`}>{h.text}</span> : null);

  return (
    <RoomFormDialog
      title={editing ? t('Change booking') : choices ? t('Book a room') : t('Book {room}', { room: room.label })}
      saving={book.isPending}
      error={error}
      saveLabel={editing ? t('Save') : t('Book')}
      onSubmit={submit}
      onClose={onClose}
    >
      {/* Room AI (16 Dec 2026): type what you need; picking a match fills in the room, the time and the people. */}
      {choices && !editing ? (
        <RoomFinder
          compact
          onBook={(m, c) => {
            setPicked(m.room);
            setRoomId(m.room.id);
            const at = toLocalInputValue(m.startAt, m.room.timeZone);
            setDate(at.slice(0, 10));
            setTime(at.slice(11, 16));
            if (LENGTHS.includes(c.minutes)) setLength(c.minutes);
            else {
              setLength('custom');
              setEndTime(toLocalInputValue(m.endAt, m.room.timeZone).slice(11, 16));
            }
            if (c.people) setPeople(c.people);
          }}
        />
      ) : null}
      {/* The room: name · building, seats, equipment (and which room, from "Book a room"). */}
      <div className="rounded-xl border border-line bg-ground/60 p-3">
        {choices ? (
          <div className="space-y-1.5">
            <FieldLabel htmlFor={`${id}-r`} required>
              {t('Room')}</FieldLabel>
            <select id={`${id}-r`} value={roomId} onChange={(e) => setRoomId(e.target.value)} className={fieldClass(false, 'w-full')}>
              {[...(picked && !choices.some((r) => r.id === picked.id) ? [picked] : []), ...choices].map((r) => (
                <option key={r.id} value={r.id}>
                  {r.capacity ? t('{room} ({seats})', { room: r.label, seats: seatsLabel(r.capacity) }) : r.label}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <p className="font-semibold text-ink [overflow-wrap:anywhere]">
            <bdi>{room.name}</bdi> <span className="font-normal text-ink-2">· <bdi>{room.buildingName}</bdi></span>
          </p>
        )}
        {room.capacity || room.floor || room.equipment.length ? (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-ink-2">
            {room.capacity ? <span className="font-medium text-ink">{seatsLabel(room.capacity)}</span> : null}
            {room.floor ? <span>· {t('Floor {floor}', { floor: room.floor })}</span> : null}
            <FacilityChips items={room.equipment} />
          </div>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <FieldLabel htmlFor={`${id}-t`} required>
          {t('Title')}</FieldLabel>
        <input id={`${id}-t`} dir="auto" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} className={fieldClass(false, 'w-full')} />
      </div>

      <div className="space-y-1.5">
        <FieldLabel htmlFor={`${id}-n`}>
          {t('People')} <span className="font-normal text-ink-3">{t('(optional)')}</span>
        </FieldLabel>
        <input
          id={`${id}-n`}
          type="number"
          inputMode="numeric"
          min={1}
          max={10000}
          value={people ?? ''}
          onChange={(e) => setPeople(e.target.value ? Math.max(1, Math.round(Number(e.target.value))) : null)}
          aria-describedby={`${id}-nh`}
          className={fieldClass(false, 'w-32')}
        />
        <p id={`${id}-nh`} className="text-xs text-ink-2">
          {t('How many will come — helps pick the right-sized room.')}</p>
      </div>

      {/* Owner, 5 Dec 2026: who it is for — the company, and optionally a project (its name shows on the door). */}
      {room.companies && companyChoices.length ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1.5">
            {companyChoices.length > 1 ? (
              <>
                <FieldLabel htmlFor={`${id}-c`} required>
                  {t('Company')}</FieldLabel>
                <select id={`${id}-c`} value={companyId ?? ''} onChange={(e) => setCompanyPick(e.target.value)} className={fieldClass(false, 'w-full')}>
                  {companyChoices.map((c) => (
                    <option key={c.id} value={c.id} dir="auto">
                      {c.name}
                    </option>
                  ))}
                </select>
              </>
            ) : (
              <>
                <span className="text-sm font-medium text-ink">{t('Company')}</span>
                <p className={`${fieldClass(false, 'w-full')} flex items-center bg-ground/60 text-ink-2`}>{t('For {company}', { company: companyChoices[0]!.name })}</p>
              </>
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <span id={`${id}-pl`} className="text-sm font-medium text-ink">
              {t('Project')} <span className="font-normal text-ink-3">{t('(optional)')}</span>
            </span>
            <SearchableSelect ariaLabel={t('Project')} placeholder={t('No project')} options={projectOptions} value={projectId} onChange={setProjectPick} describedBy={`${id}-ph`} />
            <p id={`${id}-ph`} className="text-xs text-ink-2">
              {t('Shown on the room’s door screen.')}</p>
          </div>
        </div>
      ) : null}

      {/* 1.29.1: the when — day, start, length and the room's day to drag the booking on — in one panel. */}
      <section aria-label={t('When')} className="space-y-4 rounded-xl border border-line p-3 sm:p-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1.5">
            <FieldLabel htmlFor={`${id}-d`} required>
              {t('Date')}</FieldLabel>
            <input id={`${id}-d`} type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className={fieldClass(false, 'w-full')} />
            {hint(hints.ahead)}
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <FieldLabel htmlFor={`${id}-s`} required>
              {t('Start time')}</FieldLabel>
            <input id={`${id}-s`} type="time" step={300} value={time} onChange={(e) => changeTime(e.target.value)} className={fieldClass(false, 'w-full')} />
            {hint(hints.open)}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span id={`${id}-l`} className="text-sm font-medium text-ink">
              {t('How long')}</span>
            {hint(hints.length)}
          </div>
          <div role="group" aria-labelledby={`${id}-l`} className="flex flex-wrap gap-1.5">
            {lengths.map((m) => (
              <button key={m} type="button" aria-pressed={length === m} className={chip(length === m)} onClick={() => chooseLength(m)}>
                {lengthLabel(m)}
              </button>
            ))}
            <button type="button" aria-pressed={length === 'custom'} className={chip(length === 'custom')} onClick={() => chooseLength('custom')}>
              {t('Custom')}</button>
          </div>
          {length === 'custom' ? (
            <div className="flex flex-col gap-1.5 pt-1 sm:w-1/2 sm:pe-2">
              <FieldLabel htmlFor={`${id}-e`} required>
                {t('End time')}</FieldLabel>
              <input
                id={`${id}-e`}
                type="time"
                step={300}
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                aria-invalid={endBeforeStart || undefined}
                aria-describedby={endBeforeStart ? `${id}-ee` : undefined}
                className={fieldClass(endBeforeStart, 'w-full')}
              />
              {endBeforeStart ? (
                <p id={`${id}-ee`} className="text-xs font-medium text-danger">
                  {t('The end must be after the start.')}</p>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Is the room free then? From the room's day; the server checks again when you book. */}
        <div className={`space-y-2 rounded-lg p-3 transition-colors ${ok && !day.isLoading ? (clash ? 'bg-danger-soft' : 'bg-success-soft') : 'bg-ground/70'}`}>
          <p role="status" aria-live="polite" className="flex items-start gap-2 text-sm">
            {!ok ? (
              <span className="text-ink-2">{t('Choose a time to see if the room is free.')}</span>
            ) : day.isLoading ? (
              <span className="text-ink-2">{t('Checking the room’s day…')}</span>
            ) : clash ? (
              <>
                <span aria-hidden="true" className="mt-1.5 h-2 w-2 flex-none rounded-full bg-danger" />
                <span className="font-medium text-danger">{t('Clashes with a booking {time} — pick another time', { time: timeRange(clash.startAt, clash.endAt, tz) })}</span>
              </>
            ) : (
              <>
                <span aria-hidden="true" className="mt-1.5 h-2 w-2 flex-none rounded-full bg-success" />
                <span className="font-medium text-success">{t('Free {time}', { time: timeRange(startAt!, endAt!, tz) })}</span>
              </>
            )}
          </p>
          <BookingTimeline
            hours={hours}
            start={ok ? startMin : null}
            end={endMin}
            clash={!!clash}
            others={roomBookings.flatMap((b) => {
              const at = blockOf(b, date, tz, hours);
              return at ? [{ id: b.id, ...at, time: timeRange(b.startAt, b.endAt, tz) }] : [];
            })}
            onChange={fromTimeline}
          />
        </div>
      </section>

      <RightSizeHint
        room={room}
        startAt={ok ? startAt : null}
        endAt={ok ? endAt : null}
        people={people}
        {...(editing ? { bookingId: editing.id } : {})}
        onSwitch={(r) => {
          setPicked(r);
          setRoomId(r.id);
        }}
      />

      {room.privateAllowed !== false ? (
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-ink">{t('Private')}</p>
            <p id={`${id}-p`} className="text-xs text-ink-2">
              {t('The room’s door screen shows only “Booked”.')}</p>
          </div>
          <Toggle on={isPrivate} onChange={() => setPrivate(!isPrivate)} label={t('Private')} describedBy={`${id}-p`} />
        </div>
      ) : null}
      {room.needsApproval ? (
        <p className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-xs font-medium text-warning">
          {t('This room needs a manager’s or administrator’s approval. The booking holds the room until then.')}</p>
      ) : null}
      <p className="text-xs text-ink-2">
        {zoneNote(tz)}
        {editing ? '' : ` ${t('You can make this booking a meeting later (My bookings → Make it a meeting).')}`}
      </p>
    </RoomFormDialog>
  );
}
