import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { automationRulesApi, type RuleReach } from '../../api/automation-rules';
import { reachSentence, slimDraft, type ReachDraft } from '../../lib/automation-rule-message';
import { plural, t } from '../../lib/i18n';
import { ConfirmDialog } from '../ui/ConfirmDialog';

/**
 * Automatic rules → a rule's reach (owner, 17 Dec 2026: "Show the rule's reach before it's enabled … For company-wide
 * rules, make the scope especially clear"). The form asks the server as the rule is changed (a moment after the last
 * change; typing a message doesn't ask again), shows "Applies to 18 projects and may notify 42 people" by Save and the
 * On switch, marks a company-wide rule plainly, and asks before one is switched on for the whole company.
 */

export const REACH_KEY = ['automation-rules', 'reach'] as const;

/** The reach of the rule in the form (and a real task to preview its messages with). */
export function useDraftReach(draft: ReachDraft, enabled = true) {
  const api = automationRulesApi(apiClient);
  const key = JSON.stringify(slimDraft(draft));
  const [asked, setAsked] = useState(key);
  useEffect(() => {
    const h = setTimeout(() => setAsked(key), 350);
    return () => clearTimeout(h);
  }, [key]);
  return useQuery({
    queryKey: [...REACH_KEY, asked],
    queryFn: () => api.reach(JSON.parse(asked) as ReachDraft),
    enabled: enabled && !!draft.companyId,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

/** "Applies to 18 projects and may notify 42 people." — and while it is worked out. */
export function ReachLine({ reach, loading, failed, className = '' }: { reach: RuleReach | undefined; loading: boolean; failed: boolean; className?: string }) {
  return (
    <p className={`text-sm ${failed ? 'text-ink-2' : 'text-ink'} ${className}`} aria-live="polite" data-rule-reach data-loading={loading ? '' : undefined}>
      {reach ? reachSentence(reach) : failed ? t('Couldn’t work out who this rule reaches.') : t('Working out who this rule reaches…')}
      {reach ? (
        <span className="ms-1 text-xs text-ink-2">{t('(“may”: it depends on which tasks match.)')}</span>
      ) : null}
    </p>
  );
}

/** "Whole company — all 18 projects, including new ones": a company-wide rule, marked. */
export function WholeCompanyNote({ projects, company, compact = false }: { projects: number | null; company: string | null; compact?: boolean }) {
  const scope =
    projects === null
      ? t('every project, including new ones')
      : plural(projects, { one: 'its {count} project, including new ones', other: 'all {count} projects, including new ones' });
  if (compact) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning" data-rule-whole-company>
        {t('Whole company')}
      </span>
    );
  }
  return (
    <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-ink" data-rule-whole-company>
      <span aria-hidden="true" className="font-semibold text-warning">!</span>
      <span>
        <strong className="font-semibold">{t('Whole company')}</strong> — {scope}
        {company ? <span className="text-ink-2"> · <bdi>{company}</bdi></span> : null}
      </span>
    </p>
  );
}

/** "Turn on for the whole company?" — with the reach, before a company-wide rule is switched on or saved on. */
export function ConfirmWholeCompany({
  name,
  company,
  reach,
  busy,
  error,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  name: string;
  company: string | null;
  reach: RuleReach | undefined;
  busy?: boolean;
  error?: string | null;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <ConfirmDialog title={t('Turn on for the whole company?')} confirmLabel={confirmLabel} keepLabel={t('Go back')} tone="primary" busy={busy} error={error} onConfirm={onConfirm} onClose={onClose}>
      <div className="grid gap-2" data-rule-confirm-whole-company>
        <p>
          {company
            ? t('“{name}” covers every project of {company}, including projects added later, and starts working at once.', { name: name.trim() || t('This rule'), company })
            : t('“{name}” covers every project of the company, including projects added later, and starts working at once.', { name: name.trim() || t('This rule') })}
        </p>
        <p className="font-medium text-ink" data-rule-confirm-reach>{reach ? reachSentence(reach) : t('Working out who this rule reaches…')}</p>
        <p>{t('To limit it, go back and choose “Only the projects I choose”.')}</p>
      </div>
    </ConfirmDialog>
  );
}
