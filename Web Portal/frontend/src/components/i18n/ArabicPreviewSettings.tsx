import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { systemSettingsApi } from '../../api/system-settings';
import { SettingCardTitle } from '../settings-hub/SettingCardTitle';
import { isArabicPreview, msg, t, type ArabicPreview } from '../../lib/i18n';

export const ARABIC_PREVIEW_KEY = 'language.arabicPreview';

const CHOICES: { value: ArabicPreview; label: string }[] = [
  { value: 'off', label: msg('Nobody') },
  { value: 'admins', label: msg('Administrators') },
  { value: 'everyone', label: msg('Everyone') },
];

/**
 * Arabic version (Dec 2026) — System Settings → "Arabic (preview)": who may switch the website to Arabic while it is
 * being built (off until an administrator changes it). Open pages follow at once (the server's config:changed).
 */
export function ArabicPreviewSettings() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['system-settings'], queryFn: () => systemSettingsApi(apiClient).list() });
  const settings = Array.isArray(q.data) ? q.data : [];
  const stored = settings.find((s) => s.key === ARABIC_PREVIEW_KEY)?.value;
  const value: ArabicPreview = isArabicPreview(stored) ? stored : 'off';
  const save = useMutation({
    mutationFn: (next: ArabicPreview) => systemSettingsApi(apiClient).set(ARABIC_PREVIEW_KEY, next),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['system-settings'] });
      void qc.invalidateQueries({ queryKey: ['app-config'] });
    },
  });
  return (
    <section className="card card-pad h-full" aria-labelledby="arabic-preview-heading">
      <SettingCardTitle id="arabic-preview-heading" icon="language">
        {t('Arabic (preview)')}
      </SettingCardTitle>
      <p id="arabic-preview-hint" className="mb-4 text-sm text-ink-2">
        {t('Who can switch the website to Arabic while it is being finished. Pages not translated yet stay in English.')}
      </p>
      {save.isError ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{t('Couldn’t save the setting. Please try again.')}</p> : null}
      <div role="radiogroup" aria-labelledby="arabic-preview-heading" aria-describedby="arabic-preview-hint" className="inline-flex flex-wrap rounded-lg border border-line p-0.5">
        {CHOICES.map((c) => (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={value === c.value}
            disabled={q.isLoading || save.isPending}
            onClick={() => value !== c.value && save.mutate(c.value)}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-60 [@media(pointer:coarse)]:!min-h-11 ${
              value === c.value ? 'bg-brand text-white shadow-brand' : 'text-ink-2 hover:text-ink'
            }`}
          >
            {t(c.label)}
          </button>
        ))}
      </div>
    </section>
  );
}
