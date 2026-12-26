import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { systemSettingsApi, type ApiSetting } from '../../api/system-settings';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { Toggle } from '../ui/Toggle';
import { LoadError } from '../ui/LoadError';
import { SettingCardTitle } from '../settings-hub/SettingCardTitle';
import { AI_DAILY_STATUS_KEY } from '../../api/ai-daily';
import { AI_FILES_STATUS_KEY } from '../ai-files/ai-files';
import { HELPER_STATUS_KEY } from '../training/CourseHelper';
import { MeetingAiSettingsCard } from '../meeting-ai/settings-lazy';
import { MEETING_AI_ROWS } from '../meeting-ai/meeting-ai-value';
import { t } from '../../lib/i18n';
import { AI_FEATURE_GROUPS, type FeatureGroup, type FeatureRow } from './feature-groups';
import { featureCounts } from './overview';
import { PartHeading, SearchBox, TOUCH } from './shared';

export { AI_FEATURE_GROUPS } from './feature-groups';

export const SETTINGS_KEY = ['system-settings'] as const;

function SwitchGroup({ group, rows, count, settings, loading }: { group: FeatureGroup; rows: FeatureRow[]; count?: ReactNode; settings: ApiSetting[]; loading: boolean }) {
  const qc = useQueryClient();
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: ({ key, on }: { key: string; on: boolean }) => systemSettingsApi(apiClient).set(key, on),
    onSuccess: (saved) => {
      setProblem(null);
      qc.setQueryData<ApiSetting[]>(SETTINGS_KEY, (old) => [...(Array.isArray(old) ? old : []).filter((s) => s.key !== saved.key), saved]);
      void qc.invalidateQueries({ queryKey: SETTINGS_KEY });
      void qc.invalidateQueries({ queryKey: AI_DAILY_STATUS_KEY });
      void qc.invalidateQueries({ queryKey: AI_FILES_STATUS_KEY });
      void qc.invalidateQueries({ queryKey: HELPER_STATUS_KEY });
      void qc.invalidateQueries({ queryKey: ['ai-projects'] });
      void qc.invalidateQueries({ queryKey: ['room-insights'] });
    },
    onError: (err) => setProblem(err instanceof Error ? err.message : t('Couldn’t save the switch. Please try again.')),
  });
  const valueOf = (r: FeatureRow) => {
    const v = settings.find((s) => s.key === r.key)?.value;
    return typeof v === 'boolean' ? v : r.def;
  };
  const headingId = `ai-features-${group.id}-h`;
  return (
    <section className="card card-pad" aria-labelledby={headingId} data-ai-feature-group={group.id} {...group.attrs}>
      <SettingCardTitle id={headingId} icon={group.icon} action={count}>{t(group.title)}</SettingCardTitle>
      <p className="mb-2 text-sm text-ink-2">{t(group.intro)}</p>
      {problem ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
      <ul className="divide-y divide-line border-t border-line">
        {rows.map((r) => (
          <li key={r.key} className="flex items-start justify-between gap-4 py-3 last:pb-0">
            <div className="min-w-0">
              <p className="text-sm font-medium text-ink">{t(r.label)}</p>
              <p id={`${r.key}-hint`} className="text-xs text-ink-2">{t(r.hint)}</p>
            </div>
            <Toggle on={valueOf(r)} label={t(r.label)} describedBy={`${r.key}-hint`} disabled={loading || save.isPending} onChange={() => save.mutate({ key: r.key, on: !valueOf(r) })} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The one "AI features" area (AI Management; System Settings links here): the switches by group, with a search. */
export function AiFeaturesArea() {
  const q = useQuery({ queryKey: SETTINGS_KEY, queryFn: () => systemSettingsApi(apiClient).list() });
  const [query, setQuery] = useState('');
  const settings = Array.isArray(q.data) ? q.data : [];
  const counts = q.data ? featureCounts(settings).groups : null;
  const [daily, projects, rooms, languageFiles] = AI_FEATURE_GROUPS;

  const term = query.trim().toLocaleLowerCase('en');
  /** The switches a search finds by name or explanation; a group's own name finds all of its switches. */
  const matching = <R extends { label: string; hint: string }>(title: string, rows: R[]): R[] =>
    !term || title.toLocaleLowerCase('en').includes(term) ? rows : rows.filter((r) => `${t(r.label)} ${t(r.hint)}`.toLocaleLowerCase('en').includes(term));
  const count = (id: string) => {
    const c = counts?.[id];
    return c ? (
      <Badge tone={c.on > 0 ? 'success' : 'neutral'} className="mt-2">
        {t('{on} of {total} on', { on: c.on, total: c.total })}
      </Badge>
    ) : null;
  };
  const card = (group: FeatureGroup) => {
    const rows = matching(t(group.title), group.rows);
    return rows.length > 0 ? (
      <div key={group.id} className="mb-4 break-inside-avoid">
        <SwitchGroup group={group} rows={rows} count={count(group.id)} settings={settings} loading={q.isLoading} />
      </div>
    ) : null;
  };
  const meetingRows = matching(t('Meetings'), MEETING_AI_ROWS);
  const none = meetingRows.length === 0 && AI_FEATURE_GROUPS.every((g) => matching(t(g.title), g.rows).length === 0);

  return (
    <section id="ai-features" aria-labelledby="ai-features-h">
      <PartHeading
        id="ai-features-h"
        title={t('AI features')}
        action={<SearchBox value={query} onChange={setQuery} label={t('Search AI features')} placeholder={t('Search features')} className="w-full sm:w-72" />}
      >
        {t('Switch each feature on or off for everyone. Changes save at once. Every feature also needs a chat model.')}
      </PartHeading>
      {q.isError ? (
        <LoadError what={t('the AI feature switches')} onRetry={() => void q.refetch()} className="card card-pad" />
      ) : none ? (
        <EmptyState
          compact
          title={t('No feature matches your search.')}
          action={
            <Button variant="secondary" size="sm" className={TOUCH} onClick={() => setQuery('')}>
              {t('Clear search')}
            </Button>
          }
        />
      ) : (
        // Columns, not a grid: the groups differ a lot in height, and each then starts right under the one before.
        <div className="-mb-4 gap-4 lg:columns-2 2xl:columns-3">
          {card(daily)}
          {card(projects)}
          {meetingRows.length > 0 ? (
            <div data-ai-feature-group="meetings" className="mb-4 break-inside-avoid">
              <MeetingAiSettingsCard keys={meetingRows.map((r) => r.key)} count={count('meetings')} />
            </div>
          ) : null}
          {card(rooms)}
          {card(languageFiles)}
        </div>
      )}
    </section>
  );
}
