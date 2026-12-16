import { useId, useRef, useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { roomAiApi, ROOM_EQUIPMENT, type FindResult, type FoundRoom, type RoomCriteria, type RoomEquipmentKey } from '../../api/room-ai';
import { ApiError } from '../../lib/api-client';
import { timeRange } from '../../lib/room-day';
import { lengthLabel, seatsLabel } from '../../lib/room-booking';
import { TOUCH_TALL } from '../../lib/touch';
import { fieldClass } from '../ui/Field';
import { FacilityIcon } from './room-facilities';
import { msg, t } from '../../lib/i18n';
import { intlLocale } from '../../lib/i18n/format';

/** Plain names for the equipment words the finder understands. */
export const EQUIPMENT_LABEL: Record<RoomEquipmentKey, string> = {
  screen: msg('Screen'),
  projector: msg('Projector'),
  video: msg('Video call'),
  phone: msg('Conference phone'),
  mic: msg('Microphones'),
  whiteboard: msg('Whiteboard'),
  flipchart: msg('Flip chart'),
  access: msg('Wheelchair access'),
};
const LENGTH_CHOICES = [15, 30, 45, 60, 90, 120, 180, 240];
const CHIP = `min-h-9 rounded-full border px-3 text-xs font-medium transition-colors ${TOUCH_TALL}`;
const chip = (on: boolean) =>
  `${CHIP} ${on ? 'border-brand bg-brand text-white' : 'border-line bg-surface text-ink-2 hover:border-brand/30 hover:bg-ground hover:text-ink'}`;
const dayLabel = (key: string) =>
  new Intl.DateTimeFormat(intlLocale(), {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(`${key}T12:00:00Z`));
const errorText = (err: unknown) =>
  err instanceof ApiError && err.message && !/^Request failed/.test(err.message) ? err.message : t('Couldn’t look for rooms. Please try again.');

/**
 * Room AI (owner, 16 Dec 2026): "Find a room" — type what you need ("Room for 8 people tomorrow afternoon with a
 * screen"). The simple reading shows at once; when AI is set up it reads the request again and the list follows.
 * The details it understood are chips to change; the server works out which rooms are free and allowed, best first.
 */
export function RoomFinder({ onBook, compact = false }: { onBook: (match: FoundRoom, criteria: RoomCriteria) => void; compact?: boolean }) {
  const id = useId();
  const api = roomAiApi(apiClient);
  const [text, setText] = useState('');
  const [result, setResult] = useState<FindResult | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  // The newest request wins (a slow AI answer for an older text is dropped).
  const asked = useRef(0);

  const find = useMutation({
    mutationFn: (input: { text?: string; criteria?: RoomCriteria; ai?: boolean }) => api.find(input),
  });

  function run(e?: FormEvent) {
    e?.preventDefault();
    const typed = text.trim();
    if (!typed) return;
    const n = ++asked.current;
    find.mutate(
      { text: typed },
      {
        onSuccess: (r) => {
          if (n !== asked.current) return;
          setResult(r);
          if (!r.aiAvailable) return;
          setAiBusy(true);
          api
            .find({ text: typed, ai: true })
            .then((better) => n === asked.current && setResult(better))
            .catch(() => undefined)
            .finally(() => n === asked.current && setAiBusy(false));
        },
      },
    );
  }
  function edit(change: Partial<RoomCriteria>) {
    if (!result) return;
    const criteria = { ...result.criteria, ...change };
    const n = ++asked.current;
    setAiBusy(false);
    setResult({ ...result, criteria });
    find.mutate({ criteria }, { onSuccess: (r) => n === asked.current && setResult(r) });
  }
  const c = result?.criteria;
  const toggle = (k: RoomEquipmentKey) =>
    c &&
    edit({
      equipment: c.equipment.includes(k) ? c.equipment.filter((x) => x !== k) : [...c.equipment, k],
    });

  return (
    <section
      aria-labelledby={`${id}-h`}
      className={compact ? 'space-y-3 rounded-xl border border-line p-3' : 'card mb-4 space-y-3 p-3 sm:p-4'}
      data-room-finder
    >
      <form onSubmit={run} className="space-y-1.5">
        <label id={`${id}-h`} htmlFor={`${id}-q`} className={compact ? 'text-sm font-medium text-ink' : 'font-display text-base font-bold text-ink'}>
          {compact ? t('Describe what you need') : t('Find a room')} <span className="text-xs font-normal text-ink-3">{t('(optional)')}</span>
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            id={`${id}-q`}
            dir="auto"
            value={text}
            maxLength={300}
            onChange={(e) => setText(e.target.value)}
            placeholder={t('Room for 8 people tomorrow afternoon with a screen')}
            className={fieldClass(false, 'min-w-0 flex-1')}
          />
          <button
            type="submit"
            disabled={!text.trim() || find.isPending}
            className={`rounded-lg bg-brand px-4 text-sm font-semibold text-white shadow-brand disabled:opacity-50 ${TOUCH_TALL} min-h-10`}
          >
            {find.isPending && !result ? t('Looking…') : t('Find')}
          </button>
        </div>
        <p className="text-xs text-ink-3">{t('English or Arabic — a day, a time, how many people and what the room needs.')}</p>
      </form>

      {find.isError ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {errorText(find.error)}
        </p>
      ) : null}

      {c ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-2" aria-label={t('What we understood')} role="group">
            <label className="flex flex-col gap-1 text-xs text-ink-2">
              {t('Day')}<input
                type="date"
                value={c.date}
                onChange={(e) => e.target.value && edit({ date: e.target.value })}
                className={fieldClass(false, 'min-h-9 py-1 text-sm')}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-ink-2">
              {t('From')}<input
                type="time"
                step={900}
                value={c.start}
                onChange={(e) => e.target.value && edit({ start: e.target.value })}
                className={fieldClass(false, 'min-h-9 py-1 text-sm')}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-ink-2">
              {t('How long')}<select value={c.minutes} onChange={(e) => edit({ minutes: Number(e.target.value) })} className={fieldClass(false, 'min-h-9 py-1 text-sm')}>
                {[...new Set([...LENGTH_CHOICES, c.minutes])]
                  .sort((a, b) => a - b)
                  .map((m) => (
                    <option key={m} value={m}>
                      {lengthLabel(m)}
                    </option>
                  ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-ink-2">
              {t('People')}<input
                type="number"
                min={1}
                max={500}
                value={c.people ?? ''}
                onChange={(e) =>
                  edit({
                    people: e.target.value ? Math.max(1, Math.round(Number(e.target.value))) : null,
                  })
                }
                className={fieldClass(false, 'min-h-9 w-20 py-1 text-sm')}
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('The room needs')}>
            {ROOM_EQUIPMENT.map((k) => (
              <button key={k} type="button" aria-pressed={c.equipment.includes(k)} className={`${chip(c.equipment.includes(k))} inline-flex items-center gap-1.5`} onClick={() => toggle(k)}>
                <FacilityIcon item={EQUIPMENT_LABEL[k]} className="h-4 w-4" />
                {t(EQUIPMENT_LABEL[k])}
              </button>
            ))}
          </div>
          {result?.note ? (
            <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs font-medium text-warning" dir="auto">
              {result.note}
            </p>
          ) : null}
          <p role="status" aria-live="polite" className="text-xs text-ink-3">
            {aiBusy ? t('Checking your request with AI…') : result?.source === 'ai' ? t('Read with AI — check the details above.') : ''}
          </p>

          {result!.matches.length ? (
            <ul className="divide-y divide-line rounded-xl border border-line" aria-label={t('Rooms that fit')}>
              {result!.matches.map((m, i) => (
                <li key={m.roomId} className="flex flex-wrap items-center justify-between gap-3 p-3" data-match={m.room.name}>
                  <div className="min-w-0">
                    <p className="font-semibold text-ink [overflow-wrap:anywhere]">
                      <bdi>{m.room.label}</bdi>
                      {i === 0 ? <span className="ms-2 rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-semibold text-success">{t('Best fit')}</span> : null}
                    </p>
                    <p className="text-xs text-ink-2">
                      {dayLabel(c.date)} · {timeRange(m.startAt, m.endAt, m.room.timeZone)}
                      {m.room.capacity ? ` · ${seatsLabel(m.room.capacity)}` : ''}
                      {m.room.needsApproval ? ` · ${t('needs approval')}` : ''}
                    </p>
                    {m.fits.length ? <p dir="auto" className="text-xs text-ink-3">{m.fits.join(' · ')}</p> : null}
                    {m.missing.length ? <p dir="auto" className="text-xs text-warning">{t('No {things}', { things: m.missing.join(', ').toLowerCase() })}</p> : null}
                  </div>
                  <button
                    type="button"
                    className={`rounded-lg border border-brand/30 bg-brand/5 px-3 text-sm font-semibold text-brand hover:bg-brand hover:text-white min-h-10 ${TOUCH_TALL}`}
                    onClick={() => onBook(m, c)}
                  >
                    {t('Book')}</button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-lg bg-ground px-3 py-2 text-sm text-ink-2">
              {t('No room you can book is free for that. Try another time, fewer people or less equipment.')}</p>
          )}
        </div>
      ) : null}
    </section>
  );
}
