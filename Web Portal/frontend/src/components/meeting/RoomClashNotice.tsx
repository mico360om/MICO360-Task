import type { Meeting } from '../../api/meetings';
import { Button } from '../ui/Button';

/**
 * 1.28 Meeting rooms: on a meeting whose room someone else had booked for its time (a repeat made later, or a
 * save at the same moment), the plain notice — and for its organizers, Pick another room (the Edit form).
 */
export function RoomClashNotice({ meeting, onPick }: { meeting: Meeting; onPick: () => void }) {
  if (meeting.status === 'CANCELLED' || meeting.roomBooking?.status !== 'CLASH') return null;
  return (
    <div role="status" className="mb-4 flex flex-col gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning sm:flex-row sm:items-center sm:justify-between">
      <span>No room: {meeting.roomBooking.clashNote ?? 'the room was booked by someone else for this time.'}</span>
      {meeting.canManage !== false ? (
        <Button size="sm" variant="secondary" onClick={onPick} className="shrink-0 [@media(pointer:coarse)]:!min-h-11">
          Pick another room
        </Button>
      ) : null}
    </div>
  );
}
