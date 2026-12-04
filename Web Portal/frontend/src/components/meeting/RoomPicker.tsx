import { useId } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { roomsApi, ROOMS_KEY, type RoomOption } from '../../api/rooms';
import { FieldLabel, fieldClass } from '../ui/Field';
import { RoomCover, RoomDetailsButton } from '../rooms/RoomDetailsDialog';
import { SeatingDrawing, seatingStyleLabel } from '../rooms/seating-styles';

/**
 * 1.28 Meeting rooms: the meeting form's Room. Lists the rooms the person may book, each free or busy at the
 * meeting's time (the meeting's own booking doesn't count), with its seats; a busy room can't be picked. Warns
 * when there are more people than seats, and when the meeting's own room is taken at a new time. Nothing is
 * shown when there are no rooms to book. Someone who may not change the room sees its name only.
 */
export function RoomPicker({
  value,
  startAt,
  endAt,
  meetingId,
  bookingId = null,
  attendeeCount,
  disabled = false,
  currentLabel = null,
  onChange,
}: {
  value: string | null;
  /** ISO times; the end may be empty (then an hour is checked). */
  startAt: string | null;
  endAt: string | null;
  meetingId: string | null;
  /** "Make it a meeting": the room-only booking the meeting takes over (not in its own way). */
  bookingId?: string | null;
  attendeeCount: number;
  disabled?: boolean;
  currentLabel?: string | null;
  onChange: (roomId: string | null, room: RoomOption | null) => void;
}) {
  const id = useId();
  const end = endAt ?? (startAt ? new Date(Date.parse(startAt) + 3600_000).toISOString() : null);
  // 1.28 stage 1b: a room is booked for up to 24 hours — a longer meeting says so instead of the list vanishing.
  const tooLong = !!startAt && !!end && Date.parse(end) - Date.parse(startAt) > 24 * 3600_000;
  const rooms = useQuery({
    queryKey: [...ROOMS_KEY, 'availability', startAt, end, meetingId, bookingId],
    queryFn: () => roomsApi(apiClient).availability({ startAt: startAt!, endAt: end!, meetingId, bookingId }),
    enabled: !disabled && !tooLong && !!startAt && !!end && Date.parse(end) > Date.parse(startAt),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });

  if (disabled) {
    if (!value) return null;
    return (
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-ink">Room</span>
        <p className="rounded-lg border border-line bg-ground px-3 py-2 text-sm text-ink">{currentLabel}</p>
        <p className="text-xs text-ink-2">Only the meeting’s organizers can change the room.</p>
      </div>
    );
  }
  if (tooLong) {
    return (
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-ink">Room</span>
        <p className="text-xs text-ink-2">A room can be booked for up to 24 hours — shorten the meeting to pick a room.</p>
      </div>
    );
  }
  const list = rooms.data ?? [];
  // 1.28 stage 1b: the meeting's own room stays a choice even when this person couldn't book it themselves.
  const keepCurrent = !!value && !list.some((r) => r.id === value) && !!currentLabel;
  if (!list.length && !keepCurrent) return null;
  const chosen = list.find((r) => r.id === value) ?? null;
  const tooSmall = chosen?.capacity != null && attendeeCount > chosen.capacity;
  const hintId = `${id}-hint`;
  const approvalId = `${id}-approval`;
  // QA 1.28: an approval room says so here too, as the Book dialog does.
  const needsApproval = !!chosen?.needsApproval && chosen.free;
  const describedBy = [chosen && (tooSmall || !chosen.free) ? hintId : null, needsApproval ? approvalId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel htmlFor={id}>Room</FieldLabel>
      <select
        id={id}
        value={value ?? ''}
        aria-describedby={describedBy}
        onChange={(e) => {
          if (keepCurrent && e.target.value === value) return;
          const room = list.find((r) => r.id === e.target.value) ?? null;
          onChange(room?.id ?? null, room);
        }}
        className={fieldClass(!!chosen && !chosen.free, 'w-full')}
      >
        <option value="">No room</option>
        {keepCurrent ? <option value={value!}>{currentLabel} — this meeting’s room</option> : null}
        {list.map((r) => (
          <option key={r.id} value={r.id} disabled={!r.free && r.id !== value}>
            {[r.label, r.capacity ? `${r.capacity} seats` : null, r.free ? 'Free' : r.busyWith].filter(Boolean).join(' — ')}
          </option>
        ))}
      </select>
      {chosen && !chosen.free ? (
        <p id={hintId} role="alert" className="text-xs font-medium text-danger">
          {chosen.label} is booked at this time ({chosen.busyWith}) — pick another time or room.
        </p>
      ) : tooSmall ? (
        <p id={hintId} className="text-xs font-medium text-warning">
          {chosen!.label} has {chosen!.capacity} seats — fewer than the {attendeeCount} people in this meeting.
        </p>
      ) : null}
      {needsApproval ? (
        <p id={approvalId} className="text-xs font-medium text-warning">
          This room needs an administrator’s approval. The booking holds the room until then.
        </p>
      ) : null}
      {chosen ? <RoomPreviewCard room={chosen} /> : null}
    </div>
  );
}

/** 1.29 room details: the picked room at a glance — its cover, seats and seating style, and its details. */
function RoomPreviewCard({ room }: { room: RoomOption }) {
  const style = seatingStyleLabel(room.seatingStyle);
  return (
    <div data-room-preview className="flex items-center gap-3 rounded-xl border border-line bg-ground/60 p-2">
      <RoomCover url={room.coverUrl} className="h-14 w-20" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-ink">
          <bdi>{room.label}</bdi>
        </p>
        <p className="flex items-center gap-1.5 text-xs text-ink-2">
          {style ? <SeatingDrawing style={room.seatingStyle ?? null} className="h-4 w-6 flex-none" /> : null}
          {[room.capacity ? `${room.capacity} seats` : null, style ? `${style} style` : null].filter(Boolean).join(' · ') || 'No layout given'}
        </p>
      </div>
      <RoomDetailsButton room={room} className="tap flex-none rounded-lg px-2 py-1.5 text-xs font-semibold text-brand hover:bg-surface hover:underline">
        Room details
      </RoomDetailsButton>
    </div>
  );
}
