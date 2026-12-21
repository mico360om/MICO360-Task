import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { FieldLabel, FieldError, fieldClass } from '../ui/Field';
import { AI_CAPABILITIES, CAPABILITY_LABELS, type AiCapability, type AiModel, type ModelTestResult, type RedactedProvider } from '../../api/ai';
import { PartHeading, ProviderBadge, SearchBox, Switch, TOUCH, errMsg, failed, inUseFor, type SectionProps } from './shared';
import { msg, plural, t } from '../../lib/i18n';

type Filter = 'all' | 'on' | AiCapability;
const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'all', label: msg('All') },
  { id: 'on', label: msg('On') },
  { id: 'chat', label: msg('Chat') },
  { id: 'vision', label: msg('Vision') },
  { id: 'embedding', label: msg('Embeddings') },
];
const passes = (m: AiModel, f: Filter) => f === 'all' || (f === 'on' ? m.enabled : m.capabilities.includes(f));

/**
 * The models each provider offers: switch on the ones people can use, test them, add one by name. One search and one
 * set of filters for every provider (`providerId`: only that one's, '' = all).
 */
export function ModelsSection({
  config,
  apply,
  api,
  providerId,
  onProvider,
  onConnect,
}: SectionProps & { providerId: string; onProvider: (id: string) => void; onConnect: () => void }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  // The provider picked may have been removed since.
  const only = config.providers.find((p) => p.id === providerId);
  const providers = only ? [only] : config.providers;
  const one = providers.length === 1 ? providers[0]! : null;
  const term = query.trim().toLowerCase();
  const found = config.models.filter((m) => providers.some((p) => p.id === m.providerId) && (!term || m.displayName.toLowerCase().includes(term) || m.modelKey.toLowerCase().includes(term)));
  const matching = found.filter((m) => passes(m, filter));
  const browsing = !term && filter === 'all';

  return (
    <section aria-labelledby="ai-models-h">
      <PartHeading id="ai-models-h" title={t('Models')}>
        {t('Switch on the models people can use. Switched-off and unavailable models are hidden from users and the API.')}
      </PartHeading>

      {config.providers.length === 0 ? (
        <EmptyState
          compact
          titleAs="h3"
          title={t('No models yet')}
          description={t('Connect a provider first: its models appear here.')}
          action={<Button className={TOUCH} onClick={onConnect}>{t('Connect a provider')}</Button>}
        />
      ) : (
        <>
          {config.models.length > 0 ? (
            <div className="mb-3 flex flex-wrap items-center gap-2" data-ai-model-tools>
              <SearchBox
                value={query}
                onChange={setQuery}
                label={one ? t('Search {name} models', { name: one.name }) : t('Search models')}
                placeholder={t('Search models')}
                className="min-w-0 flex-1 basis-56 lg:max-w-md"
              />
              {config.providers.length > 1 ? (
                <select aria-label={t('Show models from')} value={only?.id ?? ''} onChange={(e) => onProvider(e.target.value)} className={fieldClass(false, 'min-w-0 flex-1 basis-40 sm:max-w-56')}>
                  <option value="">{t('All providers')}</option>
                  {config.providers.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              ) : null}
              <div role="group" aria-label={one ? t('Show {name} models', { name: one.name }) : t('Show models')} className="flex flex-wrap gap-0.5 rounded-lg border border-line bg-surface p-0.5">
                {FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={filter === f.id}
                    onClick={() => setFilter(f.id)}
                    className={`inline-flex min-h-8 items-center rounded-md px-2.5 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[rgb(var(--c-brand-text))] ${TOUCH} ${filter === f.id ? 'bg-brand text-white' : 'text-ink-2 hover:bg-ground hover:text-ink'}`}
                  >
                    {t(f.label)}
                    <span aria-hidden="true" className="ms-1.5 font-medium tabular-nums">{found.filter((m) => passes(m, f.id)).length}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {!browsing && matching.length === 0 ? (
            <EmptyState
              compact
              title={t('No models match.')}
              action={
                <Button variant="secondary" size="sm" className={TOUCH} onClick={() => { setQuery(''); setFilter('all'); }}>
                  {t('Show all models')}
                </Button>
              }
            />
          ) : (
            <div className="flex flex-col gap-4">
              {providers.map((p) => {
                const own = matching.filter((m) => m.providerId === p.id);
                // While searching, a provider with nothing to show steps aside.
                return browsing || own.length > 0 ? <ProviderModels key={p.id} provider={p} matching={own} browsing={browsing} config={config} apply={apply} api={api} /> : null;
              })}
            </div>
          )}
          <AddModelByName config={config} apply={apply} api={api} />
        </>
      )}
    </section>
  );
}

/**
 * One provider's models. Switched-on and recommended models come first; the rest fold away until
 * asked for, or until a search or filter looks for them.
 */
function ProviderModels({ provider: p, matching, browsing, config, apply, api }: { provider: RedactedProvider; matching: AiModel[]; browsing: boolean } & SectionProps) {
  const [expanded, setExpanded] = useState(false);

  const rec = p.recommendedModelId ?? null;
  const inUse = inUseFor(config, 'chat');
  const models = config.models.filter((m) => m.providerId === p.id);
  const sorted = [...matching].sort(
    (a, b) =>
      Number(b.enabled) - Number(a.enabled) ||
      Number(b.id === rec) - Number(a.id === rec) ||
      Number(b.available) - Number(a.available) ||
      a.displayName.localeCompare(b.displayName, 'en'),
  );
  const featured = sorted.filter((m) => m.enabled || m.id === rec);
  const shown = browsing && !expanded ? (featured.length > 0 ? featured : sorted.slice(0, 5)) : sorted;
  const folded = sorted.length - shown.length;
  const on = models.filter((m) => m.enabled).length;

  return (
    <div className="card overflow-hidden" data-ai-provider-models={p.id}>
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-ground/50 px-4 py-2.5">
        <h3 dir="auto" className="min-w-0 break-words text-sm font-semibold text-ink">{p.name}</h3>
        <ProviderBadge provider={p} />
        <span className="text-xs text-ink-2">
          {plural(models.length, { one: '{on} on · {count} model', other: '{on} on · {count} models' }, { on })}
        </span>
        {!p.enabled ? <span className="basis-full text-xs font-medium text-warning">{t('This provider is switched off, so its models can’t be used.')}</span> : null}
      </div>

      {models.length === 0 ? (
        <p className="px-4 py-3 text-sm text-ink-2">
          {p.lastSyncError ? t('No models could be loaded.') : t('No models yet.')} {' '}{t('Refresh the provider, or add one by name below.')}</p>
      ) : (
        <ul aria-label={t('{name} models', { name: p.name })} className="divide-y divide-line">
          {shown.map((m) => (
            <ModelRow key={m.id} model={m} recommended={m.id === rec} inUse={m.id === inUse} apply={apply} api={api} />
          ))}
        </ul>
      )}

      {browsing && (folded > 0 || expanded) ? (
        <div className="border-t border-line px-4 py-2">
          <button type="button" className="text-sm font-medium text-brand hover:underline" onClick={() => setExpanded((x) => !x)}>
            {expanded ? t('Show fewer') : plural(folded, { one: 'Show {count} more model', other: 'Show {count} more models' })}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** The most requests a model may run at once (the server's limit). */
const CONCURRENCY_MAX = 64;

function ModelRow({
  model: m,
  recommended,
  inUse,
  apply,
  api,
}: { model: AiModel; recommended: boolean; inUse: boolean } & Omit<SectionProps, 'config'>) {
  const [problem, setProblem] = useState<string | null>(null);
  const [test, setTest] = useState<ModelTestResult | null>(null);
  const clear = () => setProblem(null);
  const mEnabled = useMutation({
    mutationFn: (enabled: boolean) => api.setModelEnabled(m.id, enabled),
    onMutate: clear,
    onSuccess: apply,
    onError: (e) => setProblem(failed(t('Couldn’t save that change.'), e)),
  });
  const mConcurrency = useMutation({
    mutationFn: (n: number) => api.updateModel(m.id, { concurrencyLimit: n }),
    onMutate: clear,
    onSuccess: apply,
    onError: (e) => setProblem(failed(t('Couldn’t save the concurrency limit.'), e)),
  });
  const mRemove = useMutation({
    mutationFn: () => api.removeModel(m.id),
    onMutate: clear,
    onSuccess: apply,
    onError: (e) => setProblem(failed(t('Couldn’t remove “{name}”.', { name: m.displayName }), e)),
  });
  const mTest = useMutation({
    mutationFn: () => api.testModel(m.id),
    onMutate: () => setTest(null),
    onSuccess: setTest,
    onError: (e) => setTest({ ok: false, message: errMsg(e) }),
  });

  return (
    <li data-ai-model={m.modelKey} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1 basis-64">
        <div className="flex flex-wrap items-center gap-1.5">
          <span data-model-name className="min-w-0 break-words font-medium text-ink">{m.displayName}</span>
          {recommended ? <span className="rounded bg-success-soft px-1.5 py-0.5 text-[11px] font-semibold text-success">{t('Recommended')}</span> : null}
          {inUse ? <span className="rounded bg-brand px-1.5 py-0.5 text-[11px] font-semibold text-white">{t('In use for chat')}</span> : null}
          {!m.available ? (
            <span className="rounded bg-warning-soft px-1.5 py-0.5 text-[11px] font-semibold uppercase text-warning" title={t('The provider no longer offers it')}>
              {t('Unavailable')}</span>
          ) : null}
        </div>
        {m.displayName !== m.modelKey ? <p className="truncate font-mono text-xs text-ink-2"><span dir="ltr">{m.modelKey}</span></p> : null}
      </div>

      <div className="flex basis-full flex-wrap gap-1 max-lg:order-last lg:flex-none lg:basis-64 xl:basis-80 phone:!order-none">
        {m.capabilities.map((c) => (
          <span key={c} className="rounded bg-brand/10 px-1.5 py-0.5 text-[11px] font-medium text-brand">{t(CAPABILITY_LABELS[c])}</span>
        ))}
      </div>

      <div className="flex flex-none items-center gap-3 lg:w-72 lg:justify-end phone:basis-full">
        {m.capabilities.includes('chat') ? (
          <Button size="sm" variant="secondary" className={TOUCH} aria-label={t('Test {name}', { name: m.displayName })} loading={mTest.isPending} onClick={() => mTest.mutate()}>
            {t('Test')}</Button>
        ) : null}

        <label className="flex items-center gap-1 text-xs text-ink-2" title={t('The most requests this model runs at once')}>
          <span>{t('At once')}</span>
          <input
            type="number"
            min={1}
            max={CONCURRENCY_MAX}
            defaultValue={m.concurrencyLimit}
            aria-label={t('Concurrency limit for {name}', { name: m.displayName })}
            onBlur={(e) => {
              // The box shows what will really be stored: a whole number from 1 to 64.
              const typed = Number(e.target.value);
              const n = Number.isFinite(typed) && e.target.value !== '' ? Math.min(CONCURRENCY_MAX, Math.max(1, Math.round(typed))) : m.concurrencyLimit;
              e.target.value = String(n);
              if (n !== m.concurrencyLimit) mConcurrency.mutate(n);
            }}
            className={`w-14 rounded-md border border-line bg-surface px-2 py-1 text-sm tabular-nums text-ink ${TOUCH}`}
          />
        </label>

        <span className="inline-flex phone:ms-auto">
          <Switch on={m.enabled} label={t('Use {name}', { name: m.displayName })} disabled={mEnabled.isPending} onChange={(v) => mEnabled.mutate(v)} />
        </span>

        <button
          type="button"
          aria-label={t('Remove {name}', { name: m.displayName })}
          onClick={() => { if (confirm(t('Remove model “{name}”?', { name: m.displayName }))) mRemove.mutate(); }}
          className={`grid h-8 w-8 place-items-center rounded-lg text-ink-2 transition-colors hover:bg-danger-soft hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 touch-wide:!min-w-11 ${TOUCH}`}
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>

      <div aria-live="polite" className="order-last basis-full empty:hidden">
        {mTest.isPending ? <p className="text-xs text-ink-2">{t('Asking the model…')}</p> : null}
        {test?.ok ? (
          <p className="text-xs font-medium text-success">
            {test.model
              ? t('Works · answered in {seconds} s by {model}', { seconds: (test.ms / 1000).toFixed(1), model: test.model })
              : t('Works · answered in {seconds} s', { seconds: (test.ms / 1000).toFixed(1) })}
          </p>
        ) : null}
        {/* MICO360 AI (b5): another model stood in for this one — the platform's own words. */}
        {test?.ok && test.substituted ? <p className="text-xs text-warning">{test.substituted}</p> : null}
        {test && !test.ok ? (
          <p className="text-xs text-danger">
            <span className="font-semibold">{t('Didn’t work:')}{' '}</span>
            <span>{test.message}</span>
          </p>
        ) : null}
      </div>
      {problem ? <p role="alert" className="order-last basis-full text-xs font-medium text-danger">{problem}</p> : null}
    </li>
  );
}

/** For a model the provider doesn't list (rare): type its name. */
function AddModelByName({ config, apply, api }: SectionProps) {
  const [pickedProvider, setProviderId] = useState('');
  // The first provider until one is picked, and again if the one picked is removed.
  const providerId = config.providers.some((p) => p.id === pickedProvider) ? pickedProvider : (config.providers[0]?.id ?? '');
  const [modelKey, setModelKey] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [caps, setCaps] = useState<AiCapability[]>(['chat']);
  const [errors, setErrors] = useState<{ modelKey?: string; caps?: string }>({});

  const mAdd = useMutation({
    mutationFn: () =>
      api.addModel({ providerId, modelKey: modelKey.trim(), displayName: displayName.trim() || undefined, capabilities: caps }),
    onSuccess: (c) => { apply(c); setModelKey(''); setDisplayName(''); setCaps(['chat']); setErrors({}); },
  });

  const toggleCap = (c: AiCapability) => setCaps((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: { modelKey?: string; caps?: string } = {};
    if (!modelKey.trim()) next.modelKey = t('Model name is required.');
    if (caps.length === 0) next.caps = t('Select at least one capability.');
    setErrors(next);
    if (Object.keys(next).length === 0) mAdd.mutate();
  };

  return (
    <details className="card group mt-3">
      <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-ink touch-wide:py-3.5">{t('Add a model by name')}</summary>
      <form onSubmit={submit} noValidate className="flex flex-col gap-3 border-t border-line p-4">
        <p className="text-sm text-ink-2">{t('Only needed for a model the provider doesn’t list. Use the exact name the provider gives it.')}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor="am-provider" required>{t('Provider')}</FieldLabel>
            <select id="am-provider" value={providerId} onChange={(e) => setProviderId(e.target.value)} className={fieldClass(false)}>
              {config.providers.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor="am-key" required>{t('Model name')}</FieldLabel>
            <input
              id="am-key"
              value={modelKey}
              aria-required="true"
              aria-invalid={errors.modelKey ? true : undefined}
              onChange={(e) => { setModelKey(e.target.value); if (errors.modelKey) setErrors((x) => ({ ...x, modelKey: undefined })); }}
              placeholder={t('e.g. gpt-4o-mini')}
              className={fieldClass(!!errors.modelKey)}
            />
            <FieldError>{errors.modelKey}</FieldError>
          </div>
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor="am-display">{t('Display name')}</FieldLabel>
            <input id="am-display" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder={t('Optional')} className={fieldClass(false)} />
          </div>
        </div>
        <fieldset>
          <legend className="text-sm font-medium text-ink">
            {t('Capabilities')}<span aria-hidden="true" className="ms-0.5 font-semibold text-danger">*</span>
          </legend>
          <div className="mt-1 flex flex-wrap gap-3">
            {AI_CAPABILITIES.map((c) => (
              <label key={c} className="flex items-center gap-1.5 text-sm text-ink-2">
                <input type="checkbox" className="accent-brand" checked={caps.includes(c)} onChange={() => toggleCap(c)} aria-label={t(CAPABILITY_LABELS[c])} />
                {t(CAPABILITY_LABELS[c])}
              </label>
            ))}
          </div>
          <FieldError>{errors.caps}</FieldError>
        </fieldset>
        {mAdd.isError ? <FieldError>{errMsg(mAdd.error)}</FieldError> : null}
        <div>
          <Button type="submit" loading={mAdd.isPending}>{t('Add model')}</Button>
        </div>
      </form>
    </details>
  );
}
