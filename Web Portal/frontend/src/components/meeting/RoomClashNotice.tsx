import type { Meeting } from '../../api/meetings';
import { Button } from '../ui/Button';

/**
 * 1.28 Meeting rooms: on a meeting whose room someone else had booked for its time (a repeat made later, or a
 * save at the same moment), the plain notice — and for its organizers, Pick another room (the Edit form).
 * Stage 1b: a room booking waiting for an administrator ("Pending approval"), and one declined (with the reason).
 */
export function RoomClashNotice({ meeting, onPick }: { meeting: Meeting; onPick: () => void }) {
  const status = meeting.roomBooking?.status;
  if (meeting.status === 'CANCELLED' || !status) return null;
  if (status === 'PENDING') {
    return (
      <div role="status" className="mb-4 rounded-lg bg-ground px-3 py-2 text-sm text-ink">
        <span className="font-semibold">Pending approval:</span> {meeting.room?.label ?? 'the room'} is held for this meeting until an administrator approves it.
      </div>
    );
  }
  if (status !== 'CLASH' && status !== 'DECLINED') return null;
  const text =
    status === 'DECLINED'
      ? `the room booking was declined${meeting.roomBooking?.declineReason ? ` — ${meeting.roomBooking.declineReason}` : ''}.`
      : (meeting.roomBooking?.clashNote ?? 'the room was booked by someone else for this time.');
  return (
    <div role="status" className="mb-4 flex flex-col gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning sm:flex-row sm:items-center sm:justify-between">
      <span>No room: {text}</span>
      {meeting.canManage !== false ? (
        <Button size="sm" variant="secondary" onClick={onPick} className="shrink-0 [@media(pointer:coarse)]:!min-h-11">
          Pick another room
        </Button>
      ) : null}
    </div>
  );
}
