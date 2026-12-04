import { useId, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { roomsApi, ROOMS_KEY, type RoomOption } from '../../api/rooms';
import { ApiError } from '../../lib/api-client';
import { fromLocalInputValue, toLocalInputValue } from '../../lib/meetingFormat';
import { blockOf, dayRange, timeRange } from '../../lib/room-day';
import { bookingClash, LENGTHS, lengthLabel, ruleHints, zoneNote } from '../../lib/room-booking';
import { TOUCH_TALL } from '../../lib/touch';
import { FieldLabel, fieldClass } from '../ui/Field';
import { Toggle } from '../ui/Toggle';
import { RoomFormDialog } from './RoomFormDialog';

const HOLDING = new Set(['PENDING', 'CONFIRMED', 'CHECKED_IN']);
const chip = (on: boolean) =>
  `min-h-9 rounded-lg border px-3 text-sm font-medium transition-colors ${TOUCH_TALL} ${on ? 'border-brand bg-brand text-white shadow-brand' : 'border-line bg-surface text-ink-2 hover:border-brand/30 hover:bg-ground hover:text-ink'}`;
const addMinutes = (iso: string, min: number) => new Date(Date.parse(iso) + min * 60_000).toISOString();
const clockOf = (h: number) => (h === 24 || h === 0 ? '12 AM' : `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`);

/**
 * 1.28 Rooms page → Book: a room on its own (no meeting) — a title, a day, a start time and a length; it can be
 * made a meeting later. From a room's own Book button the room is fixed; from the page's "Book a room" button
 * (`choices`) the person picks the room at the top.
 *
 * Design pass (owner, 4 Dec): one date + a start time, then length chips (15 · 30 · 45 · 60 · 90 min · Custom,
 * starting on the room's default length) — the end is always after the start. Under the times, a live line says
 * whether the room is free then (from the room's day, the same list the page shows), with a slim timeline of the
 * room's day. The server stays the final check (its rules and a booking made a moment ago).
 */
export function BookRoomDialog({
  room: firstRoom,
  choices,
  start: firstStart,
  onClose,
  onBooked,
}: {
  room: RoomOption;
  choices?: RoomOption[];
  /** The form's local value ("YYYY-MM-DDTHH:MM", room time) the booking starts at. */
  start: string;
  /** Kept for callers; the length starts on the room's default length. */
  end?: string;
  onClose: () => void;
  onBooked: () => void;
}) {
  const id = useId();
  const [roomId, setRoomId] = useState(firstRoom.id);
  const room = choices?.find((r) => r.id === roomId) ?? firstRoom;
  const tz = room.timeZone;
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(firstStart.slice(0, 10));
  const [time, setTime] = useState(firstStart.slice(11, 16));
  const [length, setLength] = useState<number | 'custom'>(firstRoom.defaultLength > 0 ? firstRoom.defaultLength : 30);
  const [endTime, setEndTime] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [isPrivate, setPrivate] = useState(false);

  const startAt = date && time ? fromLocalInputValue(`${date}T${time}`, tz) : null;
  const customEndAt = length === 'custom' && date && endTime ? fromLocalInputValue(`${date}T${endTime}`, tz) : null;
  const endAt = !startAt ? null : length === 'custom' ? customEndAt : addMinutes(startAt, length);
  const endBeforeStart = length === 'custom' && !!startAt && !!customEndAt && customEndAt <= startAt;
  const ok = !!startAt && !!endAt && !endBeforeStart;
  const minutes = ok ? Math.round((Date.parse(endAt!) - Date.parse(startAt!)) / 60_000) : null;

  // The room's day: the same query (and cache) as the Rooms page's timeline.
  const api = roomsApi(apiClient);
  const day = useQuery({ queryKey: [...ROOMS_KEY, 'day', date, ''], queryFn: () => api.day(date, null), enabled: /^\d{4}-\d{2}-\d{2}$/.test(date) });
  const roomBookings = (day.data?.bookings ?? []).filter((b) => b.roomId === room.id && HOLDING.has(b.status));
  const clash = ok ? bookingClash(roomBookings, startAt!, endAt!) : null;
  const hints = ruleHints(room, { startAt, minutes, timeZone: tz });
  const hours = dayRange([...roomBookings, ...(ok ? [{ startAt: startAt!, endAt: endAt! }] : [])].map((b) => ({ ...b, timeZone: tz })), date);
  const slot = ok ? blockOf({ startAt: startAt!, endAt: endAt! }, date, tz, hours) : null;

  const lengths = LENGTHS.includes(room.defaultLength) || room.defaultLength <= 0 ? LENGTHS : [...LENGTHS, room.defaultLength].sort((a, b) => a - b);
  function chooseLength(v: number | 'custom') {
    if (v === 'custom' && length !== 'custom' && endAt) setEndTime(toLocalInputValue(endAt, tz).slice(11, 16));
    setLength(v);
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
    mutationFn: (input: { startAt: string; endAt: string; title: string }) => api.book({ roomId: room.id, ...input, ...(isPrivate ? { private: true } : {}) }),
    onSuccess: onBooked,
  });
  function submit() {
    const why = !title.trim()
      ? 'Give the booking a title.'
      : !startAt || !endAt
        ? 'Choose the day, the start time and how long.'
        : endBeforeStart || endAt <= startAt
          ? 'The end time must be after the start time.'
          : null;
    setProblem(why);
    if (!why) book.mutate({ startAt: startAt!, endAt: endAt!, title: title.trim() });
  }
  const serverWords = book.error instanceof ApiError && book.error.message && !/^Request failed/.test(book.error.message) ? book.error.message : 'Couldn’t book the room. Please try again.';
  const error = problem ?? (book.isError ? serverWords : null);
  const hint = (h: { text: string | null; broken: boolean }) => (h.text ? <span className={`text-xs ${h.broken ? 'font-medium text-warning' : 'text-ink-3'}`}>{h.text}</span> : null);

  return (
    <RoomFormDialog title={choices ? 'Book a room' : `Book ${room.label}`} saving={book.isPending} error={error} saveLabel="Book" onSubmit={submit} onClose={onClose}>
      {/* The room: name · building, seats, equipment (and which room, from "Book a room"). */}
      <div className="rounded-xl border border-line bg-ground/60 p-3">
        {choices ? (
          <div className="space-y-1.5">
            <FieldLabel htmlFor={`${id}-r`} required>
              Room
            </FieldLabel>
            <select id={`${id}-r`} value={roomId} onChange={(e) => setRoomId(e.target.value)} className={fieldClass(false, 'w-full')}>
              {choices.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                  {r.capacity ? ` (${r.capacity} seats)` : ''}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <p className="font-semibold text-ink [overflow-wrap:anywhere]">
            {room.name} <span className="font-normal text-ink-2">· {room.buildingName}</span>
          </p>
        )}
        {room.capacity || room.floor || room.equipment.length ? (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-ink-2">
            {room.capacity ? <span className="font-medium text-ink">{room.capacity} seats</span> : null}
            {room.floor ? <span>· Floor {room.floor}</span> : null}
            {room.equipment.map((e) => (
              <span key={e} className="rounded-full border border-line bg-surface px-2 py-0.5">
                {e}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <FieldLabel htmlFor={`${id}-t`} required>
          Title
        </FieldLabel>
        <input id={`${id}-t`} dir="auto" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} className={fieldClass(false, 'w-full')} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <FieldLabel htmlFor={`${id}-d`} required>
            Date
          </FieldLabel>
          <input id={`${id}-d`} type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className={fieldClass(false, 'w-full')} />
          {hint(hints.ahead)}
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <FieldLabel htmlFor={`${id}-s`} required>
            Start time
          </FieldLabel>
          <input id={`${id}-s`} type="time" step={300} value={time} onChange={(e) => changeTime(e.target.value)} className={fieldClass(false, 'w-full')} />
          {hint(hints.open)}
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span id={`${id}-l`} className="text-sm font-medium text-ink">
            How long
          </span>
          {hint(hints.length)}
        </div>
        <div role="group" aria-labelledby={`${id}-l`} className="flex flex-wrap gap-1.5">
          {lengths.map((m) => (
            <button key={m} type="button" aria-pressed={length === m} className={chip(length === m)} onClick={() => chooseLength(m)}>
              {lengthLabel(m)}
            </button>
          ))}
          <button type="button" aria-pressed={length === 'custom'} className={chip(length === 'custom')} onClick={() => chooseLength('custom')}>
            Custom
          </button>
        </div>
        {length === 'custom' ? (
          <div className="flex flex-col gap-1.5 pt-1 sm:w-1/2 sm:pe-2">
            <FieldLabel htmlFor={`${id}-e`} required>
              End time
            </FieldLabel>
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
                The end must be after the start.
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Is the room free then? From the room's day; the server checks again when you book. */}
      <div className="space-y-2 rounded-xl border border-line p-3">
        <p role="status" aria-live="polite" className="flex items-start gap-2 text-sm">
          {!ok ? (
            <span className="text-ink-2">Choose a time to see if the room is free.</span>
          ) : day.isLoading ? (
            <span className="text-ink-2">Checking the room’s day…</span>
          ) : clash ? (
            <>
              <span aria-hidden="true" className="mt-1.5 h-2 w-2 flex-none rounded-full bg-danger" />
              <span className="font-medium text-danger">Clashes with a booking {timeRange(clash.startAt, clash.endAt, tz)} — pick another time</span>
            </>
          ) : (
            <>
              <span aria-hidden="true" className="mt-1.5 h-2 w-2 flex-none rounded-full bg-success" />
              <span className="font-medium text-success">Free {timeRange(startAt!, endAt!, tz)}</span>
            </>
          )}
        </p>
        <div aria-hidden="true">
          <div className="relative h-6 overflow-hidden rounded-md bg-ground">
            {roomBookings.map((b) => {
              const at = blockOf(b, date, tz, hours);
              return at ? <span key={b.id} className="absolute inset-y-0 bg-line" style={{ insetInlineStart: `${at.left}%`, width: `${at.width}%` }} /> : null;
            })}
            {slot ? (
              <span
                data-slot
                className={`absolute inset-y-0.5 rounded border-2 ${clash ? 'border-danger bg-danger/25' : 'border-brand bg-brand/25'}`}
                style={{ insetInlineStart: `${slot.left}%`, width: `max(${slot.width}%, 4px)` }}
              />
            ) : null}
          </div>
          <div className="mt-1 flex justify-between text-[11px] text-ink-3">
            <span>{clockOf(hours.from)}</span>
            <span>{clockOf(Math.round((hours.from + hours.to) / 2))}</span>
            <span>{clockOf(hours.to)}</span>
          </div>
        </div>
      </div>

      {room.privateAllowed !== false ? (
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-ink">Private</p>
            <p id={`${id}-p`} className="text-xs text-ink-2">
              The room’s door screen shows only “Booked”.
            </p>
          </div>
          <Toggle on={isPrivate} onChange={() => setPrivate(!isPrivate)} label="Private" describedBy={`${id}-p`} />
        </div>
      ) : null}
      {room.needsApproval ? (
        <p className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-xs font-medium text-warning">
          This room needs an administrator’s approval. The booking holds the room until then.
        </p>
      ) : null}
      <p className="text-xs text-ink-2">{zoneNote(tz)} You can make this booking a meeting later (My bookings → Make it a meeting).</p>
    </RoomFormDialog>
  );
}
