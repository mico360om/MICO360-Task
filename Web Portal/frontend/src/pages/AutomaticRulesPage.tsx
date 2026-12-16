import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { automationRulesApi, type AutomationRule, type RuleInput, type RuleReach } from '../api/automation-rules';
import { blankRule, copyOf, fromTemplate, MAX_RULES, toInput } from '../lib/automation-rule-words';
import { t, plural, currentLang } from '../lib/i18n';
import { ruleText } from '../lib/automation-rule-text';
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
import { RuleEditorDialog, RULES_KEY } from '../components/automation/RuleEditorDialog';
import { RuleRunHistory } from '../components/automation/RuleRunHistory';
import { RuleTemplatesDialog, TemplateCards } from '../components/automation/RuleTemplates';
import { ConfirmWholeCompany, REACH_KEY, WholeCompanyNote } from '../components/automation/RuleReach';
import { reachSentence } from '../lib/automation-rule-message';
import { dateTimeTextL } from '../lib/i18n/day-words-l10n';

export { RULES_KEY };
const OPTIONS_KEY = ['automation-rules', 'options'] as const;

const words = (e: unknown, fallback: string) => (e instanceof ApiError && e.message && e.status < 500 ? e.message : fallback);

/**
 * System Settings → Automatic rules (administrators, and company Managers for their own companies; 15 Dec 2026):
 * "when this happens, do that" rules for each company. 16 Dec 2026: more options, ready-made rules, Duplicate, the
 * rules' order (they run in it), runs in the last 7 and 30 days, and a filtered run history with an Excel export.
 * The rule form is a window (a bottom sheet on a phone) that reads like a sentence.
 * 17 Dec 2026 (owner): each card says the rule's reach ("Applies to 18 projects and may notify 42 people"; one cheap
 * request for the whole list), marks a company-wide rule, and switching one on asks first.
 */
export function AutomaticRulesPage() {
  usePageName(t('Automatic rules'));
  const api = automationRulesApi(apiClient);
  const qc = useQueryClient();
  const options = useQuery({ queryKey: OPTIONS_KEY, queryFn: () => api.options() });
  const [companyId, setCompanyId] = useState('');
  const [editing, setEditing] = useState<{ id: string | null; draft: RuleInput } | null>(null);
  const [choosing, setChoosing] = useState(false);
  // A company Manager (owner, 15 Dec 2026) comes from the menu, not System Settings (administrators only).
  const isAdmin = useAuthStore((s) => s.isAdmin());
  const companies = options.data?.companies ?? [];
  useEffect(() => {
    if (!companyId && companies.length) setCompanyId(companies[0]!.id);
  }, [companyId, companies]);
  const rules = useQuery({ queryKey: [...RULES_KEY, companyId], queryFn: () => api.list(companyId), enabled: !!companyId });
  const list = rules.data ?? [];
  // Each rule's reach (one request for the list; refreshed with the rules).
  const reach = useQuery({ queryKey: [...REACH_KEY, 'list', companyId, rules.dataUpdatedAt], queryFn: () => api.reachAll(companyId), enabled: !!companyId && !!rules.data, staleTime: 30_000 });
  const companyName = companies.find((c) => c.id === companyId)?.name ?? null;
  const full = list.length >= MAX_RULES;
  const reorder = useMutation({
    mutationFn: (ids: string[]) => api.reorder(companyId, ids),
    onSuccess: (data) => qc.setQueryData([...RULES_KEY, companyId], data),
    onError: () => void qc.invalidateQueries({ queryKey: RULES_KEY }),
  });
  // The server writes each rule's sentence in English; in another language the page writes it from the rule itself.
  const summaryOf = (r: AutomationRule): string => {
    if (currentLang() === 'en' || !options.data) return r.summary;
    const o = options.data;
    const name = (u: string) => o.people.find((p) => p.id === u)?.name ?? t('someone');
    const projectName = (p: string) => o.projects.find((x) => x.id === p)?.name ?? t('a project');
    const company = o.companies.find((c) => c.id === r.companyId)?.name ?? null;
    return ruleText(toInput(r), name, { company, projects: r.projectIds?.map(projectName) ?? null }, projectName);
  };
  const move = (i: number, by: -1 | 1) => {
    const ids = list.map((r) => r.id);
    const [x] = ids.splice(i, 1);
    ids.splice(i + by, 0, x!);
    reorder.mutate(ids);
  };

  return (
    <div data-automatic-rules>
      <PageHeader
        eyebrow={isAdmin ? <Link to="/admin/settings" className="tap hover:text-ink hover:underline">{t('System Settings')}</Link> : undefined}
        title={t('Automatic rules')}
        subtitle={t('When something happens to a task, do something for you.')}
        actions={
          <Button type="button" onClick={() => setChoosing(true)} disabled={!companyId || full} data-rules-new>
            {t('New rule')}
          </Button>
        }
      />
      {options.isError ? (
        <LoadError what={t('the automatic rules')} onRetry={() => void options.refetch()} />
      ) : !options.data ? (
        <p className="text-sm text-ink-2">{t('Loading…')}</p>
      ) : companies.length === 0 ? (
        <p className="text-sm text-ink-2">{t('There is no active company yet.')}</p>
      ) : (
        <div className="grid gap-4">
          {companies.length > 1 ? (
            <label className="grid max-w-sm gap-1 text-sm">
              <span className="font-medium text-ink">{t('Company')}</span>
              <select className={fieldClass()} value={companyId} onChange={(e) => setCompanyId(e.target.value)} data-rules-company>
                {companies.map((c) => (
                  <option key={c.id} value={c.id} dir="auto">{c.name}</option>
                ))}
              </select>
            </label>
          ) : null}
          {rules.isError ? (
            <LoadError what={t('the rules')} onRetry={() => void rules.refetch()} />
          ) : !rules.data ? (
            <p className="text-sm text-ink-2">{t('Loading…')}</p>
          ) : list.length === 0 ? (
            <section className="card card-pad grid gap-3 text-sm" data-rules-empty>
              <div>
                <p className="font-medium text-ink">{t('No automatic rules yet.')}</p>
                <p className="mt-1 text-ink-2">{t('Start from one of these, or press New rule.')}</p>
              </div>
              <TemplateCards onPick={(tpl) => setEditing({ id: null, draft: fromTemplate(tpl, companyId) })} />
            </section>
          ) : (
            <>
              {list.length > 1 ? <p className="text-xs text-ink-2">{t('Rules run in this order, top first. Use the arrows to change it.')}</p> : null}
              <ul className="grid gap-3" aria-label={t('Rules')}>
                {list.map((r, i) => (
                  <RuleCard
                    key={r.id}
                    rule={r}
                    summary={summaryOf(r)}
                    reach={reach.data?.[r.id]}
                    company={companyName}
                    first={i === 0}
                    last={i === list.length - 1}
                    moving={reorder.isPending}
                    onMove={(by) => move(i, by)}
                    onEdit={() => setEditing({ id: r.id, draft: toInput(r) })}
                    onDuplicate={full ? null : () => setEditing({ id: null, draft: copyOf(r) })}
                  />
                ))}
              </ul>
              {reorder.isError ? <p role="alert" className="text-sm text-danger">{words(reorder.error, t('Couldn’t change the order. Please try again.'))}</p> : null}
            </>
          )}
          {full ? <p className="text-sm text-ink-2">{t('This company has 50 rules, the most it can have.')}</p> : null}
          <p className="text-xs text-ink-2">
            {t('The overdue and blocked escalations in Notification & Scheduling still run as before. A rule’s own changes never start other rules, and rules never delete anything.')}
          </p>
        </div>
      )}
      {choosing ? (
        <RuleTemplatesDialog
          onClose={() => setChoosing(false)}
          onBlank={() => (setChoosing(false), setEditing({ id: null, draft: blankRule(companyId) }))}
          onPick={(tpl) => (setChoosing(false), setEditing({ id: null, draft: fromTemplate(tpl, companyId) }))}
        />
      ) : null}
      {editing && options.data ? (
        <RuleEditorDialog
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
    </div>
  );
}

function RuleCard({
  rule,
  summary,
  reach,
  company,
  first,
  last,
  moving,
  onMove,
  onEdit,
  onDuplicate,
}: {
  rule: AutomationRule;
  summary: string;
  /** Its reach (undefined while it is worked out). */
  reach: RuleReach | undefined;
  company: string | null;
  first: boolean;
  last: boolean;
  moving: boolean;
  onMove: (by: -1 | 1) => void;
  onEdit: () => void;
  onDuplicate: (() => void) | null;
}) {
  const api = automationRulesApi(apiClient);
  const qc = useQueryClient();
  const zone = useCompanyTimeZone();
  const [showRuns, setShowRuns] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmOn, setConfirmOn] = useState(false);
  const wholeCompany = rule.projectIds === null;
  const hint = useId();
  const refresh = () => void qc.invalidateQueries({ queryKey: RULES_KEY });
  const toggle = useMutation({ mutationFn: (on: boolean) => api.update(rule.id, { enabled: on }), onSuccess: () => (setConfirmOn(false), refresh()) });
  // Switching a company-wide rule on asks first, with its reach.
  const flip = () => (!rule.enabled && wholeCompany ? setConfirmOn(true) : toggle.mutate(!rule.enabled));
  const remove = useMutation({ mutationFn: () => api.remove(rule.id), onSuccess: () => (setDeleting(false), refresh()) });
  const counts = rule.counts ?? { week: 0, month: 0 };
  return (
    <li className="card card-pad" data-rule={rule.id}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-ink" dir="auto">{rule.name}</h2>
            {wholeCompany ? <WholeCompanyNote projects={null} company={null} compact /> : null}
          </div>
          <p id={hint} className="mt-0.5 text-sm text-ink-2" data-rule-summary>{summary}</p>
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-ink-2">
            <span data-rule-counts>
              {plural(counts.week, { one: '{count} run in the last 7 days', other: '{count} runs in the last 7 days' })} · {plural(counts.month, { one: '{count} in 30 days', other: '{count} in 30 days' })}
            </span>
            <span>{rule.lastRunAt ? t('Last ran {when}', { when: dateTimeTextL(rule.lastRunAt, zone) }) : t('Hasn’t run yet')}</span>
          </p>
          {reach ? (
            <p className="mt-1 text-xs text-ink" data-rule-card-reach>
              {reachSentence(reach)}
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-sm text-ink-2" aria-hidden="true">{rule.enabled ? t('On') : t('Off')}</span>
          <Toggle on={rule.enabled} onChange={flip} label={t('{name}: on', { name: rule.name })} disabled={toggle.isPending} describedBy={hint} />
        </div>
      </div>
      {toggle.isError ? <p role="alert" className="mt-2 text-sm text-danger">{words(toggle.error, t('Couldn’t change it. Please try again.'))}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={onEdit}>{t('Edit')}</Button>
        <Button type="button" variant="secondary" size="sm" onClick={() => setShowRuns((v) => !v)} aria-expanded={showRuns}>
          {showRuns ? t('Hide run history') : t('Run history')}
        </Button>
        {onDuplicate ? (
          <Button type="button" variant="ghost" size="sm" onClick={onDuplicate} data-rule-duplicate>{t('Duplicate')}</Button>
        ) : null}
        <Button type="button" variant="ghost" size="sm" onClick={() => setDeleting(true)}>{t('Delete')}</Button>
        <span className="ms-auto flex gap-1">
          {!first ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => onMove(-1)} disabled={moving} aria-label={t('Move “{name}” up', { name: rule.name })} data-rule-up>
              ↑
            </Button>
          ) : null}
          {!last ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => onMove(1)} disabled={moving} aria-label={t('Move “{name}” down', { name: rule.name })} data-rule-down>
              ↓
            </Button>
          ) : null}
        </span>
      </div>
      {showRuns ? <RuleRunHistory ruleId={rule.id} ruleName={rule.name} /> : null}
      {confirmOn ? (
        <ConfirmWholeCompany
          name={rule.name}
          company={company}
          reach={reach}
          busy={toggle.isPending}
          error={toggle.isError ? words(toggle.error, t('Couldn’t change it. Please try again.')) : null}
          confirmLabel={t('Turn it on')}
          onConfirm={() => toggle.mutate(true)}
          onClose={() => setConfirmOn(false)}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          title={t('Delete “{name}”?', { name: rule.name })}
          confirmLabel={t('Delete rule')}
          busy={remove.isPending}
          error={remove.isError ? words(remove.error, t('Couldn’t delete it. Please try again.')) : undefined}
          onConfirm={() => remove.mutate()}
          onClose={() => setDeleting(false)}
        >
          {t('It stops at once and its run history goes with it. Changes it already made stay. To pause it instead, switch it off.')}
        </ConfirmDialog>
      ) : null}
    </li>
  );
}
