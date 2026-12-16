import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { aiProjectsApi, waitForJob, type PlanAnswer, type PlanItem } from '../../api/ai-projects';
import { useDialog } from '../../hooks/useDialog';
import { codeProblem, suggestCode } from '../../lib/project-icons';
import { ModalPortal } from '../ui/ModalPortal';
import { Button } from '../ui/Button';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { Sparkle, errorText, field, smallButton } from './parts';
import { msg, plural, t } from '../../lib/i18n';

type Row = PlanItem & { keep: boolean };
const PRIORITIES: PlanItem['priority'][] = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];
const PRIORITY_WORD: Record<PlanItem['priority'], string> = { LOW: msg('Low'), NORMAL: msg('Normal'), HIGH: msg('High'), URGENT: msg('Urgent') };

/**
 * AI for projects · Plan from a sentence: "Office fit-out, 6 weeks, start 1 Jan" → milestones and tasks dated on the
 * company's working days. The server's plain draft shows at once; the AI's draft replaces it when ready (unless the
 * person has started editing — then they're offered it). Everything is editable here; nothing is saved until "Save".
 * `projectId` set: saves into that project; otherwise into a new project named here.
 */
export default function PlanWithAiDialog({ projectId, projectName, onClose }: { projectId?: string; projectName?: string; onClose: () => void }) {
  const api = aiProjectsApi(apiClient);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const dialogRef = useDialog(onClose);
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState<PlanAnswer | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [edited, setEdited] = useState(false);
  const [aiDraft, setAiDraft] = useState<PlanItem[] | null>(null);
  const [aiState, setAiState] = useState<'writing' | 'used' | 'offered' | 'plain' | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [codeTouched, setCodeTouched] = useState(false);
  const [busy, setBusy] = useState<'draft' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ projectId: string; created: number; failed: number } | null>(null);
  const stop = useRef<AbortController | null>(null);
  const editedRef = useRef(false);
  editedRef.current = edited;
  useEffect(() => () => stop.current?.abort(), []);

  const toRows = (items: PlanItem[]) => items.map((i) => ({ ...i, keep: true }));

  async function draft() {
    if (!text.trim()) return;
    stop.current?.abort();
    const ctrl = new AbortController();
    stop.current = ctrl;
    setBusy('draft');
    setError(null);
    setAiDraft(null);
    setSaved(null);
    try {
      const a = await api.plan(text.trim(), projectId);
      if (ctrl.signal.aborted) return;
      setAnswer(a);
      setRows(toRows(a.draft.items));
      setEdited(false);
      if (!projectId) {
        setName(a.draft.name);
        if (!codeTouched) setCode(suggestCode(a.draft.name));
      }
      setBusy(null);
      if (a.ai === 'queued' && a.jobId) {
        setAiState('writing');
        const j = await waitForJob(api, a.jobId, { signal: ctrl.signal });
        if (ctrl.signal.aborted) return;
        if (j?.status === 'DONE' && j.draft) {
          if (editedRef.current) {
            setAiDraft(j.draft.items);
            setAiState('offered');
          } else {
            setRows(toRows(j.draft.items));
            setAiState('used');
          }
        } else setAiState('plain');
      } else setAiState('plain');
    } catch (err) {
      if (!ctrl.signal.aborted) setError(errorText(err, t('The plan could not be drafted.')));
      setBusy(null);
    }
  }

  function change(i: number, patch: Partial<Row>) {
    setEdited(true);
    setRows((r) => r.map((row, n) => (n === i ? { ...row, ...patch } : row)));
  }

  function addRow() {
    setEdited(true);
    const last = rows[rows.length - 1];
    setRows((r) => [...r, { ref: `new-${r.length}`, kind: 'task', title: '', description: null, phase: last?.phase ?? '', start: last?.start ?? answer?.draft.start ?? null, due: last?.due ?? answer?.draft.end ?? null, priority: 'NORMAL', keep: true }]);
  }

  const kept = rows.filter((r) => r.keep && r.title.trim());
  const badDates = kept.some((r) => r.start && r.due && r.start > r.due);
  const codeIssue = projectId ? null : codeProblem(code);
  const canSave = kept.length > 0 && !badDates && (projectId ? true : !!name.trim() && !codeIssue);

  async function save() {
    if (!canSave) return;
    setBusy('save');
    setError(null);
    try {
      const r = await api.savePlan({
        ...(projectId ? { projectId } : { newProject: { name: name.trim(), code: code.trim().toUpperCase() } }),
        items: kept.map((k) => ({ kind: k.kind, title: k.title.trim(), description: k.description, start: k.start, due: k.due, priority: k.priority })),
      });
      setSaved({ projectId: r.projectId, created: r.created, failed: r.failed.length });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      void qc.invalidateQueries({ queryKey: ['projects'] });
    } catch (err) {
      setError(errorText(err, t('The plan could not be saved.')));
    } finally {
      setBusy(null);
    }
  }

  const title = projectId ? t('Plan with AI — {name}', { name: projectName ?? t('this project') }) : t('Plan a project with AI');
  return (
    <ModalPortal>
      <div className={dialogLayer('xwide')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={busy ? undefined : onClose} aria-hidden="true" />
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="plan-ai-title" data-plan-dialog className={`card relative flex ${dialogPanel('xwide')} animate-scale-in flex-col overflow-hidden`}>
          <div className="flex-none px-4 pb-3 pt-5 sm:px-6">
            <h2 id="plan-ai-title" className="flex items-center gap-2 font-display text-xl font-bold text-ink"><span className="text-brand"><Sparkle /></span><bdi>{title}</bdi></h2>
            <p className="mt-1 text-sm text-ink-2">{t('Describe the project in a sentence. Dates follow the company’s working days. Review and change anything before saving.')}</p>
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-4 sm:px-6">
            <form
              className="flex flex-col gap-2 sm:flex-row"
              onSubmit={(e) => {
                e.preventDefault();
                void draft();
              }}
            >
              <label className="sr-only" htmlFor="plan-sentence">{t('The project in a sentence')}</label>
              <input
                id="plan-sentence"
                dir="auto"
                data-plan-sentence
                className={field}
                placeholder={t('e.g. Office fit-out, 6 weeks, start 1 Jan')}
                value={text}
                maxLength={500}
                onChange={(e) => setText(e.target.value)}
              />
              <Button type="submit" loading={busy === 'draft'} disabled={!text.trim()}>{answer ? t('Draft again') : t('Draft the plan')}</Button>
            </form>

            {answer ? (
              <>
                <p className="text-sm text-ink-2" data-plan-frame>
                  {plural(answer.draft.workingDays, { one: '{start} → {end} · {count} working days', other: '{start} → {end} · {count} working days' }, { start: answer.draft.start, end: answer.draft.end })}
                  {!answer.draft.said.start ? t(' · no start date given, so it starts on the next working day') : ''}
                  {!answer.draft.said.length ? t(' · no length given, so 4 weeks') : ''}
                </p>
                <p className="text-xs text-ink-3" aria-live="polite" data-plan-ai={aiState ?? ''}>
                  {aiState === 'writing'
                    ? t('The AI is drafting a fuller plan — it replaces this one when ready, unless you’ve started editing.')
                    : aiState === 'used'
                      ? t('Drafted by AI, dated on the company’s working days.')
                      : aiState === 'offered'
                        ? t('The AI’s draft is ready.')
                        : answer.ai === 'off'
                          ? t('AI is not set up, so this is a simple plan from the sentence.')
                          : answer.ai === 'limit'
                            ? t('Your AI limit is used up for now, so this is a simple plan from the sentence.')
                            : t('This is a simple plan from the sentence.')}
                  {aiState === 'offered' && aiDraft ? (
                    <button type="button" className="ms-2 font-semibold text-brand underline" onClick={() => (setRows(toRows(aiDraft)), setAiDraft(null), setEdited(false), setAiState('used'))}>
                      {t('Use the AI’s draft instead')}
                    </button>
                  ) : null}
                </p>

                {!projectId ? (
                  <div className="grid gap-2 sm:grid-cols-[1fr_10rem]">
                    <label className="text-xs font-medium text-ink-2">
                      {t('New project name')}
                      <input dir="auto" className={`${field} mt-1`} value={name} maxLength={200} onChange={(e) => (setName(e.target.value), codeTouched ? null : setCode(suggestCode(e.target.value)))} data-plan-name />
                    </label>
                    <label className="text-xs font-medium text-ink-2">
                      {t('Code')}
                      <input className={`${field} mt-1 uppercase`} value={code} maxLength={40} onChange={(e) => (setCode(e.target.value), setCodeTouched(true))} aria-invalid={!!codeIssue} data-plan-code />
                      {codeIssue ? <span className="mt-0.5 block text-danger">{codeIssue}</span> : null}
                    </label>
                  </div>
                ) : null}

                <div className="overflow-x-auto rounded-lg border border-line">
                  <table className="w-full min-w-[40rem] text-sm" data-plan-table>
                    <thead className="bg-ground text-start text-xs text-ink-2">
                      <tr>
                        <th scope="col" className="w-10 px-2 py-2"><span className="sr-only">{t('Keep')}</span></th>
                        <th scope="col" className="px-2 py-2 text-start">{t('Item')}</th>
                        <th scope="col" className="w-28 px-2 py-2 text-start">{t('Type')}</th>
                        <th scope="col" className="w-36 px-2 py-2 text-start">{t('Start')}</th>
                        <th scope="col" className="w-36 px-2 py-2 text-start">{t('Due')}</th>
                        <th scope="col" className="w-28 px-2 py-2 text-start">{t('Priority')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r, i) => (
                        <tr key={r.ref} className={`border-t border-line ${r.keep ? '' : 'opacity-50'} ${r.kind === 'milestone' ? 'bg-brand/5' : ''}`}>
                          <td className="px-2 py-1.5 text-center">
                            <input type="checkbox" className="h-4 w-4" checked={r.keep} aria-label={t('Keep {title}', { title: r.title || t('this row') })} onChange={(e) => change(i, { keep: e.target.checked })} />
                          </td>
                          <td className="px-2 py-1.5">
                            <input dir="auto" className={field} value={r.title} maxLength={200} aria-label={t('Title')} onChange={(e) => change(i, { title: e.target.value })} />
                            {r.phase ? <span className="mt-0.5 block text-[11px] text-ink-3" dir="auto">{r.phase}</span> : null}
                          </td>
                          <td className="px-2 py-1.5">
                            <select className={field} value={r.kind} aria-label={t('Type')} onChange={(e) => change(i, { kind: e.target.value as PlanItem['kind'] })}>
                              <option value="task">{t('Task')}</option>
                              <option value="milestone">{t('Milestone')}</option>
                            </select>
                          </td>
                          <td className="px-2 py-1.5">
                            <input type="date" className={field} value={r.start ?? ''} aria-label={t('Start')} onChange={(e) => change(i, { start: e.target.value || null })} />
                          </td>
                          <td className="px-2 py-1.5">
                            <input type="date" className={field} value={r.due ?? ''} aria-label={t('Due')} aria-invalid={!!(r.start && r.due && r.start > r.due)} onChange={(e) => change(i, { due: e.target.value || null })} />
                          </td>
                          <td className="px-2 py-1.5">
                            <select className={field} value={r.priority} aria-label={t('Priority')} onChange={(e) => change(i, { priority: e.target.value as PlanItem['priority'] })}>
                              {PRIORITIES.map((p) => <option key={p} value={p}>{t(PRIORITY_WORD[p])}</option>)}
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" className={smallButton} onClick={addRow}>{t('Add a row')}</button>
                  <span className="text-xs text-ink-3">{badDates ? t('{count} to create · a start is after its due date', { count: kept.length }) : t('{count} to create', { count: kept.length })}</span>
                </div>
              </>
            ) : null}
            {error ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
            {saved ? (
              <p role="status" className="rounded-lg bg-success-soft px-3 py-2 text-sm text-success" data-plan-saved>
                {saved.failed
                  ? plural(saved.created, { one: 'Saved: {count} item created, {failed} could not be made.', other: 'Saved: {count} items created, {failed} could not be made.' }, { failed: saved.failed })
                  : plural(saved.created, { one: 'Saved: {count} item created.', other: 'Saved: {count} items created.' })}
              </p>
            ) : null}
          </div>
          <div className="flex flex-none flex-col-reverse gap-2 border-t border-line px-4 py-3 sm:flex-row sm:justify-end sm:px-6">
            <Button variant="secondary" onClick={onClose} disabled={busy === 'save'} shortcut="cancel">{saved ? t('Close') : t('Cancel')}</Button>
            {saved ? (
              <Button onClick={() => (onClose(), navigate(`/projects/${encodeURIComponent(saved.projectId)}`))}>{t('Open the project')}</Button>
            ) : (
              <Button onClick={() => void save()} loading={busy === 'save'} disabled={!canSave || !answer} data-plan-save>
                {projectId ? t('Add to the project') : t('Create the project')}
              </Button>
            )}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
