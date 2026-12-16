import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { meetingsApi, ACTION_STATUS_LABELS, type ImportCounts, type ImportPreview, type ImportSource } from '../../api/meetings';
import { apiClient } from '../../api/client';
import { useDialog } from '../../hooks/useDialog';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { ModalPortal } from '../ui/ModalPortal';
import { Button } from '../ui/Button';
import { SearchableSelect } from '../ui/SearchableSelect';
import { DayPickerButton } from '../ui/DateTimeField';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { fieldClass } from '../ui/Field';
import { peopleOptions, userName, type MeetingPageUser } from './kit';
import { meetingFailure } from './meeting-actions';
import { formatMeetingDay } from '../../lib/meetingFormat';
import { dueDayKey, todayKey } from '../../lib/due-date';
import { dayText } from '../../lib/i18n/day-words-l10n';
import { useDateSettings } from '../../lib/useDatePrefs';
import { msg, plural, t } from '../../lib/i18n';
import { fmtList } from '../../lib/i18n/format';

/** The page's notice after an import: what came in, and what was left out as already there. */
export function importSummary(c: ImportCounts, fromTitle: string): string {
  const parts = [
    c.actionItems && plural(c.actionItems, { one: '{count} action item', other: '{count} action items' }),
    c.agendaItems && plural(c.agendaItems, { one: '{count} agenda item', other: '{count} agenda items' }),
    c.attendees && plural(c.attendees, { one: '{count} person', other: '{count} people' }),
    c.discussion && plural(c.discussion, { one: '{count} discussion point', other: '{count} discussion points' }),
    c.decisions && plural(c.decisions, { one: '{count} decision', other: '{count} decisions' }),
  ].filter((p): p is string => !!p);
  if (!parts.length) return t('Nothing new to import from “{title}”: everything chosen was already in this meeting.', { title: fromTitle });
  const left = c.skipped ? ` ${plural(c.skipped, { one: '{count} was already in this meeting.', other: '{count} were already in this meeting.' })}` : '';
  return `${t('Imported {items} from “{title}”.', { items: fmtList(parts), title: fromTitle })}${left}`;
}

const RELATED: Record<NonNullable<ImportSource['related']>, string> = { series: msg('Same series'), project: msg('Same project') };
const ALREADY = msg('Already in this meeting');

/** Keys of what is ticked: a: person, g: agenda topic, x: action item, d: discussion point, c: decision. */
type Key = `${'a' | 'g' | 'x' | 'd' | 'c'}:${string}`;

function defaults(p: ImportPreview): Set<Key> {
  const on = new Set<Key>();
  for (const a of p.attendees) if (!a.already && a.invitable) on.add(`a:${a.id}`);
  for (const g of p.agendaItems) if (!g.already) on.add(`g:${g.id}`);
  // Owner: open action items come ticked, finished ones unticked.
  for (const x of p.actionItems) if (!x.already && !x.done) on.add(`x:${x.id}`);
  if (!p.finalMinutesLocked) {
    for (const d of p.discussion) if (!d.already) on.add(`d:${d.index}`);
    for (const c of p.decisions) if (!c.already) on.add(`c:${c.index}`);
  }
  return on;
}

/**
 * Import from previous MOM (owner, 2–3 Dec 2026): search and pick an earlier meeting, see what it has, tick
 * what to bring in. People go to the attendee list, topics to the agenda, action items to the action items
 * (owner and due date can be changed here), discussion points and decisions to the Final MOM draft. What is
 * already in this meeting is shown, not tickable. The earlier meeting is never changed.
 */
export function MomImportDialog({
  meetingId,
  directory,
  timeZone,
  onClose,
  onDone,
}: {
  meetingId: string;
  directory: MeetingPageUser[];
  timeZone: string;
  onClose: () => void;
  onDone: (counts: ImportCounts, fromTitle: string) => void;
}) {
  const dialogRef = useDialog(onClose);
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const q = useDebouncedValue(query, 250);
  const sourcesQ = useQuery({ queryKey: ['meeting', meetingId, 'import-sources', q.trim()], queryFn: () => meetingsApi(apiClient).importSources(meetingId, q), enabled: !sourceId });
  const previewQ = useQuery({
    queryKey: ['meeting', meetingId, 'import-preview', sourceId],
    queryFn: () => meetingsApi(apiClient).importPreview(meetingId, sourceId!),
    enabled: !!sourceId,
    staleTime: 0,
    gcTime: 0,
  });
  const preview = previewQ.data;
  const [ticked, setTicked] = useState<Set<Key>>(new Set());
  const [edits, setEdits] = useState<Record<string, { assigneeId?: string; day?: string }>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!preview) return;
    setTicked(defaults(preview));
    setEdits({});
  }, [preview]);

  const { weekStart } = useDateSettings();
  const today = todayKey(timeZone);
  const owners = useMemo(() => peopleOptions(directory, t('Unassigned')), [directory]);
  const toggle = (k: Key) => setTicked((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  const importMut = useMutation({
    mutationFn: () => {
      const p = preview!;
      const has = (k: Key) => ticked.has(k);
      return meetingsApi(apiClient).importFrom(meetingId, {
        sourceId: p.source.id,
        attendeeIds: p.attendees.filter((a) => has(`a:${a.id}`)).map((a) => a.id),
        agendaItemIds: p.agendaItems.filter((g) => has(`g:${g.id}`)).map((g) => g.id),
        actionItems: p.actionItems.filter((x) => has(`x:${x.id}`)).map((x) => {
          const e = edits[x.id] ?? {};
          return {
            id: x.id,
            assigneeId: e.assigneeId !== undefined ? e.assigneeId || null : x.assigneeId,
            // A due date is a calendar day (UTC midnight), as everywhere else.
            dueDate: e.day !== undefined ? (e.day ? `${e.day}T00:00:00.000Z` : null) : x.dueDate,
          };
        }),
        discussion: p.discussion.filter((d) => has(`d:${d.index}`)).map((d) => d.index),
        decisions: p.decisions.filter((c) => has(`c:${c.index}`)).map((c) => c.index),
      });
    },
    onSuccess: (counts) => onDone(counts, preview!.source.title),
    onError: (err) => setError(meetingFailure(err, t('Couldn’t import from that meeting.'))),
  });

  const count = ticked.size;
  const sources = Array.isArray(sourcesQ.data) ? sourcesQ.data : [];
  const empty = !!preview && !preview.attendees.length && !preview.agendaItems.length && !preview.actionItems.length && !preview.discussion.length && !preview.decisions.length;

  return (
    <ModalPortal>
      <div className={dialogLayer('form')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={importMut.isPending ? undefined : onClose} aria-hidden="true" />
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="mom-import-title" className={`card relative flex ${dialogPanel('form')} animate-scale-in flex-col overflow-hidden`}>
          <div className="border-b border-line px-5 py-4">
            <h2 id="mom-import-title" className="font-display text-lg font-semibold text-ink">{t('Import from previous MOM')}</h2>
            <p className="mt-0.5 text-sm text-ink-2">
              {preview ? (
                (() => {
                  const [a, b] = t('From {title}, {day}. Everything you bring in can be changed afterwards; that meeting stays as it is.', { title: '\u0000', day: formatMeetingDay(preview.source.startAt, timeZone) }).split('\u0000');
                  return <>{a}<bdi className="font-medium text-ink">{preview.source.title}</bdi>{b}</>;
                })()
              ) : (
                t('Pick an earlier meeting, then choose what to bring into this one.')
              )}
            </p>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-4">
            {!sourceId ? (
              <div className="flex flex-col gap-3">
                <input
                  type="search"
                  aria-label={t('Search meetings')}
                  placeholder={t('Search by meeting or project name')}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className={fieldClass(false)}
                />
                {sourcesQ.isLoading ? (
                  <div className="flex flex-col gap-2" aria-busy="true">
                    <div className="skeleton h-12 w-full" />
                    <div className="skeleton h-12 w-full" />
                  </div>
                ) : sourcesQ.isError ? (
                  <p role="alert" className="text-sm text-danger">
                    {meetingFailure(sourcesQ.error, t('Couldn’t load the meetings.'))}{' '}
                    <button type="button" onClick={() => void sourcesQ.refetch()} className="font-semibold underline">{t('Retry')}</button>
                  </p>
                ) : sources.length === 0 ? (
                  <p className="rounded-lg bg-ground px-3 py-3 text-sm text-ink-2">{q.trim() ? t('No meetings match that search.') : t('There are no other meetings you can open yet.')}</p>
                ) : (
                  <ul className="flex flex-col divide-y divide-line rounded-lg border border-line" aria-label={t('Meetings to import from')}>
                    {sources.map((s) => (
                      <li key={s.id}>
                        <button type="button" onClick={() => setSourceId(s.id)} className="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-start hover:bg-ground focus-visible:bg-ground">
                          <span className="min-w-0 flex-1">
                            <bdi className="block truncate text-sm font-medium text-ink">{s.title}</bdi>
                            <span className="block truncate text-xs text-ink-3">
                              {formatMeetingDay(s.startAt, timeZone)}
                              {s.projectName ? <> · <bdi>{s.projectName}</bdi></> : null}
                            </span>
                          </span>
                          {s.related ? <span className="shrink-0 rounded bg-brand/10 px-1.5 py-0.5 text-[11px] font-medium text-brand">{t(RELATED[s.related])}</span> : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : previewQ.isLoading ? (
              <div className="flex flex-col gap-2" aria-busy="true">
                <div className="skeleton h-4 w-2/3" />
                <div className="skeleton h-10 w-full" />
                <div className="skeleton h-10 w-full" />
              </div>
            ) : previewQ.isError || !preview ? (
              <p role="alert" className="text-sm text-danger">
                {meetingFailure(previewQ.error, t('Couldn’t open that meeting.'))}{' '}
                <button type="button" onClick={() => void previewQ.refetch()} className="font-semibold underline">{t('Retry')}</button>
              </p>
            ) : (
              <div className="flex flex-col gap-5">
                {empty ? <p className="rounded-lg bg-ground px-3 py-3 text-sm text-ink-2">{t('That meeting has nothing to import.')}</p> : null}

                {preview.canImportPeople ? (
                  preview.attendees.length ? (
                    <Part title={t('People')} hint={t('Added to the attendee list. No invitation is sent until you send one.')}>
                      {preview.attendees.map((a) => {
                        const name = (a.userId ? userName(directory, a.userId) : null) ?? a.externalName ?? a.externalEmail ?? t('A guest');
                        const why = a.already ? t(ALREADY) : !a.invitable ? t('Can’t be invited to this meeting') : null;
                        return <Tick key={a.id} k={`a:${a.id}`} ticked={ticked} toggle={toggle} disabled={!!why} label={<bdi>{name}</bdi>} note={why} sub={a.userId ? null : a.externalEmail} />;
                      })}
                    </Part>
                  ) : null
                ) : (
                  <p className="text-xs text-ink-2">{t('Only the meeting’s organizers can add people, so people aren’t imported.')}</p>
                )}

                {preview.agendaItems.length ? (
                  <Part title={t('Agenda items')} hint={t('Added to the end of the agenda.')}>
                    {preview.agendaItems.map((g) => (
                      <Tick key={g.id} k={`g:${g.id}`} ticked={ticked} toggle={toggle} disabled={g.already} label={<bdi>{g.title}</bdi>} note={g.already ? t(ALREADY) : null} />
                    ))}
                  </Part>
                ) : null}

                {preview.actionItems.length ? (
                  <Part title={t('Action items')} hint={t('Open ones are ticked. Each copy is linked to its original: ticking the copy done also marks the original done.')}>
                    {preview.actionItems.map((x) => {
                      const e = edits[x.id] ?? {};
                      const owner = e.assigneeId !== undefined ? e.assigneeId : (x.assigneeId ?? '');
                      const day = e.day !== undefined ? e.day : (dueDayKey(x.dueDate, timeZone) ?? '');
                      const on = ticked.has(`x:${x.id}`);
                      return (
                        <div key={x.id} role="group" aria-label={x.description} className="flex flex-col gap-1.5">
                          <Tick
                            k={`x:${x.id}`}
                            ticked={ticked}
                            toggle={toggle}
                            disabled={x.already}
                            label={<bdi>{x.description}</bdi>}
                            note={x.already ? t(ALREADY) : x.done ? t(ACTION_STATUS_LABELS[x.status], undefined, 'status') : null}
                            sub={x.agendaTitle ? t('Topic: {title}', { title: x.agendaTitle }) : null}
                          />
                          {on ? (
                            <div className="ms-7 flex flex-wrap gap-2">
                              <SearchableSelect
                                ariaLabel={t('Owner of “{item}”', { item: x.description })}
                                className="w-48 max-w-full"
                                options={owners}
                                value={owner}
                                onChange={(v) => setEdits((all) => ({ ...all, [x.id]: { ...all[x.id], assigneeId: v } }))}
                              />
                              <DayPickerButton
                                ariaLabel={t('Due date of “{item}”: {day}', { item: x.description, day: day ? dayText(day) : t('No due date') })}
                                value={day}
                                today={today}
                                weekStart={weekStart}
                                placeholder={t('No due date')}
                                clearLabel={t('No due date')}
                                onPick={(next) => setEdits((all) => ({ ...all, [x.id]: { ...all[x.id], day: next ?? '' } }))}
                                className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-start text-sm outline-none transition-colors hover:border-ink-3 focus:border-brand focus:ring-2 focus:ring-brand/20"
                              />
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </Part>
                ) : null}

                {preview.discussion.length || preview.decisions.length ? (
                  preview.finalMinutesLocked ? (
                    <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">{t('This meeting’s Final MOM is final. Reopen it to add discussion points or decisions.')}</p>
                  ) : null
                ) : null}

                {preview.discussion.length ? (
                  <Part title={t('Discussion points')} hint={t('Added to this meeting’s Final MOM draft, under the same topic.')}>
                    {preview.discussion.map((d) => (
                      <Tick
                        key={d.index}
                        k={`d:${d.index}`}
                        ticked={ticked}
                        toggle={toggle}
                        disabled={d.already || preview.finalMinutesLocked}
                        label={<><span dir="auto" className="font-medium">{d.topic}:</span> <bdi className="whitespace-pre-wrap">{d.text}</bdi></>}
                        note={d.already ? t(ALREADY) : null}
                      />
                    ))}
                  </Part>
                ) : null}

                {preview.decisions.length ? (
                  <Part title={t('Decisions')} hint={t('Added to this meeting’s Final MOM draft.')}>
                    {preview.decisions.map((c) => (
                      <Tick key={c.index} k={`c:${c.index}`} ticked={ticked} toggle={toggle} disabled={c.already || preview.finalMinutesLocked} label={<bdi>{c.text}</bdi>} note={c.already ? t(ALREADY) : null} />
                    ))}
                  </Part>
                ) : null}
              </div>
            )}
          </div>

          {error ? <p role="alert" className="mx-5 mb-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">
            {sourceId ? (
              <Button variant="ghost" className="me-auto" onClick={() => { setSourceId(null); setError(null); }} disabled={importMut.isPending}>
                {t('Choose another meeting')}</Button>
            ) : null}
            <Button variant="secondary" onClick={onClose} disabled={importMut.isPending}>{t('Cancel')}</Button>
            {sourceId ? (
              <Button onClick={() => { setError(null); importMut.mutate(); }} loading={importMut.isPending} disabled={!preview || count === 0}>
                {plural(count, { one: 'Import {count} item', other: 'Import {count} items' })}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

function Part({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <div>
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        <p className="text-xs text-ink-3">{hint}</p>
      </div>
      <div className="flex flex-col gap-2">{children}</div>
    </section>
  );
}

function Tick({ k, ticked, toggle, disabled, label, note, sub }: { k: Key; ticked: Set<Key>; toggle: (k: Key) => void; disabled?: boolean; label: ReactNode; note?: string | null; sub?: string | null }) {
  return (
    <label className={`flex min-h-9 items-start gap-2 text-sm ${disabled ? 'text-ink-3' : 'text-ink'}`}>
      <input type="checkbox" checked={!disabled && ticked.has(k)} disabled={disabled} onChange={() => toggle(k)} className="mt-0.5 h-4 w-4 shrink-0 accent-[color:rgb(var(--c-brand))]" />
      <span className="min-w-0 flex-1">
        <span className="block break-words">{label}</span>
        {sub ? <span className="block truncate text-xs text-ink-3">{sub}</span> : null}
      </span>
      {note ? <span className="shrink-0 rounded bg-ground px-1.5 py-0.5 text-[11px] text-ink-2">{note}</span> : null}
    </label>
  );
}
