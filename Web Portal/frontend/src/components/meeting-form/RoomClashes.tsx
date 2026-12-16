import { useId } from 'react';
import { Link } from 'react-router-dom';
import type { RoomClashInfo } from '../../api/rooms';
import { Button } from '../ui/Button';
import { t } from '../../lib/i18n';
import { intlLocale } from '../../lib/i18n/format';

/**
 * 1.28 Meeting rooms: shown in the meeting form's place after a save when some of a repeating meeting's dates
 * couldn't get their room (someone else has it then). The meetings are saved; each date opens to pick another
 * room. Done goes on.
 */
export function RoomClashes({ clashes, timeZone, onDone, onOpen }: { clashes: RoomClashInfo[]; timeZone: string; onDone: () => void; /** A date opened: close the form, so it doesn't stay over the other meeting. */ onOpen?: () => void }) {
  const headingId = useId();
  const when = (iso: string) =>
    new Intl.DateTimeFormat(intlLocale(), { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso)).replace(',', '');
  return (
    <section aria-labelledby={headingId} className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 sm:p-6">
        <h2 id={headingId} className="font-display text-xl font-bold text-ink">
          {t('These dates have no room')}</h2>
        <p className="text-sm text-ink-2">{t('The meeting is saved. Someone else had booked the room for these dates — open each one to pick another room.')}</p>
        <ul className="divide-y divide-line rounded-xl border border-line">
          {clashes.map((c) => (
            <li key={c.meetingId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <Link to={`/meetings/${c.meetingId}`} onClick={onOpen} className="min-h-10 content-center font-medium text-brand underline-offset-2 hover:underline touch-wide:min-h-11">
                {when(c.startAt)}
              </Link>
              <span dir="auto" className="text-sm text-ink-2">{t('{room} is taken', { room: c.roomLabel })}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-none justify-end border-t border-line px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-6">
        <Button onClick={onDone} className="!min-h-[44px] sm:min-w-[8rem]">
          {t('Done', undefined, 'button')}</Button>
      </div>
    </section>
  );
}
