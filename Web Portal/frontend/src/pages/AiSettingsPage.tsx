import { lazy, Suspense, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { PageHeader } from '../components/ui/PageHeader';
import { apiClient } from '../api/client';
import { aiApi, type AiConfig } from '../api/ai';
import { systemSettingsApi } from '../api/system-settings';
import { LoadError } from '../components/ui/LoadError';
import { AI_CONFIG_KEY, TOUCH } from '../components/ai-settings/shared';
import { AiNotices, AiSkeleton, AiSummary } from '../components/ai-settings/AiOverview';
import { AI_TABS, featureCounts, tabHash, tabOfHash, type AiTab } from '../components/ai-settings/overview';
import { ProvidersSection } from '../components/ai-settings/ProvidersSection';
import { ModelsSection } from '../components/ai-settings/ModelsSection';
import { DefaultsSection } from '../components/ai-settings/DefaultsSection';
import { AiFeaturesArea, SETTINGS_KEY } from '../components/ai-settings/AiFeaturesArea';
import { loadWithRecovery } from '../lib/update-recovery';
import { t } from '../lib/i18n';

const UsageSection = lazy(loadWithRecovery(() => import('../components/ai-settings/UsageSection')));
const FeedbackSection = lazy(loadWithRecovery(() => import('../components/ai-settings/FeedbackSection')));
const QualitySection = lazy(loadWithRecovery(() => import('../components/ai-settings/QualitySection')));

const tabLabel = (tab: AiTab) => ({ providers: t('Providers'), models: t('Models'), defaults: t('Defaults'), features: t('Features'), usage: t('Usage'), feedback: t('Feedback'), quality: t('Quality check') })[tab];

/** Brings an element into view when it starts in the lower part of the window or above it; no jump when it is in view. */
function bringIntoView(el: HTMLElement | null, block: ScrollLogicalPosition = 'start'): void {
  if (!el) return;
  const { top } = el.getBoundingClientRect();
  if (top < 64 || top > window.innerHeight * 0.55) el.scrollIntoView?.({ block });
}

/**
 * AI Management (admin): what works and what needs doing at a glance, then its parts — connect providers (their models
 * load by themselves), choose which models people can use, the default model for each kind of work ("Automatic" unless
 * one is picked, and one for each job), the AI features, their usage, what people thought of the answers, and the quality check. The part is in the address (#ai-models), so it can be linked and Back works.
 */
export function AiSettingsPage() {
  const api = aiApi(apiClient);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { hash, search } = useLocation();
  const q = useQuery({ queryKey: AI_CONFIG_KEY, queryFn: () => api.getConfig() });
  const settingsQ = useQuery({ queryKey: SETTINGS_KEY, queryFn: () => systemSettingsApi(apiClient).list() });
  const apply = (data: AiConfig) => qc.setQueryData(AI_CONFIG_KEY, data);
  const config = q.data;
  const ready = Boolean(config);
  const features = Array.isArray(settingsQ.data) ? featureCounts(settingsQ.data) : null;

  const tab = tabOfHash(hash);
  const tabsRef = useRef<HTMLDivElement>(null);
  // Usage, Feedback and Quality check are read from the server only once opened, then stay in place like the others.
  const [seen, setSeen] = useState<ReadonlySet<AiTab>>(new Set([tab]));
  if (!seen.has(tab)) setSeen(new Set([...seen, tab]));
  /** The provider the Models part shows alone ('' = all). */
  const [modelsOf, setModelsOf] = useState('');

  const open = (next: AiTab) => {
    if (tabHash(next) !== hash) navigate({ search, hash: tabHash(next) });
  };

  /** A summary card, a notice or "See its models": opens the part, and takes the reader (and the keyboard) there. */
  const landing = useRef<{ anchor?: string } | null>(null);
  const land = (anchor?: string) => {
    const target = anchor ? document.getElementById(anchor) : null;
    bringIntoView(target ?? tabsRef.current, target ? 'center' : 'start');
    (target ?? document.getElementById(`ai-tab-${tab}`))?.focus({ preventScroll: true });
  };
  const goTo = (next: AiTab, anchor?: string) => {
    if (next === tab) return land(anchor);
    landing.current = { anchor };
    open(next);
  };
  useEffect(() => {
    if (!landing.current) return;
    const { anchor } = landing.current;
    landing.current = null;
    land(anchor);
  }, [tab]);

  // Opened by a link to a part (#ai-features), or to something in one (#ai-features-projects-h): in view once it is there.
  const linked = useRef(hash.slice(1));
  useEffect(() => {
    const id = linked.current;
    if (!ready || !id.startsWith('ai-')) return;
    linked.current = '';
    const isPart = tabHash(tabOfHash(id)) === `#${id}`;
    bringIntoView((isPart ? null : document.getElementById(id)) ?? tabsRef.current);
  }, [ready]);

  /** Left/Right (as the page reads), Home and End move between the parts. */
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = AI_TABS.indexOf(tab);
    const rtl = document.documentElement.dir === 'rtl';
    const step = e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
    const next = step ? AI_TABS[(at + step + AI_TABS.length) % AI_TABS.length]! : e.key === 'Home' ? AI_TABS[0] : e.key === 'End' ? AI_TABS[AI_TABS.length - 1]! : null;
    if (!next) return;
    e.preventDefault();
    open(next);
    document.getElementById(`ai-tab-${next}`)?.focus();
  };

  const parts: Record<AiTab, ReactNode> | null = config
    ? {
        providers: (
          <ProvidersSection
            config={config}
            apply={apply}
            api={api}
            onSeeModels={(id) => {
              setModelsOf(id);
              goTo('models');
            }}
          />
        ),
        models: <ModelsSection config={config} apply={apply} api={api} providerId={modelsOf} onProvider={setModelsOf} onConnect={() => goTo('providers', 'ap-preset')} />,
        defaults: <DefaultsSection config={config} apply={apply} api={api} />,
        features: <AiFeaturesArea />,
        usage: <UsageSection config={config} />,
        feedback: <FeedbackSection config={config} />,
        quality: <QualitySection config={config} />,
      }
    : null;

  return (
    <div className="w-full" data-ai-management>
      <PageHeader
        eyebrow={t('Admin')}
        title={t('AI Management')}
        learn="admin"
        subtitle={t('Connect AI providers, choose the models people can use, and the defaults. Changes apply immediately — no restart. Every change is recorded in the audit log.')}
      />

      {q.isLoading ? (
        <AiSkeleton />
      ) : config && parts ? (
        <>
          <AiSummary config={config} features={features} featuresFailed={settingsQ.isError} tab={tab} onOpen={goTo} />
          <AiNotices config={config} tab={tab} onOpen={goTo} />
          <div ref={tabsRef} role="tablist" aria-label={t('AI Management')} onKeyDown={onKey} className="mb-4 flex scroll-mt-20 flex-wrap gap-1.5">
            {AI_TABS.map((x) => (
              <button
                key={x}
                id={`ai-tab-${x}`}
                role="tab"
                type="button"
                aria-selected={tab === x}
                aria-controls={`ai-panel-${x}`}
                tabIndex={tab === x ? 0 : -1}
                onClick={() => open(x)}
                className={`min-h-10 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${TOUCH} ${tab === x ? 'border-brand bg-brand text-white' : 'border-line bg-surface text-ink hover:border-brand/40'}`}
              >
                {tabLabel(x)}
              </button>
            ))}
          </div>
          {/* All stay in place, one shown: a half-typed key or a search is still there on coming back. */}
          {AI_TABS.map((x) => (
            <div key={x} id={`ai-panel-${x}`} role="tabpanel" aria-labelledby={`ai-tab-${x}`} hidden={tab !== x}>
              {x === 'usage' || x === 'feedback' || x === 'quality' ? seen.has(x) ? <Suspense fallback={<div className="skeleton h-56 rounded-xl" />}>{parts[x]}</Suspense> : null : parts[x]}
            </div>
          ))}
        </>
      ) : (
        <LoadError what={t('the AI settings')} onRetry={() => void q.refetch()} className="card card-pad" />
      )}
    </div>
  );
}
