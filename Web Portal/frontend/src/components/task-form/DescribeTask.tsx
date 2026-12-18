import { useId, useState } from 'react';
import type { Priority } from '../../api/tasks';
import type { AiTaskDraft, DescribeDetail } from '../../api/ai';
import type { RecurrenceRule } from '../../lib/recurrence';
import { ApiError } from '../../lib/api-client';
import { formatDueDay } from '../../lib/i18n/day-words-l10n';
import { priorityLabel } from '../priority-option';
import { Button } from '../ui/Button';
import { msg, t as tx } from '../../lib/i18n';

/** The task details a description can fill in. */
export interface DescribedFields {
  title: string;
  description: string;
  dueDate: string;
  priority: Priority;
  rule: RecurrenceRule | null;
  projectId: string;
}

/** A project the task can go to, as a suggestion shows it. */
export interface DescribeProject {
  id: string;
  name: string;
  code: string;
  number?: string | null;
}

type Key = keyof DescribedFields;
interface Suggestion {
  key: Key;
  label: string;
  /** How the suggested value reads. */
  shown: string;
  value: DescribedFields[Key];
  /** What it would replace, when something is already there. */
  replaces: string | null;
  /** Ticked to start with: only when it fills something you haven't set yourself. */
  checked: boolean;
}

/** s137: the detail levels, in the order shown (Default in the middle, chosen to start with). */
const DETAIL_LEVELS: Array<{ value: DescribeDetail; label: string; hint: string }> = [
  { value: 'short', label: msg('Short'), hint: msg('A short title and a one-sentence description') },
  { value: 'default', label: msg('Default'), hint: msg('A concise title and a sentence or two') },
  { value: 'detailed', label: msg('Detailed'), hint: msg('A fuller description with a short list of what to do') },
];

const dayText = (key: string) => formatDueDay(key, 'UTC', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const sameRule = (a: RecurrenceRule | null, b: RecurrenceRule | null) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const projectText = (p: DescribeProject) => [p.name, p.code, p.number].filter(Boolean).join(' · ');
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * "Describe it in plain English": the assistant reads a sentence and suggests a title, a
 * description, a due date, a priority, a repeat and the project. Nothing changes until you choose:
 * suggestions that would replace something you set yourself start unticked. A project is only
 * offered when the task's project can still be chosen, and only one of `projects`.
 */
export function DescribeTask({ onParse, current, initial, onApply, projects, projectChosen = false, repeatText, autoFocus = false }: {
  /** s137: `detail` is the Short · Default · Detailed choice (only the title and description length differ). */
  onParse: (text: string, detail: DescribeDetail) => Promise<AiTaskDraft>;
  /** The form's values now, and when it opened (what isn't yours, e.g. a day picked on the calendar). */
  current: DescribedFields;
  initial: DescribedFields;
  /** `text`: the note as read (custom task fields take the values it states). */
  onApply: (patch: Partial<DescribedFields>, text: string) => void;
  /** The projects the task may go to; omitted when its project is fixed (a board, editing). */
  projects?: DescribeProject[];
  /** The project was picked by hand (even if it is the one the form started with): it is yours. */
  projectChosen?: boolean;
  /** How a repeat reads ("Repeats every week on Mon"), given the due date it would start from. */
  repeatText: (rule: RecurrenceRule, dueDate: string) => string;
  /** Opened from the phone's "Describe with AI" link: the box takes the focus. */
  autoFocus?: boolean;
}) {
  const id = useId();
  const [text, setText] = useState('');
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [found, setFound] = useState<Suggestion[] | null>(null);
  // s137: Default every time the form opens; a new choice applies the next time you press Fill task details.
  const [detail, setDetail] = useState<DescribeDetail>('default');

  function suggestionsFrom(draft: AiTaskDraft): Suggestion[] {
    const out: Suggestion[] = [];
    const title = draft.title?.trim().slice(0, 191);
    if (title && title !== current.title.trim()) {
      const mine = current.title.trim() !== '';
      out.push({ key: 'title', label: tx('Title'), shown: title, value: title, replaces: mine ? `“${current.title.trim()}”` : null, checked: !mine });
    }
    const description = draft.description?.trim();
    if (description && description !== current.description.trim()) {
      const mine = current.description.trim() !== '' && current.description !== initial.description;
      out.push({ key: 'description', label: tx('Description'), shown: clip(description, 200), value: description, replaces: current.description.trim() ? `“${clip(current.description.trim(), 60)}”` : null, checked: !mine });
    }
    if (draft.dueDate && draft.dueDate !== current.dueDate) {
      const mine = current.dueDate !== '' && current.dueDate !== initial.dueDate;
      out.push({ key: 'dueDate', label: tx('Due date'), shown: dayText(draft.dueDate), value: draft.dueDate, replaces: current.dueDate ? dayText(current.dueDate) : null, checked: !mine });
    }
    if (draft.recurrence && !sameRule(draft.recurrence, current.rule)) {
      const startsOn = draft.dueDate ?? current.dueDate;
      const mine = current.rule !== null && !sameRule(current.rule, initial.rule);
      out.push({
        key: 'rule',
        label: tx('Repeat'),
        shown: repeatText(draft.recurrence, startsOn),
        value: draft.recurrence,
        replaces: current.rule ? repeatText(current.rule, current.dueDate) : null,
        checked: !mine,
      });
    }
    if (draft.priority && draft.priority !== current.priority) {
      const mine = current.priority !== initial.priority;
      out.push({ key: 'priority', label: tx('Priority'), shown: priorityLabel(draft.priority), value: draft.priority, replaces: priorityLabel(current.priority), checked: !mine });
    }
    const project = draft.project ? projects?.find((p) => p.id === draft.project!.id) : undefined;
    if (project && project.id !== current.projectId) {
      const mine = projectChosen || (current.projectId !== '' && current.projectId !== initial.projectId);
      const now = projects?.find((p) => p.id === current.projectId);
      const shown = projectText({ ...project, number: project.number ?? draft.project!.number });
      out.push({ key: 'projectId', label: tx('Project'), shown, value: project.id, replaces: now ? now.name : null, checked: !mine });
    }
    return out;
  }

  async function read() {
    const t = text.trim();
    if (!t || reading) return;
    setReading(true);
    setProblem(null);
    setFound(null);
    try {
      setFound(suggestionsFrom(await onParse(t, detail)));
    } catch (err) {
      setProblem(err instanceof ApiError && err.message && !/^Request failed/.test(err.message) ? err.message : tx('Couldn’t read that description. Try rephrasing it, or fill in the details yourself.'));
    } finally {
      setReading(false);
    }
  }

  function apply() {
    const patch: Partial<DescribedFields> = {};
    for (const s of found ?? []) if (s.checked) (patch as Record<Key, unknown>)[s.key] = s.value;
    onApply(patch, text.trim());
    setFound(null);
  }

  return (
    <div className="rounded-2xl border border-brand/20 bg-brand/[0.04] p-3.5 sm:p-4">
      <label id={`${id}-label`} htmlFor={`${id}-text`} className="flex items-center gap-1.5 text-sm font-semibold text-brand">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M12 2l1.6 4.9L18.5 8.5 13.6 10 12 15l-1.6-5L5.5 8.5 10.4 6.9 12 2zM18.5 14l.8 2.4 2.4.8-2.4.8-.8 2.4-.8-2.4-2.4-.8 2.4-.8.8-2.4z" /></svg>
        {tx('Describe it in plain English')}</label>
      <p id={`${id}-hint`} className="mt-0.5 text-xs text-ink-2">
        {projects
          ? tx('The assistant suggests a title, description, due date, repeat, priority and project — you choose what to use.')
          : tx('The assistant suggests a title, description, due date, repeat, priority — you choose what to use.')}
      </p>
      <textarea
        id={`${id}-text`}
        dir="auto"
        rows={2}
        autoFocus={autoFocus}
        value={text}
        aria-describedby={`${id}-hint`}
        onChange={(e) => { setText(e.target.value); if (problem) setProblem(null); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void read(); } }}
        placeholder={tx('e.g. “Send the RIG1 site report to Omar every Monday, with the inspection photos”')}
        // Design pass (10 Dec 2026): 16px text on phones makes the example three lines — room for all three.
        className="mt-2 block min-h-[4.5rem] max-md:min-h-[6.25rem] w-full resize-y rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm leading-relaxed text-ink outline-none transition-colors placeholder:text-ink-3 focus:border-brand focus:ring-2 focus:ring-brand/20"
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span id={`${id}-detail`} className="text-xs font-semibold text-ink-2">{tx('Detail')}</span>
        <div role="radiogroup" aria-labelledby={`${id}-detail`} className="inline-flex rounded-lg border border-line bg-surface p-0.5">
          {DETAIL_LEVELS.map((level) => (
            <label key={level.value} title={tx(level.hint)} className="relative">
              <input
                type="radio"
                name={`${id}-detail`}
                value={level.value}
                checked={detail === level.value}
                onChange={() => setDetail(level.value)}
                className="peer absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0"
              />
              <span className="flex min-h-[32px] items-center rounded-md px-2.5 text-xs font-semibold text-ink-2 transition-colors peer-checked:bg-brand peer-checked:text-white peer-hover:text-ink peer-checked:peer-hover:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-brand/40 touch-wide:min-h-11 touch-wide:px-3.5">
                {tx(level.label)}
              </span>
            </label>
          ))}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-ink-2 [@media(pointer:coarse)]:hidden">{tx('Ctrl + Enter also works.')}</span>
        <Button type="button" variant="secondary" size="sm" loading={reading} disabled={!text.trim()} onClick={() => void read()} className="ms-auto min-h-[36px]">
          {reading ? tx('Reading…') : tx('Fill task details')}
        </Button>
      </div>
      <div aria-live="polite">
        {problem ? <p role="alert" className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
        {found && found.length === 0 ? <p className="mt-2 text-sm text-ink-2">{tx('Nothing new to fill in from that description.')}</p> : null}
        {found && found.length > 0 ? (
          <div role="group" aria-label={tx('Suggested details')} className="mt-3 rounded-xl border border-line bg-surface p-3">
            <p className="mb-2 text-xs font-bold uppercase tracking-wide text-ink-2">{tx('Found in your description')}</p>
            <ul className="flex flex-col gap-1.5">
              {found.map((s, i) => (
                <li key={s.key}>
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-1.5 py-1 hover:bg-ground">
                    <input
                      type="checkbox"
                      checked={s.checked}
                      aria-label={tx('{label}: {value}', { label: s.label, value: s.shown })}
                      onChange={() => setFound((f) => f!.map((x, j) => (j === i ? { ...x, checked: !x.checked } : x)))}
                      className="mt-0.5 h-4 w-4 flex-none accent-brand"
                    />
                    <span className="min-w-0 text-sm">
                      <span className="font-semibold text-ink">{s.label}:</span> <bdi dir="auto" className="break-words text-ink">{s.shown}</bdi>
                      {s.replaces ? <span className="block text-xs text-ink-2">{tx('Replaces {value}', { value: s.replaces })}</span> : null}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="mt-2.5 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setFound(null)} className="min-h-[36px] touch-wide:!min-h-11 rounded-lg px-3 text-sm font-semibold text-ink-2 hover:bg-ground">{tx('Dismiss')}</button>
              <Button type="button" size="sm" onClick={apply} disabled={!found.some((s) => s.checked)} className="min-h-[36px]">{tx('Use selected details')}</Button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
