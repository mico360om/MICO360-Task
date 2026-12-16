import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { meetingsApi, seriesIdOf, type DuplicateTasks, type Meeting, type SeriesScope } from '../../api/meetings';
import { apiClient } from '../../api/client';
import { ROOMS_KEY } from '../../api/rooms';
import { ApiError } from '../../lib/api-client';
import { downloadBlob } from '../../lib/download';
import { invalidateTaskQueries } from '../../lib/task-cache';
import { OFFLINE_SAVE_FAILED } from '../../lib/offline/task-actions';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { SeriesScopeChoice } from './series-scope';
import { NEEDS_INTERNET_NOW, NeedsInternetError } from '../../lib/offline/online-only';
import { msg, plural, t } from '../../lib/i18n';
import { HOLE, Sentence } from './kit';

/** Our sentence, plus the server's reason for a rejected request (and a plain word for 403). */
export function meetingFailure(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    // The server knows for certain (503): say it plainly rather than "may not be configured".
    if (err.code === 'EMAIL_NOT_CONFIGURED') return `${fallback} ${t('Email isn’t set up on this server, so nothing was sent — ask your administrator.')}`;
    if (err.status === 403) return `${fallback} ${t('You don’t have permission to do that.')}`;
    if (err.status >= 400 && err.status < 500 && err.message && !/^Request failed/.test(err.message)) return `${fallback} ${err.message}`;
  }
  // Fix round 1: refused offline by the api client (the safety net).
  if (err instanceof NeedsInternetError) return `${fallback} ${t(NEEDS_INTERNET_NOW)}`;
  if (err instanceof TypeError) return `${fallback} ${t('Check your connection and try again.')}`;
  // Offline app: the change couldn't be kept on this device either.
  if (err instanceof Error && err.message === OFFLINE_SAVE_FAILED) return `${fallback} ${t(OFFLINE_SAVE_FAILED)}.`;
  return fallback;
}

/** "minutes-weekly-sync.pdf", or "minutes-final-weekly-sync.pdf" (Arabic or empty titles fall back to "meeting"). */
export function minutesFileName(title: string, version: 'working' | 'final' = 'working'): string {
  const slug = title.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'meeting';
  return `minutes-${version === 'final' ? 'final-' : ''}${slug}.pdf`;
}

/**
 * Download the minutes PDF of a meeting — one document, opening with the Final MOM once it is
 * approved. `version` only names the file ("minutes-final-…" for final minutes).
 */
export async function exportMinutes(meeting: Pick<Meeting, 'id' | 'title'>, version: 'working' | 'final' = 'working'): Promise<void> {
  const blob = await meetingsApi(apiClient).exportMinutesPdf(meeting.id, version);
  downloadBlob(minutesFileName(meeting.title, version), blob);
}

/** Refresh everything that shows meetings: lists, the calendar, project dashboards and this meeting. */
export function useInvalidateMeetings() {
  const qc = useQueryClient();
  return (id: string) => {
    void qc.invalidateQueries({ queryKey: ['meetings'] });
    void qc.invalidateQueries({ queryKey: ['meeting'] });
    void qc.invalidateQueries({ queryKey: ['meeting', id] });
    void qc.invalidateQueries({ queryKey: ['meeting-series'] }); // 1.23: its Series page
    void qc.invalidateQueries({ queryKey: ROOMS_KEY }); // 1.28: its room is freed (and leaves Room approvals)
  };
}

/**
 * Cancel a meeting after asking — in a series, just this one or all its upcoming meetings.
 * Invited people are told; the meetings stay listed as Cancelled.
 */
export function CancelMeetingDialog({ meeting, onClose, onDone }: { meeting: Meeting; onClose: () => void; onDone?: (scope: SeriesScope) => void }) {
  const invalidate = useInvalidateMeetings();
  const inSeries = !!seriesIdOf(meeting);
  const [scope, setScope] = useState<SeriesScope>('one');
  const [error, setError] = useState<string | null>(null);
  const mut = useMutation({
    mutationFn: () => meetingsApi(apiClient).cancel(meeting.id, scope),
    onSuccess: () => {
      invalidate(meeting.id);
      onDone?.(scope);
      onClose();
    },
    onError: (err) => setError(meetingFailure(err, scope === 'series' ? t('Couldn’t cancel the meetings.') : t('Couldn’t cancel the meeting.'))),
  });
  const notified = meeting.invitesSentAt ? t('Everyone who was invited gets a cancellation notice.') : t('No invitations went out, so nobody is notified.');
  return (
    <ConfirmDialog
      title={inSeries ? t('Cancel a repeating meeting?') : t('Cancel this meeting?')}
      confirmLabel={scope === 'series' ? t('Cancel meetings') : t('Cancel meeting')}
      keepLabel={t('Keep meeting')}
      busy={mut.isPending}
      error={error}
      onConfirm={() => mut.mutate()}
      onClose={onClose}
    >
      {inSeries ? (
        <>
          <p>
            <Sentence text={t('{title} repeats. {notified}', { title: HOLE, notified })}>
              <bdi className="font-medium text-ink">{meeting.title}</bdi>
            </Sentence>
          </p>
          <SeriesScopeChoice
            value={scope}
            onChange={setScope}
            one={{ label: t('This meeting'), hint: t('It stays in the list, marked Cancelled; its other repeats go ahead.') }}
            series={{ label: t('All upcoming repeats of this meeting'), hint: t('Each is marked Cancelled and no more are created. Meetings already held stay as they were.') }}
          />
        </>
      ) : (
        <p>
          <Sentence text={t('{title} stays in the list, marked Cancelled. {notified}', { title: HOLE, notified })}>
            <bdi className="font-medium text-ink">{meeting.title}</bdi>
          </Sentence>
        </p>
      )}
    </ConfirmDialog>
  );
}

/** Delete a meeting for good, after asking — in a series, just this one or all its upcoming meetings. */
export function DeleteMeetingDialog({ meeting, onClose, onDone }: { meeting: Meeting; onClose: () => void; onDone?: (scope: SeriesScope) => void }) {
  const invalidate = useInvalidateMeetings();
  const inSeries = !!seriesIdOf(meeting);
  const [scope, setScope] = useState<SeriesScope>('one');
  const [error, setError] = useState<string | null>(null);
  const mut = useMutation({
    mutationFn: () => meetingsApi(apiClient).remove(meeting.id, scope),
    onSuccess: () => {
      invalidate(meeting.id);
      onDone?.(scope);
      onClose();
    },
    onError: (err) => setError(meetingFailure(err, scope === 'series' ? t('Couldn’t delete the meetings.') : t('Couldn’t delete the meeting.'))),
  });
  const notified = meeting.invitesSentAt && meeting.status !== 'CANCELLED' ? ` ${t('Invited people get a cancellation notice.')}` : '';
  return (
    <ConfirmDialog
      title={inSeries ? t('Delete a repeating meeting?') : t('Delete this meeting?')}
      confirmLabel={scope === 'series' ? t('Delete meetings') : t('Delete meeting')}
      keepLabel={t('Keep meeting')}
      busy={mut.isPending}
      error={error}
      onConfirm={() => mut.mutate()}
      onClose={onClose}
    >
      <p>
        {scope === 'series' ? (
          t('The upcoming meetings and their agenda, notes and action items are removed. This can’t be undone.')
        ) : (
          <Sentence text={t('{title} and its agenda, notes and action items are removed. This can’t be undone.', { title: HOLE })}>
            <bdi className="font-medium text-ink">{meeting.title}</bdi>
          </Sentence>
        )}
        {notified}
      </p>
      {inSeries ? (
        <SeriesScopeChoice
          value={scope}
          onChange={setScope}
          one={{ label: t('This meeting'), hint: t('Its other repeats go ahead.') }}
          series={{ label: t('All upcoming repeats of this meeting'), hint: t('No more are created. Meetings already held stay, with their minutes.') }}
        />
      ) : null}
      <p className="mt-2">{t('To keep the record but call it off, cancel the meeting instead.')}</p>
    </ConfirmDialog>
  );
}

const TASK_CHOICES: Array<{ v: DuplicateTasks; label: string; hint: string }> = [
  { v: 'none', label: msg('Copy without the task'), hint: msg('The notes and action items are copied; the copy has no tasks yet.') },
  { v: 'link', label: msg('Link to the same tasks'), hint: msg('The copy points at the tasks the original made — one task, followed from both meetings.') },
  { v: 'new', label: msg('Create new tasks'), hint: msg('A new task is made for each, in the same project, as “Create task” would.') },
];

/** "The meeting was copied, but 1 new task couldn’t be made…" — or nothing when every one was made. */
function tasksNote(copy: { tasksNotMade?: number }): string | undefined {
  const n = copy.tasksNotMade ?? 0;
  if (!n) return undefined;
  return plural(n, {
    one: 'The meeting was copied, but {count} new task couldn’t be made. You can make it from the notes with “Create task”.',
    other: 'The meeting was copied, but {count} new tasks couldn’t be made. You can make them from the notes with “Create task”.',
  });
}

/**
 * Duplicate a meeting: a new draft with everything in it — attendees, agenda, notes of every kind, action items and
 * minutes (1.25.3, owner 2 Dec), as a fresh start. When notes or action items became tasks, it first asks what to do
 * with them (owner: "Give Option"); otherwise it copies straight away. Render `dialog` where the hook is used.
 */
export function useDuplicateMeeting(onCopied: (copy: Meeting, note?: string) => void, onError: (message: string) => void) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState<{ id: string; count: number } | null>(null);
  const [choice, setChoice] = useState<DuplicateTasks>('none');
  const [checking, setChecking] = useState(false);
  const copyMut = useMutation({
    mutationFn: ({ id, tasks }: { id: string; tasks: DuplicateTasks }) => meetingsApi(apiClient).duplicate(id, tasks),
    onSuccess: (copy, sent) => {
      void qc.invalidateQueries({ queryKey: ['meetings'] });
      // 1.34.1 (review 7 Dec 2026, row 67 item 9): "Create new tasks" makes tasks — My Tasks, the boards, the calendar
      // and the rest refresh so they show at once (before, only the meetings list did).
      if (sent.tasks === 'new') void invalidateTaskQueries(qc);
      setAsking(null);
      onCopied(copy, tasksNote(copy));
    },
    onError: (err) => {
      if (!asking) onError(meetingFailure(err, t('Couldn’t duplicate the meeting.')));
    },
  });

  function mutate(id: string) {
    if (checking || copyMut.isPending) return;
    setChecking(true);
    meetingsApi(apiClient)
      .duplicateInfo(id)
      .then((info) => info.linkedTasks, () => 0) // can't tell: copy as before, without the tasks
      .then((count) => {
        if (count > 0) {
          copyMut.reset();
          setChoice('none');
          setAsking({ id, count });
        } else copyMut.mutate({ id, tasks: 'none' });
      })
      .finally(() => setChecking(false));
  }

  const dialog = asking ? (
    <ConfirmDialog
      title={t('Duplicate this meeting?')}
      confirmLabel={t('Duplicate meeting')}
      tone="primary"
      busy={copyMut.isPending}
      error={copyMut.isError ? meetingFailure(copyMut.error, t('Couldn’t duplicate the meeting.')) : null}
      onConfirm={() => copyMut.mutate({ id: asking.id, tasks: choice })}
      onClose={() => setAsking(null)}
    >
      <p>
        {t('The copy is a new draft with everything in it — people, agenda, notes, decisions, action items and minutes — with nothing answered or done yet.')}{' '}
        {plural(asking.count, { one: '{count} of its notes or action items became a task.', other: '{count} of its notes or action items became tasks.' })}
      </p>
      <fieldset className="mt-3 flex flex-col gap-2">
        <legend className="mb-1 text-sm font-semibold text-ink">{t('In the copy, those items are…')}</legend>
        {TASK_CHOICES.map(({ v, label, hint }) => (
          <label
            key={v}
            className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors ${choice === v ? 'border-brand bg-brand/5' : 'border-line hover:border-brand/50'}`}
          >
            <input type="radio" name="duplicate-tasks" value={v} checked={choice === v} onChange={() => setChoice(v)} className="mt-1 accent-[rgb(var(--c-brand))]" />
            <span>
              <span className="block text-sm font-medium text-ink">{t(label)}</span>
              <span className="block text-xs text-ink-2">{t(hint)}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </ConfirmDialog>
  ) : null;

  return { mutate, isPending: checking || copyMut.isPending, dialog };
}
