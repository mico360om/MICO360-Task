import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { ApiError } from '../../lib/api-client';
import { CALENDAR_LINKS_KEY, calendarLinksApi, type CalendarLink } from '../../api/calendar-layers';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Button } from '../ui/Button';
import { FieldLabel, fieldClass } from '../ui/Field';
import { LoadError } from '../ui/LoadError';
import { SettingCardTitle } from '../settings-hub/SettingCardTitle';
import { relativeTime } from '../../lib/relative-time';
import { t } from '../../lib/i18n';

/**
 * Calendar integration (18 Dec 2026): My settings → Calendar & time → Your other calendars. Paste the private
 * iCal address of a Google or Outlook calendar (up to 3); the server reads it about every 30 minutes and the
 * Calendar page shows its events — to this person only. The link is kept encrypted and never shown again.
 */
export const MAX_LINKS = 3;
const COLORS = ['#2563eb', '#16a34a', '#db2777', '#ea580c', '#7c3aed', '#0891b2'];

export function linkProblemWords(code: string | null): string {
  switch (code) {
    case 'BAD_LINK':
      return t('That doesn’t look like a calendar link. Paste the private address that starts with https:// (or webcal://).');
    case 'NOT_ALLOWED':
      return t('That address can’t be used. Use the link from Google Calendar or Outlook.');
    case 'NOT_FOUND':
      return t('Nothing was found at that link. Check the link.');
    case 'NO_ACCESS':
      return t('That calendar is private. Use its secret (private) address.');
    case 'TOO_BIG':
      return t('That calendar is too big to read (over 5 MB).');
    case 'TIMEOUT':
      return t('The calendar took too long to answer. Try again later.');
    case 'NOT_ICAL':
      return t('That link doesn’t give a calendar file. Use the iCal (.ics) address.');
    default:
      return t('Couldn’t reach that calendar. Check the link.');
  }
}

const problemOf = (e: unknown, fallback: string) => {
  if (!(e instanceof ApiError) || e.status >= 500 || !e.message) return fallback;
  // Every calendar reader busy, or one of this person's reads still going: try again shortly.
  if (e.code === 'CALENDAR_BUSY') return t('A calendar is being read. Try again in a moment.');
  return e.status === 429 ? t('Too many tries. Wait a minute and try again.') : e.message;
};

export function CalendarLinksSettings() {
  const qc = useQueryClient();
  const api = calendarLinksApi(apiClient);
  const q = useQuery({ queryKey: CALENDAR_LINKS_KEY, queryFn: () => api.list() });
  const links = Array.isArray(q.data) ? q.data : [];
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<CalendarLink | null>(null);
  const changed = () => {
    void qc.invalidateQueries({ queryKey: CALENDAR_LINKS_KEY });
    void qc.invalidateQueries({ queryKey: ['calendar', 'layers'] });
  };
  const remove = useMutation({
    mutationFn: (id: string) => api.remove(id),
    onSuccess: () => {
      setRemoving(null);
      changed();
    },
  });
  const refresh = useMutation({ mutationFn: (id: string) => api.refresh(id), onSettled: changed });

  return (
    <section data-calendar-links className="card card-pad h-full" aria-labelledby="calendar-links-heading">
      <SettingCardTitle id="calendar-links-heading" icon="week" chip={q.isSuccess && links.length ? { text: t('{count} of {max}', { count: links.length, max: MAX_LINKS }), tone: 'neutral' } : null}>
        {t('Your other calendars')}</SettingCardTitle>
      <p className="text-xs text-ink-2">
        {t('Show your Google or Outlook calendar on the Calendar page. Paste its private (secret) iCal address. Only you see these events — not your team, not the calendar feed and not MICO AI. They are read about every 30 minutes and can’t be changed here.')}</p>
      {q.isError ? (
        <div className="mt-2">
          <LoadError what={t('your calendars')} onRetry={() => void q.refetch()} />
        </div>
      ) : q.isLoading ? (
        <p className="mt-2 text-sm text-ink-2">{t('Loading…')}</p>
      ) : (
        <div className="mt-3 flex flex-col gap-2">
          {links.length ? (
            <ul className="flex flex-col gap-2" aria-label={t('Your other calendars')}>
              {links.map((l) => (
                <li key={l.id} data-calendar-link={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line px-3 py-2">
                  <span aria-hidden="true" className="h-3 w-3 flex-none rounded-full" style={{ backgroundColor: l.color }} />
                  <div className="min-w-0 flex-1">
                    <p dir="auto" className="truncate text-sm font-semibold text-ink">{l.name}</p>
                    <p className="truncate text-xs text-ink-2">
                      <span dir="ltr">{l.hint}</span>
                      {' · '}
                      {l.status === 'error' ? (
                        <span className="font-semibold text-danger">{linkProblemWords(l.problem)}</span>
                      ) : l.status === 'ok' ? (
                        t('{count} events · read {when}', { count: l.eventCount, when: l.lastOkAt ? relativeTime(l.lastOkAt) : '' })
                      ) : (
                        t('Not read yet')
                      )}
                    </p>
                  </div>
                  <div className="flex flex-none gap-1">
                    <Button size="sm" variant="secondary" loading={refresh.isPending && refresh.variables === l.id} onClick={() => refresh.mutate(l.id)} aria-label={t('Read {name} now', { name: l.name })}>
                      {t('Refresh')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => setRemoving(l)} aria-label={t('Remove {name}', { name: l.name })} className="text-danger">
                      {t('Remove')}</Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-2">{t('No calendars added yet.')}</p>
          )}
          {refresh.isError ? <p role="alert" className="text-sm text-danger">{problemOf(refresh.error, t('Couldn’t read it now. Please try again.'))}</p> : null}
          {adding ? (
            <AddLinkForm used={links.map((l) => l.color)} onDone={() => { setAdding(false); changed(); }} onCancel={() => setAdding(false)} />
          ) : links.length < MAX_LINKS ? (
            <div>
              <Button variant="secondary" onClick={() => setAdding(true)}>{t('Add a calendar')}</Button>
            </div>
          ) : (
            <p className="text-xs text-ink-2">{t('You can add up to {count} calendars. Remove one to add another.', { count: MAX_LINKS })}</p>
          )}
          <details className="text-xs text-ink-2">
            <summary className="cursor-pointer font-semibold text-brand">{t('Where do I find the link?')}</summary>
            <ul className="mt-1 list-disc space-y-1 ps-5">
              <li>{t('Google Calendar: Settings → your calendar → Integrate calendar → Secret address in iCal format.')}</li>
              <li>{t('Outlook: Settings → Calendar → Shared calendars → Publish a calendar → ICS link.')}</li>
            </ul>
          </details>
        </div>
      )}
      {removing ? (
        <ConfirmDialog
          title={t('Remove “{name}”?', { name: removing.name })}
          confirmLabel={t('Remove')}
          busy={remove.isPending}
          error={remove.isError ? t('Couldn’t remove it. Please try again.') : null}
          onConfirm={() => remove.mutate(removing.id)}
          onClose={() => setRemoving(null)}
        >
          {t('Its events leave your Calendar. The calendar itself in Google or Outlook is not changed.')}
        </ConfirmDialog>
      ) : null}
    </section>
  );
}

function AddLinkForm({ used, onDone, onCancel }: { used: string[]; onDone: () => void; onCancel: () => void }) {
  const id = useId();
  const api = calendarLinksApi(apiClient);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [color, setColor] = useState(COLORS.find((c) => !used.includes(c)) ?? COLORS[0]!);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const test = useMutation({
    mutationFn: () => api.test(url.trim()),
    onSuccess: (r) => setNote(r.ok ? { ok: true, text: t('It works: {count} events found.', { count: r.count }) } : { ok: false, text: linkProblemWords(r.problem) }),
    onError: (e) => setNote({ ok: false, text: problemOf(e, t('Couldn’t test the link. Please try again.')) }),
  });
  const add = useMutation({
    mutationFn: () => api.add({ name: name.trim(), color, url: url.trim() }),
    onSuccess: onDone,
    onError: (e) => setNote({ ok: false, text: problemOf(e, t('Couldn’t add the calendar. Please try again.')) }),
  });
  const ready = name.trim().length > 0 && url.trim().length > 0;
  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-line bg-ground/40 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) add.mutate();
      }}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <FieldLabel htmlFor={`${id}-name`} required>{t('Name')}</FieldLabel>
        <input id={`${id}-name`} value={name} maxLength={60} placeholder={t('For example: Personal')} onChange={(e) => setName(e.target.value)} className={fieldClass(false)} dir="auto" />
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <FieldLabel htmlFor={`${id}-url`} required>{t('Private iCal address')}</FieldLabel>
        <input
          id={`${id}-url`}
          value={url}
          maxLength={2000}
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://…/basic.ics"
          onChange={(e) => {
            setUrl(e.target.value);
            setNote(null);
          }}
          className={fieldClass(note ? !note.ok : false)}
          dir="ltr"
        />
        <p className="mt-1 text-xs text-ink-2">{t('Kept encrypted. It is not shown again after you add it.')}</p>
      </div>
      <fieldset>
        <legend className="mb-1 text-sm font-semibold text-ink">{t('Colour')}</legend>
        <div className="flex flex-wrap gap-2">
          {COLORS.map((c) => (
            <label key={c} className="grid h-11 w-11 cursor-pointer place-items-center rounded-full">
              <input type="radio" name={`${id}-color`} value={c} checked={color === c} onChange={() => setColor(c)} className="peer sr-only" aria-label={t('Colour {code}', { code: c })} />
              <span aria-hidden="true" className="h-7 w-7 rounded-full ring-offset-2 peer-checked:ring-2 peer-checked:ring-ink peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-brand" style={{ backgroundColor: c }} />
            </label>
          ))}
        </div>
      </fieldset>
      {note ? <p role={note.ok ? 'status' : 'alert'} className={`text-sm ${note.ok ? 'text-success' : 'text-danger'}`}>{note.text}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>{t('Cancel')}</Button>
        <Button type="button" variant="secondary" disabled={!url.trim()} loading={test.isPending} onClick={() => { setNote(null); test.mutate(); }}>{t('Test')}</Button>
        <Button type="submit" disabled={!ready} loading={add.isPending}>{t('Add calendar')}</Button>
      </div>
    </form>
  );
}
