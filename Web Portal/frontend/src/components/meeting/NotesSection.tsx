import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { meetingsApi, NOTE_TYPE_LABELS, type MeetingNote, type MeetingNoteType, type NoteDecider } from '../../api/meetings';
import type { DirectoryUser } from '../../api/users';
import { apiClient } from '../../api/client';
import { useAuthStore } from '../../stores/auth-store';
import { Button } from '../ui/Button';
import { CreateTaskFromNoteModal } from '../CreateTaskFromNoteModal';
import { RichTextEditor } from '../rich-text/RichTextEditor';
import { RichNoteView } from '../rich-text/RichNoteView';
import { plainToRichHtml } from '../../lib/rich-note';
import { SaveIndicator, useSaveState } from '../task-drawer/save-state';
import { ConfirmRemoveButton, Icon, LoadError, Section, SectionError, ShrunkSection, TaskNumber, userName, WaitingMark } from './kit';
import { meetingFailure } from './meeting-actions';
import { formatClockTime } from '../../lib/meetingFormat';
import { TOUCH_TALL } from '../../lib/touch';
import { DENSE_TEXT } from '../../lib/density-tokens';
import { newClientId, runOrQueue } from '../../lib/offline/task-actions';
import { noteAddAction, noteEditAction, type NoteSeen } from '../../lib/offline/meeting-actions';
import { NoteFiles, useMeetingFiles, useNoteFileActions } from './MeetingFiles';
import { useShortcutHint } from '../shortcuts/ShortcutProvider';
import { AiTranslate } from '../ai-files/ai-files';
import { msg, t as tx } from '../../lib/i18n';
import { sameDeciders } from '../../lib/decided-by';
import { fill } from '../i18n/fill';
import { DecidedByField, DecidedByLine } from './DecidedBy';

const NOTE_TYPES: MeetingNoteType[] = ['DISCUSSION', 'DECISION', 'ACTION', 'ISSUE', 'QUESTION', 'INFORMATION'];

/** The new note's box, by category ("Ctrl+Enter to add", as this keyboard has it). */
const WRITE_HINT: Record<MeetingNoteType, string> = {
  DISCUSSION: msg('Write a discussion… ({keys} to add)'),
  DECISION: msg('Write a decision… ({keys} to add)'),
  ACTION: msg('Write a action item… ({keys} to add)'),
  ISSUE: msg('Write a issue… ({keys} to add)'),
  QUESTION: msg('Write a question… ({keys} to add)'),
  INFORMATION: msg('Write a information… ({keys} to add)'),
};

/** Each category's colour: chip when picked, and the stripe on its notes. */
const TYPE_STYLE: Record<MeetingNoteType, { chip: string; stripe: string; text: string }> = {
  DISCUSSION: { chip: 'border-ink-3/40 bg-ground text-ink', stripe: 'bg-ink-3/60', text: 'text-ink-2' },
  DECISION: { chip: 'border-success/40 bg-success-soft text-success', stripe: 'bg-success', text: 'text-success' },
  ACTION: { chip: 'border-brand/40 bg-brand/10 text-brand', stripe: 'bg-brand', text: 'text-brand' },
  ISSUE: { chip: 'border-danger/40 bg-danger-soft text-danger', stripe: 'bg-danger', text: 'text-danger' },
  QUESTION: { chip: 'border-warning/40 bg-warning-soft text-warning', stripe: 'bg-warning', text: 'text-warning' },
  INFORMATION: { chip: 'border-info/40 bg-info-soft text-info', stripe: 'bg-info', text: 'text-info' },
};

function TypePicker({ value, onChange, name, label }: { value: MeetingNoteType; onChange: (t: MeetingNoteType) => void; name: string; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {NOTE_TYPES.map((t) => (
        <label
          key={t}
          className={`inline-flex min-h-8 cursor-pointer items-center rounded-full border px-2.5 text-xs font-medium transition-colors focus-within:ring-2 focus-within:ring-brand/40 ${
            value === t ? TYPE_STYLE[t].chip : 'border-line text-ink-2 hover:bg-ground'
          }`}
        >
          <input type="radio" name={name} value={t} checked={value === t} onChange={() => onChange(t)} className="sr-only" />
          {tx(NOTE_TYPE_LABELS[t])}
        </label>
      ))}
    </div>
  );
}

/** Live notes: capture discussion, decisions, action items, issues, questions and information as the meeting runs. */
export function NotesSection({
  meetingId,
  meetingProjectId,
  directory,
  canEdit,
  pollMs,
  timeZone,
  ended = false,
  deciders = [],
}: {
  meetingId: string;
  meetingProjectId: string | null;
  directory: DirectoryUser[];
  canEdit: boolean;
  pollMs: number | false;
  timeZone: string;
  /** The meeting is over: with no notes, say none were taken (and what adding them now is for). */
  ended?: boolean;
  /** The meeting's people — organizer, creator, attendees and guests — for a decision's "Decided by". */
  deciders?: NoteDecider[];
}) {
  const qc = useQueryClient();
  const myId = useAuthStore((s) => s.user?.id);
  // "Ctrl+Enter to add", as this keyboard has it (⌘↩ on a Mac).
  const submitKeys = useShortcutHint('submit')?.keys ?? 'Ctrl+Enter';
  const [, setSearchParams] = useSearchParams();
  const [type, setType] = useState<MeetingNoteType>('DISCUSSION');
  // Opened by hand from its one-line form (a finished meeting with no notes).
  const [opened, setOpened] = useState(false);
  const [body, setBody] = useState('');
  const [highlight, setHighlight] = useState(false);
  const [decidedBy, setDecidedBy] = useState<NoteDecider[]>([]);
  const [filter, setFilter] = useState<MeetingNoteType | 'ALL' | 'KEY'>('ALL');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [taskForNote, setTaskForNote] = useState<MeetingNote | null>(null);
  const [opError, setOpError] = useState<string | null>(null);
  const compose = useSaveState();

  const openTask = (taskId: string) =>
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('task', taskId);
      return next;
    });

  const notesQ = useQuery({ queryKey: ['meeting', meetingId, 'notes'], queryFn: () => meetingsApi(apiClient).listNotes(meetingId), enabled: !!meetingId, refetchInterval: pollMs });
  // Same query as the action items section: names the task a note became.
  const itemsQ = useQuery({ queryKey: ['meeting', meetingId, 'action-items'], queryFn: () => meetingsApi(apiClient).listActionItems(meetingId), enabled: !!meetingId, refetchInterval: pollMs });
  const notes = Array.isArray(notesQ.data) ? notesQ.data : [];
  // Files on meetings (12 Dec 2026): each note's drawings, photos and documents, from the meeting's one files list.
  const filesQ = useMeetingFiles(meetingId, pollMs);
  const fileActions = useNoteFileActions(meetingId);
  const filesOf = (noteId: string) => (Array.isArray(filesQ.data) ? filesQ.data.filter((f) => f.noteId === noteId) : []);
  // 1.22.3: the notes list names the task's number itself (also a task with no action item).
  const taskKeyOf = (note: MeetingNote) => note.taskKey ?? (Array.isArray(itemsQ.data) ? itemsQ.data : []).find((i) => i.taskId && i.taskId === note.taskId)?.taskKey ?? null;
  const counts = new Map<string, number>();
  for (const n of notes) counts.set(n.type, (counts.get(n.type) ?? 0) + 1);
  const keyCount = notes.filter((n) => n.highlighted).length;
  const shown = filter === 'ALL' ? notes : filter === 'KEY' ? notes.filter((n) => n.highlighted) : notes.filter((n) => n.type === filter);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['decisions'] });
    return qc.invalidateQueries({ queryKey: ['meeting', meetingId, 'notes'] });
  };
  // Authors manage their own notes; meeting managers can tidy up any note.
  const canManage = (note: MeetingNote) => canEdit || note.authorId === myId;

  const highlightMut = useMutation({
    // Offline app: without a connection the star is kept on this device (runOrQueue), with the note as seen.
    mutationFn: (note: MeetingNote) =>
      runOrQueue(noteEditAction(meetingId, note.id, { highlighted: !note.highlighted }, note, () => meetingsApi(apiClient).updateNote(meetingId, note.id, { highlighted: !note.highlighted }))),
    onSuccess: (r) => {
      if (r !== 'queued') void refresh();
    },
    onError: (err) => setOpError(meetingFailure(err, tx('Couldn’t change the key point.'))),
  });
  // Deleted notes can be brought back for a few seconds (the server keeps them, MTG-07).
  const [undoNoteId, setUndoNoteId] = useState<string | null>(null);
  useEffect(() => {
    if (!undoNoteId) return;
    const t = setTimeout(() => setUndoNoteId(null), 10_000);
    return () => clearTimeout(t);
  }, [undoNoteId]);
  const removeMut = useMutation({
    mutationFn: (noteId: string) => meetingsApi(apiClient).removeNote(meetingId, noteId),
    onSuccess: (_res, noteId) => {
      setUndoNoteId(noteId);
      void refresh();
    },
    onError: (err) => setOpError(meetingFailure(err, tx('Couldn’t delete the note.'))),
  });
  const restoreMut = useMutation({
    mutationFn: (noteId: string) => meetingsApi(apiClient).restoreNote(meetingId, noteId),
    onSuccess: () => {
      setUndoNoteId(null);
      void refresh();
    },
    onError: (err) => setOpError(meetingFailure(err, tx('Couldn’t restore the note.'))),
  });

  // 1.34.1 (review 7 Dec 2026, row 19): one save at a time. Ctrl+Enter pressed twice (or held) on a slow connection
  // added the same note again: the key reaches here directly, before "Saving…" has disabled the button.
  const adding = useRef(false);
  // Offline app: the note's own id until the server gives it one — the same for every try of this note (X-Client-Id),
  // so a try whose answer was lost and the copy kept offline make one note.
  const composedId = useRef<string | null>(null);
  async function submitAdd(e?: FormEvent) {
    e?.preventDefault();
    if (adding.current) return;
    if (!body) {
      compose.fail(tx('Write the note first.'));
      return;
    }
    // The text stays until the server has it, so a failed save loses nothing.
    adding.current = true;
    const clientId = (composedId.current ??= newClientId());
    const input = { body, format: 'RICH' as const, type, highlighted: highlight, ...(type === 'DECISION' && decidedBy.length ? { decidedBy } : {}) };
    let queued = false;
    const ok = await compose
      .run(async () => {
        const r = await runOrQueue(noteAddAction(meetingId, input, clientId, () => meetingsApi(apiClient).addNote(meetingId, input, clientId))).catch((err) => {
          throw new Error(meetingFailure(err, tx('Couldn’t save the note — it’s still here, so you can try again.')));
        });
        queued = r === 'queued';
      })
      .finally(() => {
        adding.current = false;
      });
    if (ok) {
      composedId.current = null;
      setBody('');
      setHighlight(false);
      setDecidedBy([]);
      // Kept on this device: it shows already (a read now would only wait for the connection).
      if (!queued) void refresh();
    }
  }
  const filters: { key: MeetingNoteType | 'ALL' | 'KEY'; label: string; n: number }[] = [
    { key: 'ALL', label: tx('All'), n: notes.length },
    ...(keyCount ? [{ key: 'KEY' as const, label: tx('Key points'), n: keyCount }] : []),
    ...NOTE_TYPES.filter((t) => counts.get(t)).map((t) => ({ key: t, label: tx(NOTE_TYPE_LABELS[t]), n: counts.get(t)! })),
  ];

  // A finished meeting with no notes: one line, until someone adds what was discussed.
  if (ended && !opened && notesQ.isSuccess && notes.length === 0) {
    return <ShrunkSection id="notes" title={tx('Live notes')} empty={tx('No notes')} addLabel={tx('Add a note')} onAdd={() => setOpened(true)} />;
  }

  return (
    <Section id="notes" title={tx('Live notes')} count={notes.length || undefined}>
      {/* Composer — pick a category, write (with formatting), ⌘/Ctrl+Enter to add. */}
      <form onSubmit={(e) => void submitAdd(e)} className="mb-4 flex flex-col gap-2 rounded-xl border border-line bg-ground/40 p-3">
        <TypePicker value={type} onChange={setType} name="note-type" label={tx('Note category')} />
        <RichTextEditor
          value={body}
          onChange={setBody}
          onSubmit={() => void submitAdd()}
          ariaLabel={tx('New note')}
          placeholder={tx(WRITE_HINT[type], { keys: submitKeys })}
          invalid={compose.state.status === 'error'}
        />
        {type === 'DECISION' ? <DecidedByField people={deciders} value={decidedBy} onChange={setDecidedBy} /> : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex min-h-9 items-center gap-1.5 text-sm text-ink-2">
            <input type="checkbox" checked={highlight} onChange={(e) => setHighlight(e.target.checked)} className="h-4 w-4 accent-[color:rgb(var(--c-brand))]" />
            {tx('Mark as a key point')}</label>
          <div className="flex items-center gap-2">
            <SaveIndicator state={compose.state} />
            <Button type="submit" size="sm" loading={compose.busy}>{tx('Add note')}</Button>
          </div>
        </div>
      </form>

      <SectionError message={opError} onDismiss={() => setOpError(null)} />
      {undoNoteId ? (
        <div role="status" aria-label={tx('Note deleted')} className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-line bg-ground px-3 py-2 text-sm text-ink-2">
          <span>{tx('Note deleted.')}</span>
          <button type="button" onClick={() => restoreMut.mutate(undoNoteId)} disabled={restoreMut.isPending} className="min-h-8 rounded-md px-2 font-semibold text-brand hover:bg-surface disabled:opacity-60">
            {tx('Undo')}</button>
        </div>
      ) : null}

      {notes.length > 0 ? (
        <div role="group" aria-label={tx('Show notes')} className="mb-3 flex flex-wrap gap-1.5">
          {filters.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              aria-pressed={filter === f.key}
              className={`min-h-8 rounded-full px-2.5 text-xs font-medium transition-colors ${filter === f.key ? 'bg-ink text-surface dark:bg-brand dark:text-white' : 'text-ink-2 hover:bg-ground hover:text-ink'}`}
            >
              {f.label} <span className="tabular-nums opacity-70">{f.n}</span>
            </button>
          ))}
        </div>
      ) : null}

      {notesQ.isLoading ? (
        <div className="skeleton h-20 w-full" />
      ) : notesQ.isError ? (
        <LoadError what={tx('the notes')} onRetry={() => void notesQ.refetch()} />
      ) : shown.length === 0 ? (
        <p className="text-sm text-ink-2">{notes.length === 0
            ? ended
              ? canEdit
                ? tx('No notes were taken. Add what was discussed, decided and agreed: the Final MOM above can be drafted from them.')
                : tx('No notes were taken.')
              : tx('No notes yet. Capture discussion, decisions and actions as the meeting unfolds.')
            : tx('No notes in this category.')}</p>
      ) : (
        // Compact rows (1.23.0, lib/density): less padding and room between notes, the words a step smaller.
        <ul className="flex flex-col gap-2 compact:gap-1">
          {shown.map((note) => (
            <li key={note.id} id={`note-${note.id}`} className={`relative scroll-mt-24 overflow-hidden rounded-xl border ps-4 pe-3 py-2.5 compact:py-1.5 ${note.highlighted ? 'border-warning/50 bg-warning-soft/30' : 'border-line bg-surface'}`}>
              <span aria-hidden="true" className={`absolute inset-y-0 start-0 w-1 ${TYPE_STYLE[note.type].stripe}`} />
              {editingId === note.id ? (
                <NoteEditor
                  meetingId={meetingId}
                  note={note}
                  deciders={deciders}
                  onDone={(saved) => {
                    setEditingId(null);
                    // Kept on this device (offline): it shows already, marked "Waiting to send".
                    if (saved === 'queued') return;
                    // Show the saved note straight away (with its "edited" mark), then refresh.
                    if (saved) qc.setQueryData<MeetingNote[]>(['meeting', meetingId, 'notes'], (list) => list?.map((n) => (n.id === saved.id ? saved : n)));
                    void refresh();
                  }}
                />
              ) : (
                <>
                  <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs compact:mb-0.5">
                    <span className={`font-semibold uppercase tracking-wide ${TYPE_STYLE[note.type].text}`}>{tx(NOTE_TYPE_LABELS[note.type])}</span>
                    {note.highlighted ? <span className="inline-flex items-center gap-0.5 font-medium text-warning">{Icon.star(true)} {tx('Key point')}</span> : null}
                    <span className="text-ink-2">
                      {note.type === 'DECISION' ? (
                        fill(tx('Written by {name}'), { name: <bdi>{userName(directory, note.authorId) ?? tx('Someone')}</bdi> })
                      ) : (
                        <bdi>{userName(directory, note.authorId) ?? tx('Someone')}</bdi>
                      )}
                    </span>
                    <span className="text-ink-3">· {formatClockTime(note.createdAt, timeZone)}{note.editedAt ? editedMark(note, directory) : ''}</span>
                    {note.offlinePending ? <WaitingMark /> : null}
                    {note.taskId ? (
                      <button type="button" onClick={() => openTask(note.taskId!)} className={`group inline-flex min-h-7 items-center compact:min-h-6 gap-1 rounded-md px-1 font-medium text-ink-2 hover:text-brand ${TOUCH_TALL}`}>
                        <span className="text-success">{Icon.task}</span>
                        <TaskNumber value={taskKeyOf(note)} /> <span className="sr-only">{tx('— open the task made from this note')}</span>
                      </button>
                    ) : null}
                  </div>
                  {note.bodyFormat === 'RICH' ? (
                    <RichNoteView html={note.body} className={`text-sm text-ink ${DENSE_TEXT}`} />
                  ) : (
                    <p dir="auto" className={`whitespace-pre-wrap text-start text-sm text-ink ${DENSE_TEXT}`}>{note.body}</p>
                  )}
                  {note.type === 'DECISION' && note.decidedBy?.length ? <DecidedByLine people={note.decidedBy} className="mt-1.5 text-xs text-ink-2" /> : null}
                  {!note.offlinePending ? <AiTranslate key={note.body} kind="note" id={note.id} /> : null}
                  <NoteFiles
                    files={filesOf(note.id)}
                    canEdit={canManage(note)}
                    onUpload={(file, onProgress) => fileActions.upload(note, file, onProgress)}
                    onRemove={fileActions.remove}
                  />
                  <div className="mt-1.5 flex flex-wrap items-center gap-1 compact:mt-1">
                    {!note.taskId && note.type === 'ACTION' ? (
                      <button type="button" onClick={() => setTaskForNote(note)} className="inline-flex min-h-8 items-center gap-1 rounded-md border border-brand/30 px-2 text-xs font-medium text-brand hover:bg-brand/10 compact:min-h-7">
                        {Icon.task} {tx('Make it a task')}
                      </button>
                    ) : null}
                    <div className="ms-auto flex items-center">
                      {!note.taskId && note.type !== 'ACTION' ? (
                        <button type="button" onClick={() => setTaskForNote(note)} aria-label={tx('Create task from note')} title={tx('Create task from note')} className="grid h-9 w-9 place-items-center rounded-md text-ink-3 hover:bg-ground hover:text-brand sm:h-8 sm:w-8 compact:h-7 compact:w-7">{Icon.task}</button>
                      ) : null}
                      {canManage(note) ? (
                        <>
                          <button
                            type="button"
                            onClick={() => highlightMut.mutate(note)}
                            aria-pressed={note.highlighted}
                            aria-label={note.highlighted ? tx('Unmark key point') : tx('Mark as key point')}
                            title={note.highlighted ? tx('Unmark key point') : tx('Mark as key point')}
                            className={`grid h-9 w-9 place-items-center rounded-md hover:bg-ground sm:h-8 sm:w-8 compact:h-7 compact:w-7 ${note.highlighted ? 'text-warning' : 'text-ink-3'}`}
                          >
                            {Icon.star(note.highlighted)}
                          </button>
                          <button type="button" onClick={() => setEditingId(note.id)} aria-label={tx('Edit note')} title={tx('Edit note')} className="grid h-9 w-9 place-items-center rounded-md text-ink-3 hover:bg-ground hover:text-ink sm:h-8 sm:w-8 compact:h-7 compact:w-7">{Icon.edit}</button>
                          <ConfirmRemoveButton label={tx('Delete note')} onConfirm={() => removeMut.mutate(note.id)} disabled={removeMut.isPending} />
                        </>
                      ) : null}
                    </div>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {taskForNote ? (
        <CreateTaskFromNoteModal
          meetingId={meetingId}
          note={taskForNote}
          defaultProjectId={meetingProjectId}
          onClose={() => setTaskForNote(null)}
          onCreated={() => {
            void refresh();
            void qc.invalidateQueries({ queryKey: ['meeting', meetingId, 'action-items'] });
            void qc.invalidateQueries({ queryKey: ['my-action-items'] });
          }}
          onOpenTask={openTask}
        />
      ) : null}
    </Section>
  );
}

/** " · edited", or " · edited by Khurram Admin" when someone other than its author changed it (1.22.1). */
function editedMark(note: MeetingNote, directory: DirectoryUser[]): string {
  if (!note.editedById || note.editedById === note.authorId) return ` · ${tx('edited')}`;
  return ` · ${tx('edited by {name}', { name: userName(directory, note.editedById) ?? tx('someone else') })}`;
}

function NoteEditor({ meetingId, note, deciders, onDone }: { meetingId: string; note: MeetingNote; deciders: NoteDecider[]; onDone: (saved?: MeetingNote | 'queued') => void }) {
  // A plain note opens in the same box (its words as paragraphs) and is saved formatted.
  const [body, setBody] = useState(() => (note.bodyFormat === 'RICH' ? note.body : plainToRichHtml(note.body)));
  const [type, setType] = useState<MeetingNoteType>(note.type);
  const [decidedBy, setDecidedBy] = useState<NoteDecider[]>(note.decidedBy ?? []);
  // Offline app: the note as it was when editing started (its version, its words) — what a change kept offline
  // is checked against, whatever reaches the copy while the editor is open.
  const [seen] = useState<NoteSeen>(() => ({ version: note.version, body: note.body, bodyFormat: note.bodyFormat, type: note.type, decidedBy: note.decidedBy ?? [] }));
  const save = useSaveState();
  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!body) {
      save.fail(tx('A note can’t be empty.'));
      return;
    }
    let saved: MeetingNote | 'queued' | undefined;
    // Left out unless it was changed here: someone else's change to it in the meantime stays.
    const patch = { body, format: 'RICH' as const, type, ...(type === 'DECISION' && !sameDeciders(decidedBy, seen.decidedBy) ? { decidedBy } : {}) };
    const ok = await save.run(async () => {
      saved = await runOrQueue(noteEditAction(meetingId, note.id, patch, seen, () => meetingsApi(apiClient).updateNote(meetingId, note.id, patch))).catch((err) => {
        throw new Error(meetingFailure(err, tx('Couldn’t save your changes — they’re still here, so you can try again.')));
      });
    });
    if (ok) onDone(saved);
  }
  return (
    <form
      onSubmit={(e) => void submit(e)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onDone();
        }
      }}
      className="flex flex-col gap-2"
    >
      <TypePicker value={type} onChange={setType} name={`note-type-${note.id}`} label={tx('Category')} />
      <RichTextEditor value={body} onChange={setBody} onSubmit={() => void submit()} ariaLabel={tx('Edit note')} autoFocus invalid={save.state.status === 'error'} />
      {type === 'DECISION' ? <DecidedByField people={deciders} value={decidedBy} onChange={setDecidedBy} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" loading={save.busy}>{tx('Save')}</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => onDone()} disabled={save.busy}>{tx('Cancel')}</Button>
        <SaveIndicator state={save.state} />
      </div>
    </form>
  );
}
