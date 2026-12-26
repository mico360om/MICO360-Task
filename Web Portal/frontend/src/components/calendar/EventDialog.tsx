import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { ApiError } from '../../lib/api-client';
import { calendarLayersApi, EVENT_KINDS, type CalEvent, type CalExternal, type EventBody, type EventKind } from '../../api/calendar-layers';
import { instantAt, minutesAt, timeLabel } from '../../lib/calendar-hours';
import { t } from '../../lib/i18n';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { FieldError, FieldLabel, fieldClass } from '../ui/Field';
import { Header, Shell } from './dialogs';
import { eventKindWord } from './LayerChip';
import { dayLabel } from './calendar-ui';

/**
 * Calendar integration (18 Dec 2026): add, see, change or delete an important event. Who may: a project's events —
 * whoever runs the project, the company's Managers and administrators; a company-wide one — the company's
 * administrators and Managers (the server decides; the dialog only offers what it was told).
 */
export type EventDialogMode = { kind: 'new'; day: string; projectId?: string | null } | { kind: 'open'; event: CalEvent };

const pad = (n: number) => String(n).padStart(2, '0');
const toTime = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
const fromTime = (v: string) => {
  const m = /^(\d{2}):(\d{2})$/.exec(v);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

function problemOf(e: unknown): string {
  return e instanceof ApiError && e.status < 500 && e.message ? e.message : t('Couldn’t save the event. Please try again.');
}

export function EventDialog({ mode, timeZone, onClose, onChanged }: { mode: EventDialogMode; timeZone: string; onClose: () => void; onChanged: () => void }) {
  const existing = mode.kind === 'open' ? mode.event : null;
  const [editing, setEditing] = useState(mode.kind === 'new');
  if (existing && !editing) return <EventView event={existing} timeZone={timeZone} onClose={onClose} onEdit={() => setEditing(true)} onChanged={onChanged} />;
  return <EventForm mode={mode} timeZone={timeZone} onClose={onClose} onChanged={onChanged} />;
}

function EventView({ event, timeZone, onClose, onEdit, onChanged }: { event: CalEvent; timeZone: string; onClose: () => void; onEdit: () => void; onChanged: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const remove = useMutation({
    mutationFn: () => calendarLayersApi(apiClient).remove(event.id),
    onSuccess: () => {
      onChanged();
      onClose();
    },
  });
  const when = eventWhen(event, timeZone);
  const scope = event.projectName ?? event.companyName;
  if (confirm) {
    return (
      <ConfirmDialog
        title={t('Delete this event?')}
        confirmLabel={t('Delete event')}
        busy={remove.isPending}
        error={remove.isError ? problemOf(remove.error) : null}
        onConfirm={() => remove.mutate()}
        onClose={() => setConfirm(false)}
      >
        {t('“{title}” will be removed from the calendar for everyone. This can’t be undone.', { title: event.title })}
      </ConfirmDialog>
    );
  }
  return (
    <Shell label={event.title} onClose={onClose}>
      <Header title={<span dir="auto">{event.title}</span>} sub={eventKindWord(event.kind)} onClose={onClose} />
      <div className="flex flex-col gap-3 overflow-y-auto px-5 py-4 text-sm">
        <p className="font-semibold text-ink">{when}</p>
        {scope ? (
          <p className="text-ink-2">
            {event.projectId ? (
              <>
                {t('Project')}: <Link to={`/projects/${event.projectId}`} className="font-semibold text-brand hover:underline" dir="auto">{scope}</Link>
              </>
            ) : (
              <>{t('Whole company: {name}', { name: scope })}</>
            )}
          </p>
        ) : null}
        {event.location ? <p className="text-ink-2">{t('Place')}: <span dir="auto" className="text-ink">{event.location}</span></p> : null}
        {event.notes ? <p dir="auto" className="whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{event.notes}</p> : null}
      </div>
      {event.canEdit ? (
        <div className="flex flex-none flex-wrap justify-between gap-2 border-t border-line px-5 py-3">
          <Button variant="ghost" onClick={() => setConfirm(true)} className="text-danger">{t('Delete')}</Button>
          <Button onClick={onEdit}>{t('Edit')}</Button>
        </div>
      ) : null}
    </Shell>
  );
}

/** When, in words: "Tue 12 Jan – Wed 13 Jan (all day)" or "Tue 12 Jan, 09:00–11:00". */
export function eventWhen(e: { allDay: boolean; start: string; end: string }, timeZone: string): string {
  if (e.allDay) {
    const first = dayLabel(e.start, { weekday: 'short', day: 'numeric', month: 'short' });
    return e.end && e.end !== e.start ? t('{first} – {last} (all day)', { first, last: dayLabel(e.end, { weekday: 'short', day: 'numeric', month: 'short' }) }) : t('{day} (all day)', { day: first });
  }
  const s = minutesAt(e.start, timeZone);
  const x = minutesAt(e.end, timeZone);
  const sDay = dayLabel(s.day, { weekday: 'short', day: 'numeric', month: 'short' });
  if (s.day === x.day) return `${sDay}, ${timeLabel(s.minutes)}–${timeLabel(x.minutes)}`;
  return `${sDay}, ${timeLabel(s.minutes)} – ${dayLabel(x.day, { weekday: 'short', day: 'numeric', month: 'short' })}, ${timeLabel(x.minutes)}`;
}

function EventForm({ mode, timeZone, onClose, onChanged }: { mode: EventDialogMode; timeZone: string; onClose: () => void; onChanged: () => void }) {
  const qc = useQueryClient();
  const id = useId();
  const e = mode.kind === 'open' ? mode.event : null;
  const startClock = e && !e.allDay ? minutesAt(e.start, timeZone) : null;
  const endClock = e && !e.allDay ? minutesAt(e.end, timeZone) : null;
  const firstDay = mode.kind === 'new' ? mode.day : e!.allDay ? e!.start : startClock!.day;
  const [title, setTitle] = useState(e?.title ?? '');
  const [kind, setKind] = useState<EventKind>(e?.kind ?? 'EVENT');
  const [allDay, setAllDay] = useState(e?.allDay ?? true);
  const [startDay, setStartDay] = useState(firstDay);
  const [endDay, setEndDay] = useState(e ? (e.allDay ? e.end : endClock!.day) : firstDay);
  const [startTime, setStartTime] = useState(startClock ? toTime(startClock.minutes) : '09:00');
  const [endTime, setEndTime] = useState(endClock ? toTime(endClock.minutes) : '10:00');
  const [location, setLocation] = useState(e?.location ?? '');
  const [notes, setNotes] = useState(e?.notes ?? '');
  const [scope, setScope] = useState(mode.kind === 'new' && mode.projectId ? `p:${mode.projectId}` : '');
  const [problem, setProblem] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  const optionsQ = useQuery({ queryKey: ['calendar', 'event-options'], queryFn: () => calendarLayersApi(apiClient).options(), enabled: mode.kind === 'new', staleTime: 60_000 });
  const options = optionsQ.data ?? { projects: [], companies: [] };
  // One choice only: taken at once.
  const onlyChoice = options.projects.length + options.companies.length === 1 ? (options.projects[0] ? `p:${options.projects[0].id}` : `c:${options.companies[0]!.id}`) : '';
  const scopeValue = scope || onlyChoice;

  const body = (): EventBody | null => {
    if (!title.trim()) return null;
    if (allDay) return { title: title.trim(), kind, allDay, start: startDay, end: endDay || startDay, location: location.trim() || null, notes: notes.trim() || null };
    const s = fromTime(startTime);
    const x = fromTime(endTime);
    if (s === null || x === null || !startDay) return null;
    return { title: title.trim(), kind, allDay, start: instantAt(startDay, s, timeZone), end: instantAt(endDay || startDay, x, timeZone), location: location.trim() || null, notes: notes.trim() || null };
  };

  const save = useMutation({
    mutationFn: async () => {
      const b = body()!;
      if (mode.kind === 'open') return calendarLayersApi(apiClient).update(mode.event.id, b);
      const [k, target] = [scopeValue.slice(0, 2), scopeValue.slice(2)];
      return calendarLayersApi(apiClient).create({ ...b, ...(k === 'p:' ? { projectId: target } : { companyId: target }) });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['calendar'] });
      onChanged();
      onClose();
    },
    onError: (err) => setProblem(problemOf(err)),
  });

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    setTried(true);
    setProblem(null);
    if (!body() || (mode.kind === 'new' && !scopeValue)) return;
    save.mutate();
  };

  const titleMissing = tried && !title.trim();
  const scopeMissing = tried && mode.kind === 'new' && !scopeValue;
  const heading = mode.kind === 'new' ? t('New event') : t('Edit event');
  return (
    <Shell label={heading} onClose={onClose} wide>
      <Header title={heading} sub={mode.kind === 'new' ? t('Shown on the Calendar of everyone in the project or company.') : undefined} onClose={onClose} />
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-col gap-3 overflow-y-auto px-5 py-4">
          <div className="flex min-w-0 flex-col gap-1">
            <FieldLabel htmlFor={`${id}-title`} required>{t('Title')}</FieldLabel>
            <input id={`${id}-title`} value={title} maxLength={200} onChange={(x) => setTitle(x.target.value)} aria-invalid={titleMissing || undefined} aria-describedby={titleMissing ? `${id}-title-err` : undefined} className={fieldClass(titleMissing)} dir="auto" />
            {titleMissing ? <FieldError id={`${id}-title-err`}>{t('Give the event a title.')}</FieldError> : null}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1">
              <FieldLabel htmlFor={`${id}-kind`}>{t('Type')}</FieldLabel>
              <select id={`${id}-kind`} value={kind} onChange={(x) => setKind(x.target.value as EventKind)} className={fieldClass(false)}>
                {EVENT_KINDS.map((k) => <option key={k} value={k}>{eventKindWord(k)}</option>)}
              </select>
            </div>
            {mode.kind === 'new' ? (
              <div className="flex min-w-0 flex-col gap-1">
                <FieldLabel htmlFor={`${id}-scope`} required>{t('For')}</FieldLabel>
                <select id={`${id}-scope`} value={scopeValue} onChange={(x) => setScope(x.target.value)} aria-invalid={scopeMissing || undefined} aria-describedby={scopeMissing ? `${id}-scope-err` : undefined} className={fieldClass(scopeMissing)} disabled={optionsQ.isLoading}>
                  <option value="">{optionsQ.isLoading ? t('Loading…') : t('Choose…')}</option>
                  {options.projects.length ? (
                    <optgroup label={t('A project')}>
                      {options.projects.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.name}</option>)}
                    </optgroup>
                  ) : null}
                  {options.companies.length ? (
                    <optgroup label={t('A whole company')}>
                      {options.companies.map((c) => <option key={c.id} value={`c:${c.id}`}>{t('{name} (everyone)', { name: c.name })}</option>)}
                    </optgroup>
                  ) : null}
                </select>
                {scopeMissing ? <FieldError id={`${id}-scope-err`}>{t('Choose a project or a company for the event.')}</FieldError> : null}
              </div>
            ) : null}
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold text-ink">
            <input type="checkbox" checked={allDay} onChange={(x) => setAllDay(x.target.checked)} className="h-4 w-4 accent-brand" />
            {t('All day')}
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1">
              <FieldLabel htmlFor={`${id}-sd`}>{allDay ? t('First day') : t('Starts')}</FieldLabel>
              <div className="flex gap-2">
                <input id={`${id}-sd`} type="date" value={startDay} onChange={(x) => {
                  const v = x.target.value;
                  setStartDay(v);
                  if (v && (!endDay || endDay < v)) setEndDay(v);
                }} className={fieldClass(false, 'min-w-0 flex-1')} />
                {allDay ? null : <input type="time" aria-label={t('Start time')} value={startTime} onChange={(x) => setStartTime(x.target.value)} className={fieldClass(false, 'w-28 flex-none')} />}
              </div>
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <FieldLabel htmlFor={`${id}-ed`}>{allDay ? t('Last day') : t('Ends')}</FieldLabel>
              <div className="flex gap-2">
                <input id={`${id}-ed`} type="date" value={endDay} min={startDay} onChange={(x) => setEndDay(x.target.value)} className={fieldClass(false, 'min-w-0 flex-1')} />
                {allDay ? null : <input type="time" aria-label={t('End time')} value={endTime} onChange={(x) => setEndTime(x.target.value)} className={fieldClass(false, 'w-28 flex-none')} />}
              </div>
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <FieldLabel htmlFor={`${id}-loc`}>{t('Place (optional)')}</FieldLabel>
            <input id={`${id}-loc`} value={location} maxLength={200} onChange={(x) => setLocation(x.target.value)} className={fieldClass(false)} dir="auto" />
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <FieldLabel htmlFor={`${id}-notes`}>{t('Notes (optional)')}</FieldLabel>
            <textarea id={`${id}-notes`} value={notes} maxLength={2000} rows={3} onChange={(x) => setNotes(x.target.value)} className={fieldClass(false, 'min-h-[5rem]')} dir="auto" />
          </div>
          {problem ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
        </div>
        <div className="flex flex-none justify-end gap-2 border-t border-line px-5 py-3">
          <Button type="button" variant="secondary" onClick={onClose}>{t('Cancel')}</Button>
          <Button type="submit" loading={save.isPending}>{mode.kind === 'new' ? t('Add event') : t('Save')}</Button>
        </div>
      </form>
    </Shell>
  );
}

/** A pasted Google / Outlook event: read-only (it's changed in that calendar). */
export function ExternalEventDialog({ event, timeZone, onClose }: { event: CalExternal; timeZone: string; onClose: () => void }) {
  return (
    <Shell label={event.title} onClose={onClose}>
      <Header title={<span dir="auto">{event.title}</span>} sub={t('From your calendar “{name}”', { name: event.calendarName })} onClose={onClose} />
      <div className="flex flex-col gap-3 px-5 py-4 text-sm">
        <p className="font-semibold text-ink">{eventWhen(event, timeZone)}</p>
        {event.location ? <p className="text-ink-2">{t('Place')}: <span dir="auto" className="text-ink">{event.location}</span></p> : null}
        <p className="text-ink-2">{t('Only you see this. Change it in the calendar it comes from.')}</p>
        <p>
          <Link to="/settings#calendar-links" className="font-semibold text-brand hover:underline">{t('Your calendars in My settings')}</Link>
        </p>
      </div>
    </Shell>
  );
}
