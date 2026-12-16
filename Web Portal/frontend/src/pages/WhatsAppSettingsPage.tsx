import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiClient } from '../api/client';
import { whatsappApi, type WhatsAppView } from '../api/whatsapp';
import { WHATSAPP_CONFIG_KEY } from '../lib/whatsapp-status';
import { setupSteps, type LastSends, type WaStepKey } from '../lib/whatsapp-setup';
import { PageHeader } from '../components/ui/PageHeader';
import { LoadError } from '../components/ui/LoadError';
import { usePageName } from '../lib/page-meta';
import { WaSetupGuide } from '../components/whatsapp/WaSetupGuide';
import { WA_LOG_LINK, WaKindsCard, WaRecentCard, WaStatusHeader, WaUsageCard, WHATSAPP_RECENT_KEY, WHATSAPP_USAGE_KEY } from '../components/whatsapp/WaCards';
import { t } from '../lib/i18n';

export { WA_TEMPLATE_ROWS, WA_KIND_ROWS } from '../components/whatsapp/wa-rows';
export { whyNotOn } from '../components/whatsapp/WaSetupGuide';
export { WHATSAPP_USAGE_KEY };

/**
 * System Settings → WhatsApp (administrators; built 15 Dec 2026, made easy to set up 16 Dec 2026 — the owner isn't
 * technical). Top to bottom: the status in words with the one next thing to do and the on switch; the setup guide
 * (seven steps that tick themselves); then, once set up, message kinds, usage and recent messages. The access token and
 * app secret are never shown back: only "Saved".
 */
export function WhatsAppSettingsPage() {
  usePageName(t('WhatsApp'));
  const api = whatsappApi(apiClient);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: WHATSAPP_CONFIG_KEY, queryFn: () => api.config() });
  const view = q.data;
  const recent = useQuery({ queryKey: WHATSAPP_RECENT_KEY, queryFn: () => api.recent(), enabled: Boolean(view?.configured) });
  const put = (v: WhatsAppView) => {
    qc.setQueryData(WHATSAPP_CONFIG_KEY, v);
    // A test or a change may add a message: the recent list and usage follow.
    void qc.invalidateQueries({ queryKey: WHATSAPP_RECENT_KEY });
    void qc.invalidateQueries({ queryKey: WHATSAPP_USAGE_KEY });
  };
  const check = useMutation({ mutationFn: () => api.check(), onSuccess: (r) => put(r.view) });
  const last: LastSends = recent.data?.templates ?? {};
  const steps = view ? setupSteps(view, last) : [];
  const goTo = (key: WaStepKey) => {
    const el = document.getElementById(`wa-step-${key}`);
    const button = el?.querySelector<HTMLButtonElement>('button[aria-expanded]');
    if (button?.getAttribute('aria-expanded') === 'false') button.click();
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    button?.focus({ preventScroll: true });
  };

  return (
    <div>
      <PageHeader
        eyebrow={<Link to="/admin/settings" className="tap hover:text-ink hover:underline">{t('System Settings')}</Link>}
        title={t('WhatsApp')}
        subtitle={t('Urgent alerts by WhatsApp as well as SMS, through Meta’s official WhatsApp Business Cloud API.')}
        actions={
          <Link to={WA_LOG_LINK} className="inline-flex items-center rounded-lg border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-ground touch-wide:!min-h-11">
            {t('Messages log')}</Link>
        }
      />
      {q.isError ? (
        <LoadError what={t('the WhatsApp settings')} onRetry={() => void q.refetch()} />
      ) : !view ? (
        <p className="text-sm text-ink-2">{t('Loading…')}</p>
      ) : (
        <div className="grid gap-4">
          <WaStatusHeader view={view} steps={steps} onView={put} onGoTo={goTo} />
          <WaSetupGuide view={view} steps={steps} last={last} onView={put} check={check} />
          <WaKindsCard view={view} onView={put} last={last} />
          {view.configured ? (
            <div className="grid gap-4">
              <WaUsageCard />
              <WaRecentCard recent={recent.data} isError={recent.isError} onRetry={() => void recent.refetch()} />
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
