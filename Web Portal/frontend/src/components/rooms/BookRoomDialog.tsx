import { useId, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { roomsApi, type RoomOption } from '../../api/rooms';
import { ApiError } from '../../lib/api-client';
import { fromLocalInputValue } from '../../lib/meetingFormat';
import { useDateSettings } from '../../lib/useDatePrefs';
import { todayKey } from '../../lib/due-date';
import { FieldLabel, fieldClass } from '../ui/Field';
import { DateTimeField } from '../ui/DateTimeField';
import { RoomFormDialog } from './RoomFormDialog';

/** 1.28 Rooms page → Book: a room on its own (no meeting) — a title and a time; it can be made a meeting later. */
export function BookRoomDialog({ room, start: firstStart, end: firstEnd, onClose, onBooked }: { room: RoomOption; start: string; end: string; onClose: () => void; onBooked: () => void }) {
  const id = useId();
  const { weekStart } = useDateSettings();
  const tz = room.timeZone;
  const [title, setTitle] = useState('');
  const [start, setStart] = useState(firstStart);
  const [end, setEnd] = useState(firstEnd);
  const [problem, setProblem] = useState<string | null>(null);
  const [isPrivate, setPrivate] = useState(false);
  const book = useMutation({
    mutationFn: (input: { startAt: string; endAt: string; title: string }) => roomsApi(apiClient).book({ roomId: room.id, ...input, ...(isPrivate ? { private: true } : {}) }),
    onSuccess: onBooked,
  });
  function submit() {
    const startAt = fromLocalInputValue(start, tz);
    const endAt = fromLocalInputValue(end, tz);
    const why = !title.trim() ? 'Give the booking a title.' : !startAt || !endAt ? 'Choose when the booking starts and ends.' : endAt <= startAt ? 'The end time must be after the start time.' : null;
    setProblem(why);
    if (!why) book.mutate({ startAt: startAt!, endAt: endAt!, title: title.trim() });
  }
  const serverWords = book.error instanceof ApiError && book.error.message && !/^Request failed/.test(book.error.message) ? book.error.message : 'Couldn’t book the room. Please try again.';
  const error = problem ?? (book.isError ? serverWords : null);
  return (
    <RoomFormDialog title={`Book ${room.label}`} saving={book.isPending} error={error} saveLabel="Book" onSubmit={submit} onClose={onClose}>
      <div className="space-y-1.5">
        <FieldLabel htmlFor={`${id}-t`} required>
          Title
        </FieldLabel>
        <input id={`${id}-t`} dir="auto" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} className={fieldClass(false, 'w-full')} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <span id={`${id}-s`} className="text-sm font-medium text-ink">Starts</span>
          <DateTimeField label="Starts" labelId={`${id}-s`} value={start} onChange={setStart} today={todayKey(tz)} weekStart={weekStart} />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <span id={`${id}-e`} className="text-sm font-medium text-ink">Ends</span>
          <DateTimeField label="Ends" labelId={`${id}-e`} value={end} onChange={setEnd} today={todayKey(tz)} weekStart={weekStart} fill={start} />
        </div>
      </div>
      {room.privateAllowed !== false ? (
        <label className="flex min-h-10 items-center gap-2 text-sm text-ink [@media(pointer:coarse)]:min-h-11">
          <input type="checkbox" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} className="h-4 w-4 accent-brand" />
          Private — the room’s door screen shows only “Booked”
        </label>
      ) : null}
      {room.needsApproval ? <p className="text-xs font-medium text-warning">This room needs an administrator’s approval. The booking holds the room until then.</p> : null}
      <p className="text-xs text-ink-2">Times are {tz} time. You can make this booking a meeting later (My bookings → Make it a meeting).</p>
    </RoomFormDialog>
  );
}
