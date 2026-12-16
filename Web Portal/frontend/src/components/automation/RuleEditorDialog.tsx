import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { automationRulesApi, type AutomationRule, type RuleAction, type RuleConditions, type RuleInput, type RuleOptions, type RuleTestResult } from '../../api/automation-rules';
import {
  addCondition,
  cleanRule,
  conditionKinds,
  CONDITION_CHOICES,
  DELAY_MAX_MINUTES,
  DELAY_UNIT_CHOICES,
  delayMinutesOf,
  delayParts,
  isTimeTriggerType,
  MAX_ACTIONS,
  newAction,
  removeCondition,
  ruleProblem,
  splitNames,
  type ConditionKind,
  type DelayUnit,
} from '../../lib/automation-rule-words';
import { ruleText } from '../../lib/automation-rule-text';
import { ApiError } from '../../lib/api-client';
import { t } from '../../lib/i18n';
import { useDialog } from '../../hooks/useDialog';
import { Button } from '../ui/Button';
import { fieldClass } from '../ui/Field';
import { ModalPortal } from '../ui/ModalPortal';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { ActionFields, ActionTypeSelect, checkClass, ConditionRow, conditionLabel, TOUCH, TriggerFields, type ConditionTexts } from './RuleBlocks';
import { MissingValuesNote, RuleMessageContext } from './RuleMessageField';
import { ConfirmWholeCompany, ReachLine, useDraftReach, WholeCompanyNote } from './RuleReach';

export const RULES_KEY = ['automation-rules'] as const;
const words = (e: unknown, fallback: string) => (e instanceof ApiError && e.message && e.status < 500 ? e.message : fallback);

/**
 * The rule form (16 Dec 2026): a window — a bottom sheet on a phone — that reads like a sentence, in three blocks:
 * WHEN (one trigger), ONLY IF (rows added from a menu, all or any of them), DO (up to 8 steps, in order; optionally
 * after a wait). The whole rule in plain English shows under it as it is typed. Ctrl+S saves (the window's form).
 * 17 Dec 2026 (owner): the rule's reach by Save and the On switch ("Applies to 18 projects and may notify 42 people"),
 * a company-wide rule marked plainly and confirmed before it is saved switched on, and every message with an Insert
 * field menu, a live preview and how it is sent.
 */
export function RuleEditorDialog({ id, initial, options, onDone }: { id: string | null; initial: RuleInput; options: RuleOptions; onDone: (saved: AutomationRule | null) => void }) {
  const api = automationRulesApi(apiClient);
  const qc = useQueryClient();
  const dialogRef = useDialog(() => onDone(null));
  const headingId = useId();
  const listIds = { field: useId(), category: useId() };
  const [r, setR] = useState<RuleInput>(initial);
  const [shown, setShown] = useState<ConditionKind[]>(() => conditionKinds(initial.conditions));
  const [texts, setTexts] = useState<ConditionTexts>({ tags: initial.conditions.tags.join(', '), excludeTags: initial.conditions.excludeTags.join(', '), categories: initial.conditions.categories.join(', ') });
  const [delayUnit, setDelayUnit] = useState<DelayUnit>(initial.delayMinutes ? delayParts(initial.delayMinutes).unit : 'HOURS');
  const [delayAmount, setDelayAmount] = useState<number>(initial.delayMinutes ? delayParts(initial.delayMinutes).amount : 2);
  const [problem, setProblem] = useState<string | null>(null);
  const [taskKey, setTaskKey] = useState('');
  const [tested, setTested] = useState<RuleTestResult | null>(null);
  const [confirming, setConfirming] = useState<RuleInput | null>(null);
  const reach = useDraftReach({ companyId: r.companyId, projectIds: r.projectIds, actions: r.actions });
  const companyName = options.companies.find((c) => c.id === r.companyId)?.name ?? null;

  const people = options.people.filter((p) => p.companyIds.includes(r.companyId));
  const projects = options.projects.filter((p) => p.companyIds.includes(r.companyId));
  const inScope = (projectIds: string[]) => (r.projectIds?.length ? projectIds.some((x) => r.projectIds!.includes(x)) : projectIds.some((x) => projects.some((p) => p.id === x)));
  const fields = options.fields.filter((f) => inScope(f.projectIds));
  const categories = options.categories.filter((c) => inScope(c.projectIds));
  const timed = isTimeTriggerType(r.trigger.type);

  const patch = (p: Partial<RuleInput>) => {
    setTested(null);
    setR((x) => ({ ...x, ...p }));
  };
  const setConditions = (c: RuleConditions) => patch({ conditions: c });
  const setAction = (i: number, a: RuleAction) => patch({ actions: r.actions.map((x, j) => (j === i ? a : x)) });
  const moveAction = (i: number, by: -1 | 1) => {
    const next = [...r.actions];
    const [a] = next.splice(i, 1);
    next.splice(i + by, 0, a!);
    patch({ actions: next });
  };

  /** The rule as it stands (typed tags split, the delay in minutes, empty rows dropped). */
  const current = (): RuleInput =>
    cleanRule({
      ...r,
      conditions: { ...r.conditions, tags: splitNames(texts.tags), excludeTags: splitNames(texts.excludeTags), categories: splitNames(texts.categories) },
      delayMinutes: r.delayMinutes === null || timed ? null : delayMinutesOf(delayAmount, delayUnit),
    });
  // Recomputed on every draw: cheap (a few string joins).
  const sentence = (() => {
    const rule = current();
    const name = (u: string) => options.people.find((p) => p.id === u)?.name ?? t('someone');
    const company = options.companies.find((c) => c.id === r.companyId)?.name ?? null;
    const projectName = (p: string) => options.projects.find((x) => x.id === p)?.name ?? t('a project');
    return ruleText(rule, name, { company, projects: rule.projectIds?.map(projectName) ?? null }, projectName);
  })();

  const save = useMutation({
    mutationFn: (input: RuleInput) => {
      if (!id) return api.create(input);
      // The company stays as it was.
      const { name, enabled, projectIds, trigger, conditions, actions, delayMinutes } = input;
      return api.update(id, { name, enabled, projectIds, trigger, conditions, actions, delayMinutes });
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
    setProblem(p ? t(p) : null);
    if (p) return;
    // Switched on for the whole company: asked first, with its reach.
    if (input.enabled && input.projectIds === null) setConfirming(input);
    else save.mutate(input);
  };
  const runTest = () => {
    const input = current();
    const p = ruleProblem(input) ?? (taskKey.trim() ? null : t('Type a task number to test on, such as ACME-12.'));
    setProblem(p ? t(p) : null);
    if (!p) test.mutate(input);
  };

  const unusedKinds = CONDITION_CHOICES.filter((c) => !shown.includes(c.value));
  const block = 'grid gap-3 rounded-xl border border-line p-3 sm:p-4';
  const blockTitle = 'text-xs font-semibold uppercase tracking-wide text-brand';

  return (
    <ModalPortal>
      <div className={dialogLayer('wide')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={() => onDone(null)} aria-hidden="true" />
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={headingId} className={`card relative flex ${dialogPanel('wide')} animate-scale-in flex-col overflow-hidden`} data-rule-editor>
          <form
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
              <h2 id={headingId} className="text-base font-semibold text-ink">{id ? t('Edit “{name}”', { name: initial.name }) : t('New rule')}</h2>
              <button type="button" className={`rounded-lg px-2 text-xl text-ink-2 hover:text-ink ${TOUCH}`} aria-label={t('Close')} onClick={() => onDone(null)}>
                ×
              </button>
            </header>

            <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto px-4 py-4 sm:px-5">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1 text-sm">
                  <span className="font-medium text-ink">{t('Name')}</span>
                  <input className={fieldClass()} value={r.name} maxLength={120} onChange={(e) => patch({ name: e.target.value })} placeholder={t('Tell the manager when work is done')} data-rule-name />
                </label>
                <label className="grid gap-1 text-sm">
                  <span className="font-medium text-ink">{t('Company')}</span>
                  <select className={fieldClass()} value={r.companyId} disabled={!!id} onChange={(e) => patch({ companyId: e.target.value, projectIds: null })}>
                    {options.companies.map((c) => (
                      <option key={c.id} value={c.id} dir="auto">{c.name}</option>
                    ))}
                  </select>
                </label>
              </div>

              <fieldset className="grid gap-2">
                <legend className="mb-1 text-sm font-semibold text-ink">{t('Projects')}</legend>
                <div className="flex flex-wrap gap-x-5">
                  <label className={`flex items-center gap-2 text-sm ${TOUCH}`}>
                    <input type="radio" name="rule-projects" className={checkClass} checked={r.projectIds === null} onChange={() => patch({ projectIds: null })} />
                    {t('All projects of the company')}
                  </label>
                  <label className={`flex items-center gap-2 text-sm ${TOUCH}`}>
                    <input type="radio" name="rule-projects" className={checkClass} checked={r.projectIds !== null} onChange={() => patch({ projectIds: [] })} />
                    {t('Only the projects I choose')}
                  </label>
                </div>
                {r.projectIds !== null ? (
                  <div className="grid max-h-48 gap-1 overflow-y-auto rounded-lg border border-line p-2 sm:grid-cols-2">
                    {projects.length === 0 ? <p className="text-sm text-ink-2">{t('This company has no open projects.')}</p> : null}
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
                {r.projectIds === null ? <WholeCompanyNote projects={reach.data?.companyWide ? reach.data.projects : null} company={companyName} /> : null}
              </fieldset>

              <fieldset className={block} data-rule-when>
                <legend className={`${blockTitle} px-1`}>{t('When', undefined, 'rule')}</legend>
                <TriggerFields trigger={r.trigger} onChange={(trigger) => patch({ trigger, ...(isTimeTriggerType(trigger.type) ? { delayMinutes: null } : {}) })} fields={fields} fieldListId={listIds.field} />
              </fieldset>

              <fieldset className={block} data-rule-only-if>
                <legend className={`${blockTitle} px-1`}>{t('Only if')}</legend>
                {shown.length === 0 ? <p className="text-sm text-ink-2">{t('Every task it covers. Add a condition to narrow it down.')}</p> : null}
                {shown.length > 1 ? (
                  <label className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-ink">{t('Match')}</span>
                    <select className={fieldClass(false, 'w-auto')} value={r.conditions.match} onChange={(e) => setConditions({ ...r.conditions, match: e.target.value as 'ALL' | 'ANY' })} data-rule-match>
                      <option value="ALL">{t('all of these')}</option>
                      <option value="ANY">{t('any one of these')}</option>
                    </select>
                    <span className="text-xs text-ink-2">{t('(“Leave out” always applies)')}</span>
                  </label>
                ) : null}
                <ul className="grid gap-2">
                  {shown.map((kind) => (
                    <li key={kind} className="grid gap-2 rounded-lg bg-ground p-3" data-rule-condition={kind}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-ink">{conditionLabel(kind)}</span>
                        <button
                          type="button"
                          className={`text-sm text-ink-2 underline hover:text-danger ${TOUCH}`}
                          aria-label={t('Remove the condition “{name}”', { name: conditionLabel(kind) })}
                          onClick={() => {
                            setShown((s) => s.filter((k) => k !== kind));
                            if (kind === 'tags' || kind === 'excludeTags' || kind === 'categories') setTexts((x) => ({ ...x, [kind]: '' }));
                            setConditions(removeCondition(r.conditions, kind));
                          }}
                        >
                          {t('Remove')}
                        </button>
                      </div>
                      <ConditionRow
                        kind={kind}
                        c={r.conditions}
                        texts={texts}
                        onChange={setConditions}
                        onText={(k, v) => (setTested(null), setTexts((x) => ({ ...x, [k]: v })))}
                        people={people}
                        fields={fields}
                        fieldListId={listIds.field}
                        categoryListId={listIds.category}
                      />
                    </li>
                  ))}
                </ul>
                {unusedKinds.length ? (
                  <label className="grid max-w-xs gap-1 text-sm">
                    <span className="sr-only">{t('Add a condition')}</span>
                    <select
                      className={fieldClass()}
                      value=""
                      onChange={(e) => {
                        const kind = e.target.value as ConditionKind;
                        if (!kind) return;
                        setShown((s) => [...s, kind]);
                        setConditions(addCondition(r.conditions, kind));
                      }}
                      data-rule-add-condition
                    >
                      <option value="">{t('+ Add a condition…')}</option>
                      {unusedKinds.map((c) => (
                        <option key={c.value} value={c.value}>{t(c.label)}</option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </fieldset>

              <RuleMessageContext.Provider value={{ trigger: r.trigger, sample: reach.data?.sample ?? null, ruleName: r.name }}>
                <fieldset className={block} data-rule-do>
                  <legend className={`${blockTitle} px-1`}>{t('Do')}</legend>
                  {!timed ? (
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <label className={`flex items-center gap-2 ${TOUCH}`}>
                        <input type="checkbox" className={checkClass} checked={r.delayMinutes !== null} onChange={(e) => patch({ delayMinutes: e.target.checked ? delayMinutesOf(delayAmount, delayUnit) : null })} data-rule-delay />
                        {t('Wait first')}
                      </label>
                      {r.delayMinutes !== null ? (
                        <>
                          <input
                            type="number"
                            min={1}
                            max={DELAY_MAX_MINUTES}
                            className={fieldClass(false, 'w-20')}
                            aria-label={t('How long to wait')}
                            value={Number.isNaN(delayAmount) ? '' : delayAmount}
                            onChange={(e) => (setTested(null), setDelayAmount(e.target.valueAsNumber))}
                            data-rule-delay-amount
                          />
                          <select className={fieldClass(false, 'w-auto')} aria-label={t('Unit')} value={delayUnit} onChange={(e) => (setTested(null), setDelayUnit(e.target.value as DelayUnit))}>
                            {DELAY_UNIT_CHOICES.map((u) => (
                              <option key={u.value} value={u.value}>{t(u.label)}</option>
                            ))}
                          </select>
                          <span className="text-xs text-ink-2">{t('then do it only if the task still matches.')}</span>
                        </>
                      ) : null}
                    </div>
                  ) : null}
                  <ol className="grid gap-2">
                    {r.actions.map((a, i) => (
                      <li key={i} className="rounded-lg bg-ground p-3" data-rule-action={i}>
                        <div className="flex flex-wrap items-end gap-2">
                          <ActionTypeSelect index={i} value={a.type} onChange={(next) => setAction(i, next)} textsOn={options.textsOn === true} />
                          <div className="flex gap-1">
                            {i > 0 ? (
                              <Button type="button" variant="ghost" size="sm" onClick={() => moveAction(i, -1)} aria-label={t('Move action {n} up', { n: i + 1 })}>
                                ↑
                              </Button>
                            ) : null}
                            {i < r.actions.length - 1 ? (
                              <Button type="button" variant="ghost" size="sm" onClick={() => moveAction(i, 1)} aria-label={t('Move action {n} down', { n: i + 1 })}>
                                ↓
                              </Button>
                            ) : null}
                            {r.actions.length > 1 ? (
                              <Button type="button" variant="ghost" size="sm" onClick={() => patch({ actions: r.actions.filter((_, j) => j !== i) })} aria-label={t('Remove action {n}', { n: i + 1 })}>
                                {t('Remove')}
                              </Button>
                            ) : null}
                          </div>
                        </div>
                        <div className="mt-3">
                          <ActionFields action={a} people={people} projects={projects} fields={fields} categoryListId={listIds.category} fieldListId={listIds.field} onChange={(next) => setAction(i, next)} textsOn={options.textsOn === true} />
                        </div>
                      </li>
                    ))}
                  </ol>
                  {r.actions.length < MAX_ACTIONS ? (
                    <div>
                      <Button type="button" variant="secondary" size="sm" onClick={() => patch({ actions: [...r.actions, newAction('SET_PRIORITY')] })}>
                        {t('Add another action')}
                      </Button>
                    </div>
                  ) : null}
                  <MissingValuesNote />
                </fieldset>
              </RuleMessageContext.Provider>
              <datalist id="rule-tag-names">
                {options.tags.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
              <datalist id={listIds.field}>
                {fields.map((f) => (
                  <option key={f.name} value={f.name} />
                ))}
              </datalist>
              <datalist id={listIds.category}>
                {categories.map((c) => (
                  <option key={c.name} value={c.name} />
                ))}
              </datalist>

              <section className="rounded-xl bg-brand/5 p-3 text-sm" aria-label={t('The rule in a sentence')}>
                <p className="text-xs font-semibold uppercase tracking-wide text-ink-2">{t('In words')}</p>
                <p className="mt-1 text-ink" data-rule-sentence>{sentence}</p>
              </section>

              <fieldset className="grid gap-2 rounded-xl border border-dashed border-line p-3" data-rule-test>
                <legend className="sr-only">{t('Test on a task')}</legend>
                <div className="flex flex-wrap items-end gap-3">
                  <label className="grid gap-1 text-sm">
                    <span className="font-medium text-ink">{t('Test on a task')}</span>
                    <input className={fieldClass()} value={taskKey} onChange={(e) => (setTested(null), setTaskKey(e.target.value))} placeholder={t('ACME-12')} maxLength={40} data-rule-test-task />
                  </label>
                  <Button type="button" variant="secondary" onClick={runTest} loading={test.isPending}>
                    {t('Test')}
                  </Button>
                </div>
                <p className="text-xs text-ink-2">{t('Shows what this rule would do to the task if its “When” happened now. Nothing is changed and no one is notified.')}</p>
                <div role="status" aria-live="polite" data-rule-test-result>
                  {test.isError ? <p className="text-sm text-danger">{words(test.error, t('Couldn’t test it. Please try again.'))}</p> : null}
                  {tested ? (
                    tested.matches ? (
                      <div className="text-sm">
                        <p className="font-medium text-ink">
                          {tested.later ? t('On {task}, {later} it would:', { task: `${tested.task.key} · ${tested.task.title}`, later: tested.later }) : t('On {task}, it would:', { task: `${tested.task.key} · ${tested.task.title}` })}
                        </p>
                        <ul className="mt-1 list-disc ps-5">
                          {tested.steps.map((s, i) => (
                            <li key={i} className={s.status === 'failed' ? 'text-danger' : s.status === 'nothing' ? 'text-ink-2' : 'text-ink'}>
                              {s.words}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <p className="text-sm text-ink">{t('It wouldn’t run on {task}: {reason}', { task: tested.task.key, reason: tested.reason ?? '' })}</p>
                    )
                  ) : null}
                </div>
              </fieldset>
            </div>

            <footer className="grid gap-2 border-t border-line px-4 py-3 sm:px-5">
              {problem ? <p role="alert" className="text-sm text-danger" data-rule-problem>{problem}</p> : null}
              {save.isError ? <p role="alert" className="text-sm text-danger">{words(save.error, t('Couldn’t save the rule. Please try again.'))}</p> : null}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {r.projectIds === null ? <WholeCompanyNote projects={null} company={null} compact /> : null}
                <ReachLine reach={reach.data} loading={reach.isFetching} failed={reach.isError} />
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" loading={save.isPending}>{id ? t('Save rule') : t('Add rule')}</Button>
                <Button type="button" variant="secondary" onClick={() => onDone(null)} disabled={save.isPending}>{t('Cancel')}</Button>
                <label className={`flex items-center gap-2 text-sm ${TOUCH}`}>
                  <input type="checkbox" className={checkClass} checked={r.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
                  {t('On')}
                </label>
                <span className="ms-auto hidden text-xs text-ink-2 sm:inline">{t('Ctrl+S saves')}</span>
              </div>
            </footer>
          </form>
        </div>
      </div>
      {confirming ? (
        <ConfirmWholeCompany
          name={confirming.name}
          company={companyName}
          reach={reach.data}
          busy={save.isPending}
          error={save.isError ? words(save.error, t('Couldn’t save the rule. Please try again.')) : null}
          confirmLabel={!id ? t('Add and turn it on') : initial.enabled && initial.projectIds === null ? t('Save and keep it on') : t('Save and turn it on')}
          onConfirm={() => save.mutate(confirming)}
          onClose={() => setConfirming(null)}
        />
      ) : null}
    </ModalPortal>
  );
}
