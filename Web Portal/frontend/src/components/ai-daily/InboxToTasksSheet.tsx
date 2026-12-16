import { apiClient } from '../../api/client';
import { useId, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useDialog } from '../../hooks/useDialog';
import { ModalPortal } from '../ui/ModalPortal';
import { Button } from '../ui/Button';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { failureMessage } from '../task-drawer/save-state';
import { refreshTaskLists } from '../NewTaskModal';
import { aiDailyApi, type InboxCreated, type InboxProposal, type InboxRow, type ProposedTask } from '../../api/ai-daily';
import { msg, plural, t as tx } from '../../lib/i18n';

const box =
  'w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none transition-colors placeholder:text-ink-3 focus:border-brand focus:ring-2 focus:ring-brand/20';
const small = 'min-h-9 rounded-lg border border-line bg-surface px-2 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 touch-wide:min-h-11';

const PRIORITIES = [
  ['', msg('No priority')],
  ['LOW', msg('Low')],
  ['NORMAL', msg('Normal')],
  ['HIGH', msg('High')],
  ['URGENT', msg('Urgent')],
] as const;

interface Row extends ProposedTask {
  key: number;
  ticked: boolean;
}

/**
 * Dec 2026 Inbox to tasks: paste an email or chat, or take a photo of handwritten notes; AI proposes tasks (who, when,
 * which project — only among the projects and people I may assign); I tick, change and create them. Nothing is saved
 * until Create. Ctrl+Enter reads / creates. A bottom sheet on a phone.
 */
export function InboxToTasksSheet({ onClose, defaultProjectId, photosOn }: { onClose: () => void; defaultProjectId?: string | null; photosOn: boolean }) {
  const qc = useQueryClient();
  const ids = useId();
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [proposal, setProposal] = useState<InboxProposal | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [done, setDone] = useState<InboxCreated | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dialogRef = useDialog(busy ? () => {} : onClose);

  async function read() {
    if (busy || (!text.trim() && !photo)) return;
    setBusy(true);
    setProblem(null);
    try {
      const p = photo ? await aiDailyApi(apiClient).proposePhoto(photo, text, defaultProjectId ?? null) : await aiDailyApi(apiClient).proposeText(text, defaultProjectId ?? null);
      setProposal(p);
      setRows(p.tasks.map((t, i) => ({ ...t, projectId: t.projectId ?? (defaultProjectId && p.projects.some((x) => x.id === defaultProjectId) ? defaultProjectId : p.projects.length === 1 ? p.projects[0]!.id : null), key: i, ticked: true })));
    } catch (err) {
      setProblem(failureMessage(err, tx('Couldn’t read that just now. Please try again.')));
    } finally {
      setBusy(false);
    }
  }

  const ticked = rows.filter((r) => r.ticked);
  const missing = ticked.filter((r) => !r.title.trim() || !r.projectId);

  async function create() {
    if (busy || !ticked.length || missing.length) return;
    setBusy(true);
    setProblem(null);
    try {
      const out: InboxRow[] = ticked.map((r) => ({
        title: r.title.trim(),
        description: r.description,
        projectId: r.projectId!,
        assigneeIds: r.assigneeIds,
        dueDate: r.dueDate || null,
        priority: r.priority,
        ...(Object.keys(r.fields).length ? { fields: r.fields } : {}),
      }));
      const result = await aiDailyApi(apiClient).create(photo ? 'photo' : 'text', out);
      setDone(result);
      if (result.created.length) refreshTaskLists(qc);
    } catch (err) {
      setProblem(failureMessage(err, tx('Couldn’t create the tasks. Please try again.')));
    } finally {
      setBusy(false);
    }
  }

  const change = (key: number, patch: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void (proposal ? create() : read());
    }
  };

  return (
    <ModalPortal>
      <div className={dialogLayer('form', { onTop: true })}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={busy ? undefined : onClose} aria-hidden="true" />
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={`${ids}-t`} onKeyDown={onKey} className={`card relative ${dialogPanel('form')} flex flex-col animate-scale-in`} data-testid="inbox-sheet">
          <div className="flex-none border-b border-line px-5 py-4">
            <h2 id={`${ids}-t`} className="font-display text-lg font-semibold text-ink">{tx('Tasks from a message or photo')}</h2>
            <p className="mt-0.5 text-xs text-ink-2">{done ? tx('Done.') : proposal ? tx('Tick the ones to create and change anything first. Nothing is saved until you press Create.') : tx('Paste an email or chat, or take a photo of handwritten notes. AI suggests the tasks; you check them.')}</p>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {done ? (
              <Result done={done} />
            ) : proposal ? (
              <Review proposal={proposal} rows={rows} onChange={change} onTickAll={(on) => setRows((all) => all.map((r) => ({ ...r, ticked: on })))} />
            ) : (
              <div className="flex flex-col gap-3">
                <label htmlFor={`${ids}-text`} className="text-sm font-semibold text-ink">{tx('Message')}</label>
                <textarea id={`${ids}-text`} dir="auto" rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={tx('e.g. “Hi team — Sara, please send the Contoso Tower drawings by Thursday. Omar to book the crane.”')} className={box} autoFocus />
                {photosOn ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <input ref={fileRef} type="file" accept="image/*,application/pdf" capture="environment" className="sr-only" id={`${ids}-photo`} onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
                    <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()}>{photo ? tx('Change photo') : tx('Add a photo')}</Button>
                    {photo ? (
                      <span className="text-xs text-ink-2">
                        <bdi dir="auto">{photo.name}</bdi> · <button type="button" className="tap text-brand hover:underline" onClick={() => setPhoto(null)}>{tx('Remove')}</button>
                      </span>
                    ) : <span className="text-xs text-ink-2">{tx('Handwritten notes, a whiteboard or a printed page.')}</span>}
                  </div>
                ) : null}
              </div>
            )}
            {problem ? <p role="alert" className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
          </div>

          <div className="flex-none border-t border-line px-5 py-3">
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
              {done ? (
                <Button onClick={onClose}>{tx('Close')}</Button>
              ) : (
                <>
                  <Button variant="secondary" onClick={proposal ? () => { setProposal(null); setRows([]); } : onClose} disabled={busy}>{proposal ? tx('Back') : tx('Cancel')}</Button>
                  {proposal ? (
                    <Button onClick={() => void create()} loading={busy} disabled={!ticked.length || missing.length > 0} title={tx('Ctrl+Enter')}>
                      {plural(ticked.length, { one: 'Create 1 task', other: 'Create {count} tasks' })}
                    </Button>
                  ) : (
                    <Button onClick={() => void read()} loading={busy} disabled={!text.trim() && !photo} title={tx('Ctrl+Enter')}>{busy ? tx('Reading…') : tx('Find tasks')}</Button>
                  )}
                </>
              )}
            </div>
            {proposal && !done && missing.length ? <p className="mt-2 text-end text-xs text-warning">{tx('Each ticked task needs a title and a project.')}</p> : null}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

function Review({ proposal, rows, onChange, onTickAll }: { proposal: InboxProposal; rows: Row[]; onChange: (key: number, patch: Partial<Row>) => void; onTickAll: (on: boolean) => void }) {
  const all = rows.length > 0 && rows.every((r) => r.ticked);
  return (
    <div className="flex flex-col gap-3">
      {proposal.note ? <p role="status" className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-ink">{proposal.note}</p> : null}
      {rows.length === 0 ? (
        <p className="text-sm text-ink-2">{tx('No tasks found in that message.')}</p>
      ) : (
        <label className="inline-flex min-h-9 items-center gap-2 text-sm font-medium text-ink">
          <input type="checkbox" checked={all} onChange={(e) => onTickAll(e.target.checked)} className="h-4 w-4 accent-[rgb(var(--c-brand))]" />
          {tx('Tick all ({ticked} of {total})', { ticked: rows.filter((r) => r.ticked).length, total: rows.length })}
        </label>
      )}
      <ul className="flex flex-col gap-3">
        {rows.map((r, i) => {
          const people = proposal.people.filter((p) => r.projectId && p.projectIds.includes(r.projectId));
          return (
            <li key={r.key} className={`rounded-lg border p-3 ${r.ticked ? 'border-line bg-surface' : 'border-dashed border-line opacity-70'}`} data-testid="inbox-row">
              <div className="flex items-start gap-2">
                <input type="checkbox" checked={r.ticked} onChange={(e) => onChange(r.key, { ticked: e.target.checked })} aria-label={tx('Create task {n}', { n: i + 1 })} className="mt-2.5 h-4 w-4 flex-none accent-[rgb(var(--c-brand))]" />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <input dir="auto" value={r.title} onChange={(e) => onChange(r.key, { title: e.target.value })} aria-label={tx('Title of task {n}', { n: i + 1 })} className={box} />
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <select value={r.projectId ?? ''} onChange={(e) => onChange(r.key, { projectId: e.target.value || null, assigneeIds: [] })} aria-label={tx('Project of task {n}', { n: i + 1 })} className={small}>
                      <option value="">{tx('Choose a project…')}</option>
                      {proposal.projects.map((p) => <option key={p.id} value={p.id}>{`${p.code} · ${p.name}`}</option>)}
                    </select>
                    <input type="date" value={r.dueDate ?? ''} onChange={(e) => onChange(r.key, { dueDate: e.target.value || null })} aria-label={tx('Due date of task {n}', { n: i + 1 })} className={small} />
                    <select value={r.priority ?? ''} onChange={(e) => onChange(r.key, { priority: (e.target.value || null) as Row['priority'] })} aria-label={tx('Priority of task {n}', { n: i + 1 })} className={small}>
                      {PRIORITIES.map(([v, l]) => <option key={v} value={v}>{tx(l)}</option>)}
                    </select>
                  </div>
                  {people.length ? (
                    <fieldset className="flex flex-wrap gap-1.5">
                      <legend className="sr-only">{tx('Assign task {n} to', { n: i + 1 })}</legend>
                      {people.map((p) => {
                        const on = r.assigneeIds.includes(p.id);
                        return (
                          <button key={p.id} type="button" aria-pressed={on} onClick={() => onChange(r.key, { assigneeIds: on ? r.assigneeIds.filter((x) => x !== p.id) : [...r.assigneeIds, p.id] })} className={`min-h-8 rounded-full border px-2.5 text-xs touch-wide:min-h-11 ${on ? 'border-brand bg-brand/10 font-semibold text-brand' : 'border-line text-ink-2 hover:bg-ground'}`}>
                            <bdi dir="auto">{p.name}</bdi>
                          </button>
                        );
                      })}
                    </fieldset>
                  ) : null}
                  {Object.keys(r.fields).length ? (
                    <p dir="auto" className="text-xs text-ink-2">
                      {Object.entries(r.fields).map(([id, v]) => tx('{label}: {value}', { label: proposal.fields.find((f) => f.id === id)?.name ?? tx('Field'), value: v })).join(' · ')}
                    </p>
                  ) : null}
                  {r.description ? <p className="line-clamp-3 text-xs text-ink-2" dir="auto">{r.description}</p> : null}
                  {r.warnings.map((w) => <p key={w} dir="auto" className="text-xs text-warning">{w}</p>)}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Result({ done }: { done: InboxCreated }) {
  return (
    <div className="flex flex-col gap-3" role="status">
      <p className="text-sm text-ink">{plural(done.created.length, { one: '1 task created.', other: '{count} tasks created.' })}</p>
      {done.created.length ? (
        <ul className="flex flex-col gap-1 text-sm">
          {done.created.map((c) => <li key={c.id}><span dir="ltr" className="font-mono text-xs text-ink-2">{c.key}</span> <bdi dir="auto">{c.title}</bdi></li>)}
        </ul>
      ) : null}
      {done.failed.length ? (
        <div className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          <p className="font-semibold">{tx('Not created:')}</p>
          <ul>{done.failed.map((f) => <li key={f.index}><bdi dir="auto">{f.title}</bdi> — <bdi dir="auto">{f.message}</bdi></li>)}</ul>
        </div>
      ) : null}
    </div>
  );
}

export default InboxToTasksSheet;
