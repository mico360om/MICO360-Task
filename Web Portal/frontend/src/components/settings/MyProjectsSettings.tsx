import { useMyProjectsOnly, useMyProjectsOnlyLoading, useSetMyProjectsOnly } from '../../lib/useMyProjectsOnly';
import { useAuthStore } from '../../stores/auth-store';
import { Toggle } from '../ui/Toggle';
import { SettingCardTitle } from '../settings-hub/SettingCardTitle';
import { msg, t } from '../../lib/i18n';
import { mayShowOwnProjectsOnly } from '../../lib/roles';

/** The switch's words (the Projects page and the board say "Showing only your projects"). */
export const MY_PROJECTS_WORDS = {
  heading: msg('Projects'),
  label: msg('Show my projects only'),
  hint: msg('Lists everywhere show only the projects you own, manage or are on the team of. You can still open any project by its link.'),
  /** The same, about another administrator or Manager (User Management → Manage account, 1.22.3). */
  hintTheirs: msg('Lists everywhere show only the projects they own, manage or are on the team of. They can still open any project by its link.'),
  failed: msg('Couldn’t save that change. Please try again.'),
} as const;

/**
 * Settings → Projects (administrators and company Managers): "Show my projects only". Saved on the server for every
 * device and session; changing it reads every list again.
 */
export function MyProjectsSettings() {
  const may = useAuthStore((s) => mayShowOwnProjectsOnly(s.user?.roles));
  const on = useMyProjectsOnly();
  const loading = useMyProjectsOnlyLoading();
  const save = useSetMyProjectsOnly();
  if (!may) return null;
  return (
    <section className="card card-pad h-full" aria-labelledby="my-projects-heading">
      <SettingCardTitle id="my-projects-heading" icon="projects" chip={on ? { text: t('On'), tone: 'success' } : { text: t('Off'), tone: 'neutral' }}>
        {t(MY_PROJECTS_WORDS.heading)}
      </SettingCardTitle>
      {save.isError ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{t(MY_PROJECTS_WORDS.failed)}</p> : null}
      <div className="flex items-center justify-between gap-4 border-t border-line pt-3">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">{t(MY_PROJECTS_WORDS.label)}</div>
          <div id="my-projects-hint" className="text-xs text-ink-2">{t(MY_PROJECTS_WORDS.hint)}</div>
        </div>
        <Toggle on={save.isPending ? save.variables === true : on} onChange={() => save.mutate(!on)} label={t(MY_PROJECTS_WORDS.label)} describedBy="my-projects-hint" disabled={save.isPending || loading} />
      </div>
    </section>
  );
}
