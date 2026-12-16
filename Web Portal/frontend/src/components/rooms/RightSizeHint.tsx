import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { roomAiApi } from '../../api/room-ai';
import type { RoomOption } from '../../api/rooms';
import { TOUCH_TALL } from '../../lib/touch';
import { plural, t as tx } from '../../lib/i18n';

/** The same rule as the server's (room-find.ts wantsSmaller): ask only when the room is clearly too big. */
export const roomTooBig = (capacity: number | null | undefined, people: number | null | undefined) =>
  !!capacity && !!people && people > 0 && people <= capacity * 0.4 && capacity - people >= 4;

/**
 * Room AI (owner, 16 Dec 2026): "A smaller room is free: Meeting Room 2 (4 seats) — Switch". A gentle hint when the
 * room is much bigger than the group and a smaller suitable room in the same building is free then. Never blocks.
 */
export function RightSizeHint({
  room,
  startAt,
  endAt,
  people,
  bookingId,
  meetingId,
  onSwitch,
}: {
  room: Pick<RoomOption, 'id' | 'capacity'>;
  startAt: string | null;
  endAt: string | null;
  people: number | null;
  bookingId?: string;
  meetingId?: string;
  onSwitch: (room: RoomOption) => void;
}) {
  // Typing a number or moving the time asks once things settle.
  const [ask, setAsk] = useState<{
    startAt: string;
    endAt: string;
    people: number;
  } | null>(null);
  const big = roomTooBig(room.capacity, people);
  useEffect(() => {
    if (!big || !startAt || !endAt || !people) return setAsk(null);
    const t = window.setTimeout(() => setAsk({ startAt, endAt, people }), 400);
    return () => window.clearTimeout(t);
  }, [big, startAt, endAt, people]);
  const hint = useQuery({
    queryKey: ['room-right-size', room.id, ask, bookingId ?? null, meetingId ?? null],
    queryFn: () =>
      roomAiApi(apiClient).rightSize({
        roomId: room.id,
        ...ask!,
        ...(bookingId ? { bookingId } : {}),
        ...(meetingId ? { meetingId } : {}),
      }),
    enabled: !!ask,
    staleTime: 30_000,
  });
  const s = ask && big ? hint.data : null;
  if (!s) return null;
  const [before, after] = (
    s.capacity
      ? plural(s.capacity, { one: 'A smaller room is free: {room} ({count} seats)', other: 'A smaller room is free: {room} ({count} seats)' }, { room: '\u0000' })
      : tx('A smaller room is free: {room}', { room: '\u0000' })
  ).split('\u0000');
  return (
    <p
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-brand/20 bg-brand/5 px-3 py-2 text-sm text-ink"
      data-right-size
    >
      <span>
        {before}
        <strong dir="auto">{s.name}</strong>
        {after}
      </span>
      <button type="button" className={`rounded-md px-2 font-semibold text-brand hover:underline min-h-9 ${TOUCH_TALL}`} onClick={() => onSwitch(s)}>
        {tx('Switch')}</button>
    </p>
  );
}
