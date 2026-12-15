import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import {
  automationRulesApi,
  type ActionType,
  type AutomationRule,
  type NotifyGroup,
  type RuleAction,
  type RuleInput,
  type RuleOptions,
  type RulePriority,
  type RuleStatus,
  type RuleTestResult,
  type TriggerType,
} from '../api/automation-rules';
import {
  ACTION_CHOICES,
  blankRule,
  GROUP_CHOICES,
  MAX_ACTIONS,
  newAction,
  newTrigger,
  PRIORITY_CHOICES,
  ruleProblem,
  RUN_RESULT_WORDS,
  splitNames,
  STATUS_CHOICES,
  TRIGGER_CHOICES,
} from '../lib/automation-rule-words';
import { dateTimeText } from '../lib/day-words';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { PageHeader } from '../components/ui/PageHeader';
import { LoadError } from '../components/ui/LoadError';
import { Button } from '../components/ui/Button';
import { Toggle } from '../components/ui/Toggle';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { fieldClass } from '../components/ui/Field';
import { ApiError } from '../lib/api-client';
import { usePageName } from '../lib/page-meta';
import { useAuthStore } from '../stores/auth-store';

export const RULES_KEY = ['automation-rules'] as const;
const OPTIONS_KEY = ['automation-rules', 'options'] as const;

const words = (e: unknown, fallback: string) => (e instanceof ApiError && e.message && e.status < 500 ? e.message : fallback);
const TOUCH = 'touch-wide:min-h-11';
const checkClass = 'h-4 w-4 cursor-pointer accent-brand touch-wide:h-6 touch-wide:w-6';

/**
 * System Settings → Automatic rules (administrators, 15 Dec 2026): "when this happens, do that" rules for each company —
 * notify people, raise the priority, move, assign, tag or comment. Each rule has an on/off switch, its run history
 * and "Test on a task", which shows what it would do without changing anything.
 */
export function AutomaticRulesPage() {
  usePageName('Automatic rules');
  const api = automationRulesApi(apiClient);
  const options = useQuery({ queryKey: OPTIONS_KEY, queryFn: () => api.options() });
  const [companyId, setCompanyId] = useState('');
  const [editing, setEditing] = useState<{ id: string | null; draft: RuleInput } | null>(null);
  // A company Manager (owner, 15 Dec 2026) comes from the menu, not System Settings (administrators only).
  const isAdmin = useAuthStore((s) => s.isAdmin());
  const companies = options.data?.companies ?? [];
  useEffect(() => {
    if (!companyId && companies.length) setCompanyId(companies[0]!.id);
  }, [companyId, companies]);
  const rules = useQuery({ queryKey: [...RULES_KEY, companyId], queryFn: () => api.list(companyId), enabled: !!companyId });
  const list = rules.data ?? [];

  return (
    <div data-automatic-rules>
      <PageHeader
        eyebrow={isAdmin ? <Link to="/admin/settings" className="tap hover:text-ink hover:underline">System Settings</Link> : undefined}
        title="Automatic rules"
        subtitle="When something happens to a task, do something for you."
        actions={
          editing ? null : (
            <Button type="button" onClick={() => setEditing({ id: null, draft: blankRule(companyId) })} disabled={!companyId || list.length >= 50}>
              New rule
            </Button>
          )
        }
      />
      {options.isError ? (
        <LoadError what="the automatic rules" onRetry={() => void options.refetch()} />
      ) : !options.data ? (
        <p className="text-sm text-ink-2">Loading…</p>
      ) : companies.length === 0 ? (
        <p className="text-sm text-ink-2">There is no active company yet.</p>
      ) : (
        <div className="grid gap-4">
          {companies.length > 1 && !editing ? (
            <label className="grid max-w-sm gap-1 text-sm">
              <span className="font-medium text-ink">Company</span>
              <select className={fieldClass()} value={companyId} onChange={(e) => setCompanyId(e.target.value)} data-rules-company>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
          ) : null}
          {editing ? (
            <RuleEditor
              key={editing.id ?? 'new'}
              id={editing.id}
              initial={editing.draft}
              options={options.data}
              onDone={(saved) => {
                setEditing(null);
                if (saved) setCompanyId(saved.companyId);
              }}
            />
          ) : null}
          {rules.isError ? (
            <LoadError what="the rules" onRetry={() => void rules.refetch()} />
          ) : !rules.data ? (
            <p className="text-sm text-ink-2">Loading…</p>
          ) : list.length === 0 && !editing ? (
            <section className="card card-pad text-sm text-ink-2" data-rules-empty>
              <p className="font-medium text-ink">No automatic rules yet.</p>
              <p className="mt-1">For example: when a task is marked Done, notify the project’s managers; or when a task is overdue by 3 days, set its priority to Urgent.</p>
            </section>
          ) : (
            <ul className="grid gap-3" aria-label="Rules">
              {list.map((r) => (
                <RuleCard key={r.id} rule={r} options={options.data!} onEdit={() => setEditing({ id: r.id, draft: toInput(r) })} />
              ))}
            </ul>
          )}
          {list.length >= 50 ? <p className="text-sm text-ink-2">This company has 50 rules, the most it can have.</p> : null}
          <p className="text-xs text-ink-2">
            The overdue and blocked escalations in Notification &amp; Scheduling still run as before. A rule’s own changes never start other rules.
          </p>
        </div>
      )}
    </div>
  );
}

const toInput = (r: AutomationRule): RuleInput => ({ companyId: r.companyId, name: r.name, enabled: r.enabled, projectIds: r.projectIds, trigger: r.trigger, conditions: r.conditions, actions: r.actions });

function RuleCard({ rule, options, onEdit }: { rule: AutomationRule; options: RuleOptions; onEdit: () => void }) {
  const api = automationRulesApi(apiClient);
  const qc = useQueryClient();
  const zone = useCompanyTimeZone();
  const [showRuns, setShowRuns] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const hint = useId();
  const refresh = () => void qc.invalidateQueries({ queryKey: RULES_KEY });
  const toggle = useMutation({ mutationFn: (on: boolean) => api.update(rule.id, { enabled: on }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: () => api.remove(rule.id), onSuccess: () => (setDeleting(false), refresh()) });
  const projects = rule.projectIds ? options.projects.filter((p) => rule.projectIds!.includes(p.id)).map((p) => p.name) : null;
  return (
    <li className="card card-pad" data-rule={rule.id}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-ink">{rule.name}</h2>
          <p id={hint} className="mt-0.5 text-sm text-ink-2" data-rule-summary>{rule.summary}</p>
          <p className="mt-1 text-xs text-ink-2">
            {projects ? `Projects: ${projects.join(', ') || 'none left'}` : 'All projects of the company'}
            {' · '}
            {rule.lastRunAt ? `Last ran ${dateTimeText(rule.lastRunAt, zone)} · ran ${rule.runCount} ${rule.runCount === 1 ? 'time' : 'times'}` : 'Hasn’t run yet'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-sm text-ink-2" aria-hidden="true">{rule.enabled ? 'On' : 'Off'}</span>
          <Toggle on={rule.enabled} onChange={() => toggle.mutate(!rule.enabled)} label={`${rule.name}: on`} disabled={toggle.isPending} describedBy={hint} />
        </div>
      </div>
      {toggle.isError ? <p role="alert" className="mt-2 text-sm text-danger">{words(toggle.error, 'Couldn’t change it. Please try again.')}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={onEdit}>Edit</Button>
        <Button type="button" variant="secondary" size="sm" onClick={() => setShowRuns((v) => !v)} aria-expanded={showRuns}>
          {showRuns ? 'Hide run history' : 'Run history'}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setDeleting(true)}>Delete</Button>
      </div>
      {showRuns ? <RunHistory ruleId={rule.id} /> : null}
      {deleting ? (
        <ConfirmDialog
          title={`Delete “${rule.name}”?`}
          confirmLabel="Delete rule"
          busy={remove.isPending}
          error={remove.isError ? words(remove.error, 'Couldn’t delete it. Please try again.') : undefined}
          onConfirm={() => remove.mutate()}
          onClose={() => setDeleting(false)}
        >
          It stops at once and its run history goes with it. Changes it already made stay. To pause it instead, switch it off.
        </ConfirmDialog>
      ) : null}
    </li>
  );
}

function RunHistory({ ruleId }: { ruleId: string }) {
  const api = automationRulesApi(apiClient);
  const zone = useCompanyTimeZone();
  const q = useQuery({ queryKey: [...RULES_KEY, 'runs', ruleId], queryFn: () => api.runs(ruleId) });
  if (q.isError) return <LoadError what="the run history" onRetry={() => void q.refetch()} />;
  if (!q.data) return <p className="mt-3 text-sm text-ink-2">Loading…</p>;
  if (q.data.length === 0) return <p className="mt-3 text-sm text-ink-2">It hasn’t run yet.</p>;
  return (
    <div className="mt-3 overflow-x-auto" data-rule-runs>
      <table className="w-full min-w-[32rem] text-left text-sm">
        <caption className="sr-only">The last {q.data.length} runs, newest first</caption>
        <thead className="text-xs text-ink-2">
          <tr>
            <th scope="col" className="py-1 pe-3 font-medium">When</th>
            <th scope="col" className="py-1 pe-3 font-medium">Task</th>
            <th scope="col" className="py-1 pe-3 font-medium">Result</th>
            <th scope="col" className="py-1 font-medium">What it did</th>
          </tr>
        </thead>
        <tbody>
          {q.data.map((r) => (
            <tr key={r.id} className="border-t border-line align-top">
              <td className="py-1.5 pe-3 whitespace-nowrap text-ink-2">{dateTimeText(r.createdAt, zone)}</td>
              <td className="py-1.5 pe-3 whitespace-nowrap">{r.taskKey ?? '—'}</td>
              <td className={`py-1.5 pe-3 whitespace-nowrap font-medium ${RUN_RESULT_WORDS[r.result].tone}`}>{RUN_RESULT_WORDS[r.result].label}</td>
              <td className="py-1.5 text-ink">{r.summary}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** People chosen from a list: chips with a Remove button, and a menu to add one more. */
function PeoplePicker({ label, people, value, onChange }: { label: string; people: { id: string; name: string }[]; value: string[]; onChange: (ids: string[]) => void }) {
  const id = useId();
  const nameOf = (u: string) => people.find((p) => p.id === u)?.name ?? 'Someone no longer here';
  return (
    <div className="grid gap-1 text-sm">
      <label htmlFor={id} className="font-medium text-ink">{label}</label>
      {value.length ? (
        <ul className="flex flex-wrap gap-1.5" aria-label={label}>
          {value.map((u) => (
            <li key={u} className="inline-flex items-center gap-1 rounded-full bg-ground px-2.5 py-0.5">
              {nameOf(u)}
              <button type="button" className={`rounded-full px-1 text-ink-2 hover:text-danger ${TOUCH}`} aria-label={`Remove ${nameOf(u)}`} onClick={() => onChange(value.filter((x) => x !== u))}>
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <select id={id} className={fieldClass()} value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])}>
        <option value="">Add a person…</option>
        {people.filter((p) => !value.includes(p.id)).map((p) => (
          <option key={p.id} value={p.id}>{p.name}</option>
        ))}
      </select>
    </div>
  );
}

function RuleEditor({ id, initial, options, onDone }: { id: string | null; initial: RuleInput; options: RuleOptions; onDone: (saved: AutomationRule | null) => void }) {
  const api = automationRulesApi(apiClient);
  const qc = useQueryClient();
  const [r, setR] = useState<RuleInput>(initial);
  const [tagsText, setTagsText] = useState(initial.conditions.tags.join(', '));
  const [catsText, setCatsText] = useState(initial.conditions.categories.join(', '));
  const [problem, setProblem] = useState<string | null>(null);
  const [taskKey, setTaskKey] = useState('');
  const [tested, setTested] = useState<RuleTestResult | null>(null);
  const headingId = useId();
  const people = options.people.filter((p) => p.companyIds.includes(r.companyId));
  const projects = options.projects.filter((p) => p.companyIds.includes(r.companyId));
  const current = (): RuleInput => ({ ...r, conditions: { ...r.conditions, tags: splitNames(tagsText), categories: splitNames(catsText) } });
  const patch = (p: Partial<RuleInput>) => {
    setTested(null);
    setR((x) => ({ ...x, ...p }));
  };
  const setAction = (i: number, a: RuleAction) => patch({ actions: r.actions.map((x, j) => (j === i ? a : x)) });

  const save = useMutation({
    mutationFn: (input: RuleInput) => {
      if (!id) return api.create(input);
      const { name, enabled, projectIds, trigger, conditions, actions } = input; // the company stays as it was
      return api.update(id, { name, enabled, projectIds, trigger, conditions, actions });
    },
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: RULES_KEY });
      onDone(saved);
    },
  });
  const test = useMutation({ mutationFn: (input: RuleInput) => api.test(input, taskKey), onSuccess: setTested });

  const submit = () => {
    const input = current();
    const p = ruleProblem(input);
    setProblem(p);
    if (!p) save.mutate(input);
  };
  const runTest = () => {
    const input = current();
    const p = ruleProblem(input) ?? (taskKey.trim() ? null : 'Type a task number to test on, such as ACME-12.');
    setProblem(p);
    if (!p) test.mutate(input);
  };

  const t = r.trigger;
  return (
    <section className="card card-pad" aria-labelledby={headingId} data-rule-editor>
      <h2 id={headingId} className="mb-3 text-base font-semibold text-ink">{id ? `Edit “${initial.name}”` : 'New rule'}</h2>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">
            <span className="font-medium text-ink">Name</span>
            <input className={fieldClass()} value={r.name} maxLength={120} onChange={(e) => patch({ name: e.target.value })} placeholder="Tell the manager when work is done" data-rule-name />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium text-ink">Company</span>
            <select className={fieldClass()} value={r.companyId} disabled={!!id} onChange={(e) => patch({ companyId: e.target.value, projectIds: null })}>
              {options.companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
        </div>

        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-semibold text-ink">Projects</legend>
          <label className={`flex items-center gap-2 text-sm ${TOUCH}`}>
            <input type="radio" name="rule-projects" className={checkClass} checked={r.projectIds === null} onChange={() => patch({ projectIds: null })} />
            All projects of the company
          </label>
          <label className={`flex items-center gap-2 text-sm ${TOUCH}`}>
            <input type="radio" name="rule-projects" className={checkClass} checked={r.projectIds !== null} onChange={() => patch({ projectIds: [] })} />
            Only the projects I choose
          </label>
          {r.projectIds !== null ? (
            <div className="grid max-h-56 gap-1 overflow-y-auto rounded-lg border border-line p-2 sm:grid-cols-2">
              {projects.length === 0 ? <p className="text-sm text-ink-2">This company has no open projects.</p> : null}
              {projects.map((p) => (
                <label key={p.id} className={`flex items-center gap-2 text-sm ${TOUCH}`}>
                  <input
                    type="checkbox"
                    className={checkClass}
                    checked={r.projectIds!.includes(p.id)}
                    onChange={() => patch({ projectIds: r.projectIds!.includes(p.id) ? r.projectIds!.filter((x) => x !== p.id) : [...r.projectIds!, p.id] })}
                  />
                  {p.name}
                </label>
              ))}
            </div>
          ) : null}
        </fieldset>

        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-semibold text-ink">When</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="grid gap-1 text-sm sm:col-span-1">
              <span className="font-medium text-ink">This happens</span>
              <select className={fieldClass()} value={t.type} onChange={(e) => patch({ trigger: newTrigger(e.target.value as TriggerType) })} data-rule-trigger>
                {TRIGGER_CHOICES.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </label>
            {t.type === 'STATUS_CHANGED' ? (
              <label className="grid gap-1 text-sm">
                <span className="font-medium text-ink">Status</span>
                <select className={fieldClass()} value={t.status} onChange={(e) => patch({ trigger: { ...t, status: e.target.value as RuleStatus } })}>
                  {STATUS_CHOICES.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </label>
            ) : null}
            {t.type === 'OVERDUE' || t.type === 'DUE_SOON' ? (
              <label className="grid gap-1 text-sm">
                <span className="font-medium text-ink">{t.type === 'OVERDUE' ? 'Overdue by (days)' : 'Due in (days; 0 = today)'}</span>
                <input type="number" min={t.type === 'OVERDUE' ? 1 : 0} max={365} className={fieldClass()} value={Number.isNaN(t.days) ? '' : t.days} onChange={(e) => patch({ trigger: { ...t, days: e.target.valueAsNumber } })} data-rule-days />
              </label>
            ) : null}
            {t.type === 'OVERDUE' ? (
              <label className={`flex items-center gap-2 self-end text-sm ${TOUCH}`}>
                <input type="checkbox" className={checkClass} checked={t.workingDays} onChange={(e) => patch({ trigger: { ...t, workingDays: e.target.checked } })} />
                Count working days only
              </label>
            ) : null}
            {t.type === 'PRIORITY_CHANGED' ? (
              <label className="grid gap-1 text-sm">
                <span className="font-medium text-ink">Changes to</span>
                <select className={fieldClass()} value={t.to ?? ''} onChange={(e) => patch({ trigger: { ...t, to: (e.target.value || null) as RulePriority | null } })}>
                  <option value="">Any priority</option>
                  {PRIORITY_CHOICES.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
          {t.type === 'OVERDUE' || t.type === 'DUE_SOON' ? <p className="text-xs text-ink-2">Checked every hour. A rule acts once per task for each due date.</p> : null}
        </fieldset>

        <fieldset className="grid gap-3">
          <legend className="mb-1 text-sm font-semibold text-ink">Only if <span className="font-normal text-ink-2">(optional — every one must match)</span></legend>
          <div className="grid gap-1 text-sm">
            <span className="font-medium text-ink" id={`${headingId}-prio`}>Priority is one of</span>
            <div className="flex flex-wrap gap-x-4 gap-y-1" role="group" aria-labelledby={`${headingId}-prio`}>
              {PRIORITY_CHOICES.map((c) => (
                <label key={c.value} className={`flex items-center gap-2 ${TOUCH}`}>
                  <input
                    type="checkbox"
                    className={checkClass}
                    checked={r.conditions.priorities.includes(c.value)}
                    onChange={() => {
                      const has = r.conditions.priorities.includes(c.value);
                      patch({ conditions: { ...r.conditions, priorities: has ? r.conditions.priorities.filter((x) => x !== c.value) : [...r.conditions.priorities, c.value] } });
                    }}
                  />
                  {c.label}
                </label>
              ))}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">
              <span className="font-medium text-ink">Has the tag (any; separate with commas)</span>
              <input className={fieldClass()} value={tagsText} onChange={(e) => (setTested(null), setTagsText(e.target.value))} list="rule-tag-names" />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="font-medium text-ink">Has the category (any; separate with commas)</span>
              <input className={fieldClass()} value={catsText} onChange={(e) => (setTested(null), setCatsText(e.target.value))} />
            </label>
            <PeoplePicker label="Assigned to (any of)" people={people} value={r.conditions.assigneeIds} onChange={(ids) => patch({ conditions: { ...r.conditions, assigneeIds: ids } })} />
            <PeoplePicker label="Created by (any of)" people={people} value={r.conditions.createdByIds} onChange={(ids) => patch({ conditions: { ...r.conditions, createdByIds: ids } })} />
          </div>
        </fieldset>

        <fieldset className="grid gap-3">
          <legend className="mb-1 text-sm font-semibold text-ink">Do <span className="font-normal text-ink-2">(in this order)</span></legend>
          <ol className="grid gap-3">
            {r.actions.map((a, i) => (
              <li key={i} className="rounded-lg border border-line p-3" data-rule-action={i}>
                <div className="flex flex-wrap items-end gap-3">
                  <label className="grid flex-1 gap-1 text-sm">
                    <span className="font-medium text-ink">Action {i + 1}</span>
                    <select className={fieldClass()} aria-label={`Action ${i + 1}`} value={a.type} onChange={(e) => setAction(i, newAction(e.target.value as ActionType))}>
                      {ACTION_CHOICES.map((c) => (
                        <option key={c.value} value={c.value}>{c.label}</option>
                      ))}
                    </select>
                  </label>
                  {r.actions.length > 1 ? (
                    <Button type="button" variant="ghost" size="sm" onClick={() => patch({ actions: r.actions.filter((_, j) => j !== i) })} aria-label={`Remove action ${i + 1}`}>
                      Remove
                    </Button>
                  ) : null}
                </div>
                <div className="mt-3">
                  <ActionFields action={a} people={people} onChange={(next) => setAction(i, next)} />
                </div>
              </li>
            ))}
          </ol>
          {r.actions.length < MAX_ACTIONS ? (
            <div>
              <Button type="button" variant="secondary" size="sm" onClick={() => patch({ actions: [...r.actions, newAction('SET_PRIORITY')] })}>
                Add another action
              </Button>
            </div>
          ) : null}
          <p className="text-xs text-ink-2">Messages and comments can use {'{task}'}, {'{project}'}, {'{days}'} and {'{rule}'}. Notices go by each person’s notification settings for status changes; the person who made the change isn’t told.</p>
        </fieldset>
        <datalist id="rule-tag-names">
          {options.tags.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>

        <fieldset className="grid gap-2 rounded-lg bg-ground p-3" data-rule-test>
          <legend className="sr-only">Test on a task</legend>
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-sm">
              <span className="font-medium text-ink">Test on a task</span>
              <input className={fieldClass()} value={taskKey} onChange={(e) => (setTested(null), setTaskKey(e.target.value))} placeholder="ACME-12" maxLength={40} data-rule-test-task />
            </label>
            <Button type="button" variant="secondary" onClick={runTest} loading={test.isPending}>
              Test
            </Button>
          </div>
          <p className="text-xs text-ink-2">Shows what this rule would do to the task if its “When” happened now. Nothing is changed and no one is notified.</p>
          <div role="status" aria-live="polite" data-rule-test-result>
            {test.isError ? <p className="text-sm text-danger">{words(test.error, 'Couldn’t test it. Please try again.')}</p> : null}
            {tested ? (
              tested.matches ? (
                <div className="text-sm">
                  <p className="font-medium text-ink">On {tested.task.key} · {tested.task.title}, it would:</p>
                  <ul className="mt-1 list-disc ps-5">
                    {tested.steps.map((s, i) => (
                      <li key={i} className={s.status === 'failed' ? 'text-danger' : s.status === 'nothing' ? 'text-ink-2' : 'text-ink'}>
                        {s.words}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-sm text-ink">It wouldn’t run on {tested.task.key}: {tested.reason}</p>
              )
            ) : null}
          </div>
        </fieldset>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" loading={save.isPending}>{id ? 'Save rule' : 'Add rule'}</Button>
          <Button type="button" variant="secondary" onClick={() => onDone(null)} disabled={save.isPending}>Cancel</Button>
          <label className={`flex items-center gap-2 text-sm ${TOUCH}`}>
            <input type="checkbox" className={checkClass} checked={r.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
            On
          </label>
        </div>
        {problem ? <p role="alert" className="text-sm text-danger" data-rule-problem>{problem}</p> : null}
        {save.isError ? <p role="alert" className="text-sm text-danger">{words(save.error, 'Couldn’t save the rule. Please try again.')}</p> : null}
      </form>
    </section>
  );
}

function ActionFields({ action, people, onChange }: { action: RuleAction; people: { id: string; name: string }[]; onChange: (a: RuleAction) => void }) {
  switch (action.type) {
    case 'NOTIFY':
      return (
        <div className="grid gap-3">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm" role="group" aria-label="Who to notify">
            {GROUP_CHOICES.map((g) => (
              <label key={g.value} className={`flex items-center gap-2 ${TOUCH}`}>
                <input
                  type="checkbox"
                  className={checkClass}
                  checked={action.groups.includes(g.value)}
                  onChange={() => onChange({ ...action, groups: action.groups.includes(g.value) ? action.groups.filter((x) => x !== g.value) : [...action.groups, g.value as NotifyGroup] })}
                />
                {g.label}
              </label>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <PeoplePicker label="Also these people" people={people} value={action.userIds} onChange={(ids) => onChange({ ...action, userIds: ids })} />
            <label className="grid gap-1 text-sm">
              <span className="font-medium text-ink">Message (optional)</span>
              <input className={fieldClass()} maxLength={200} value={action.message ?? ''} onChange={(e) => onChange({ ...action, message: e.target.value || null })} placeholder="{task} is done" />
            </label>
          </div>
        </div>
      );
    case 'SET_PRIORITY':
      return (
        <label className="grid max-w-xs gap-1 text-sm">
          <span className="font-medium text-ink">Priority</span>
          <select className={fieldClass()} value={action.priority} onChange={(e) => onChange({ ...action, priority: e.target.value as RulePriority })}>
            {PRIORITY_CHOICES.map((c) => (
              <option key={c.value} value={c.value}>{c.label}</option>
            ))}
          </select>
        </label>
      );
    case 'MOVE_TO_STATUS':
      return (
        <label className="grid max-w-xs gap-1 text-sm">
          <span className="font-medium text-ink">Status</span>
          <select className={fieldClass()} value={action.status} onChange={(e) => onChange({ ...action, status: e.target.value as RuleStatus })}>
            {STATUS_CHOICES.map((c) => (
              <option key={c.value} value={c.value}>{c.label}</option>
            ))}
          </select>
        </label>
      );
    case 'ADD_ASSIGNEE':
    case 'ADD_WATCHER':
      return (
        <label className="grid max-w-sm gap-1 text-sm">
          <span className="font-medium text-ink">Person</span>
          <select className={fieldClass()} value={action.userId} onChange={(e) => onChange({ ...action, userId: e.target.value })}>
            <option value="">Pick a person…</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </label>
      );
    case 'ADD_TAG':
      return (
        <label className="grid max-w-sm gap-1 text-sm">
          <span className="font-medium text-ink">Tag</span>
          <input className={fieldClass()} maxLength={40} value={action.tag} onChange={(e) => onChange({ ...action, tag: e.target.value })} list="rule-tag-names" />
        </label>
      );
    case 'ADD_CATEGORY':
      return (
        <label className="grid max-w-sm gap-1 text-sm">
          <span className="font-medium text-ink">Category (by name; skipped in projects without it)</span>
          <input className={fieldClass()} maxLength={60} value={action.category} onChange={(e) => onChange({ ...action, category: e.target.value })} />
        </label>
      );
    case 'ADD_COMMENT':
      return (
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">Comment</span>
          <textarea className={fieldClass(false, 'min-h-20')} maxLength={1000} value={action.text} onChange={(e) => onChange({ ...action, text: e.target.value })} placeholder="This task is {days} days overdue." />
        </label>
      );
  }
}
