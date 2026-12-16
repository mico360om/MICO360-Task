import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { systemSettingsApi, type ApiSetting } from '../../api/system-settings';
import { Toggle } from '../ui/Toggle';
import { LoadError } from '../ui/LoadError';
import { AI_DAILY_STATUS_KEY } from '../../api/ai-daily';
import { AI_FILES_STATUS_KEY } from '../ai-files/ai-files';
import { MeetingAiSettingsCard } from '../meeting-ai/settings-lazy';
import { msg, t } from '../../lib/i18n';

/**
 * 1.41.0: AI Management → "AI features" — every AI switch the lanes added, in ONE place, grouped by where it is used:
 * Daily work, Projects, Meetings, Rooms, Language & files. Each switch is on or off for everyone (System Settings keys,
 * saved at once); each feature also needs a chat model above. Meetings keeps its own value (one object, per company).
 */
interface Row {
  key: string;
  label: string;
  hint: string;
  /** The value while nobody has changed it. */
  def: boolean;
}
interface Group {
  id: string;
  title: string;
  intro: string;
  rows: Row[];
  /** Kept for the lanes' end-to-end checks and links. */
  attrs?: Record<string, string>;
}

const SETTINGS_KEY = ['system-settings'] as const;

export const AI_FEATURE_GROUPS: [Group, Group, Group, Group] = [
  {
    id: 'daily',
    title: msg('Daily work'),
    intro: msg('Helpers for each person’s day. They read only what the person may see, and nothing is saved without their click.'),
    rows: [
      { key: 'aiFeatures.morningBrief', label: msg('Morning brief'), hint: msg('A “Your day” card on the Dashboard and in the daily email: what is due, blocked, today’s meetings and what changed overnight, with a short summary written early each morning. Off: the card keeps the plain facts.'), def: true },
      { key: 'aiFeatures.inboxToTasks', label: msg('Inbox to tasks'), hint: msg('Paste an email or chat, or take a photo of handwritten notes; suggested tasks are checked by the person before they are made.'), def: true },
      { key: 'aiFeatures.smartReply', label: msg('Smart reply'), hint: msg('A suggested short answer in a comment’s reply box, in the comment’s language. Never sent by itself.'), def: true },
      { key: 'aiFeatures.catchUp', label: msg('Catch me up'), hint: msg('A button on a task: where it stands and what is next, from the task’s own history.'), def: true },
    ],
  },
  {
    id: 'projects',
    title: msg('Projects'),
    intro: msg('The facts always come from the project; the AI only words them. Nothing changes until a person confirms.'),
    attrs: { 'data-ai-projects-switches': '' },
    rows: [
      { key: 'aiProjects.status', label: msg('Team update'), hint: msg('A plain-English update for the team (progress, risks, late items, next steps) to copy or download as a PDF. Anyone who sees the project.'), def: true },
      { key: 'aiProjects.warnings', label: msg('Early warnings'), hint: msg('Slipping, quiet or overloaded work on the project page, with one-click actions that always ask first. Project managers, Managers and administrators.'), def: true },
      { key: 'aiProjects.workload', label: msg('Workload suggestions'), hint: msg('Who could take over tasks when someone has too much or is away. The manager approves each move.'), def: true },
      { key: 'aiProjects.plan', label: msg('Plan with AI'), hint: msg('A project’s milestones and tasks from a sentence, dated on working days, checked before saving.'), def: true },
      { key: 'aiProjects.weeklyNotice', label: msg('Weekly early-warning notice'), hint: msg('On the first day of the company’s week, each project manager gets a notice of their projects’ warnings (needs Early warnings on).'), def: false },
    ],
  },
  {
    id: 'rooms',
    title: msg('Rooms'),
    intro: msg('Find a room by typing, the right-size hint and Rooms › Insights use the chat model when rooms are in use.'),
    rows: [
      { key: 'rooms.insightsEmail', label: msg('Monthly room usage email'), hint: msg('On the first of each month, administrators and Managers get last month’s room usage in plain English.'), def: false },
    ],
  },
  {
    id: 'language-files',
    title: msg('Language & files'),
    intro: msg('Each runs only when someone presses it.'),
    rows: [
      { key: 'aiFeature.translate', label: msg('Translate with AI'), hint: msg('A “Translate” button under comments, task descriptions and meeting notes, and a translation in the minutes PDF, for people whose language is Arabic.'), def: true },
      { key: 'aiFeature.readFiles', label: msg('Read files with AI'), hint: msg('A “Read this file” button on a task’s PDFs and photos: amounts, invoice and PO numbers, dates and the supplier, and the task fields they could fill.'), def: true },
    ],
  },
];

function SwitchGroup({ group, settings, loading }: { group: Group; settings: ApiSetting[]; loading: boolean }) {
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
      void qc.invalidateQueries({ queryKey: ['ai-projects'] });
      void qc.invalidateQueries({ queryKey: ['room-insights'] });
    },
    onError: (err) => setProblem(err instanceof Error ? err.message : t('Couldn’t save the switch. Please try again.')),
  });
  const valueOf = (r: Row) => {
    const v = settings.find((s) => s.key === r.key)?.value;
    return typeof v === 'boolean' ? v : r.def;
  };
  const headingId = `ai-features-${group.id}-h`;
  return (
    <section className="card card-pad" aria-labelledby={headingId} data-ai-feature-group={group.id} {...group.attrs}>
      <h3 id={headingId} className="font-display text-base font-semibold text-ink">{t(group.title)}</h3>
      <p className="mb-2 text-sm text-ink-2">{t(group.intro)}</p>
      {problem ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
      <ul className="divide-y divide-line border-t border-line">
        {group.rows.map((r) => (
          <li key={r.key} className="flex items-start justify-between gap-4 py-3">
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

/** The one "AI features" area (AI Management; System Settings links here). */
export function AiFeaturesArea() {
  const q = useQuery({ queryKey: SETTINGS_KEY, queryFn: () => systemSettingsApi(apiClient).list() });
  const settings = Array.isArray(q.data) ? q.data : [];
  const [daily, projects, rooms, languageFiles] = AI_FEATURE_GROUPS;
  return (
    <section id="ai-features" aria-labelledby="ai-features-h" className="scroll-mt-20">
      <div className="mb-3">
        <h2 id="ai-features-h" className="font-display text-lg font-bold text-ink">{t('AI features')}</h2>
        <p className="text-sm text-ink-2">{t('Switch each feature on or off for everyone. Changes save at once. Every feature also needs a chat model above.')}</p>
      </div>
      {q.isError ? (
        <LoadError what={t('the AI feature switches')} onRetry={() => void q.refetch()} className="card card-pad" />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <SwitchGroup group={daily} settings={settings} loading={q.isLoading} />
          <SwitchGroup group={projects} settings={settings} loading={q.isLoading} />
          <div data-ai-feature-group="meetings">
            <MeetingAiSettingsCard />
          </div>
          <SwitchGroup group={rooms} settings={settings} loading={q.isLoading} />
          <SwitchGroup group={languageFiles} settings={settings} loading={q.isLoading} />
        </div>
      )}
    </section>
  );
}
