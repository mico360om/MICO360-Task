import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { FieldLabel, FieldError, fieldClass } from '../ui/Field';
import { PROVIDER_PRESETS, sendsUnencrypted, type AiConfig, type AiModel, type ProviderPlatform, type ProviderPreset, type RedactedProvider } from '../../api/ai';
import { AI_CONFIG_KEY, PartHeading, ProviderBadge, Switch, TOUCH, errMsg, failed, type SectionProps } from './shared';
import { keyMissing, providerState, type ProviderState } from './overview';
import { msg, plural, t } from '../../lib/i18n';
import { relativeTimeL } from '../../lib/i18n/day-words-l10n';

/** Said under an address that sends the key and prompts across a network in clear text. */
function UnencryptedNote({ url }: { url: string }) {
  if (!sendsUnencrypted(url)) return null;
  return <p className="text-xs text-warning">{t('Plain http: the API key and what is sent to the AI cross the network unencrypted.')}</p>;
}

/** The admin's note for a ready-made service (MICO360 AI: which Connect API it targets, which capabilities). */
function PresetHelp({ preset }: { preset: string | null | undefined }) {
  const help = PROVIDER_PRESETS.find((x) => x.id === preset)?.help;
  return help ? <p className="text-xs leading-snug text-ink-2">{t(help)}</p> : null;
}

/** MICO360 AI by its preset or its address, as the server decides it (review minor 8). */
function isMico360(p: Pick<RedactedProvider, 'preset' | 'apiBaseUrl'>): boolean {
  if (p.preset === 'mico360') return true;
  try {
    return new URL(p.apiBaseUrl).hostname.replace(/\.$/, '').toLowerCase() === 'ai.mico360.com';
  } catch {
    return false;
  }
}

/** What each capability of MICO360 AI's fleet is for in Tasks (b7). */
const FLEET_USES: Array<{ capability: string; use: string }> = [
  { capability: 'Ocr', use: msg('reading whole scanned files (every page)') },
  { capability: 'Vision', use: msg('reading pictures (and scans, when whole files can’t be read)') },
  { capability: 'Embedding', use: msg('search by meaning') },
];

/** b4: why scans were read as pictures, and who can change it. */
function ocrFallbackWords(f: NonNullable<ProviderPlatform['ocrFallback']>): string {
  const why =
    f.status === 403
      ? t('its key may not read whole documents — allow Ocr on the key in MICO360 Connect (Applications & keys)')
      : f.status === 404
        ? t('this MICO360 Connect has no whole-document reading — it needs updating')
        : f.status === 503
          ? t('no AI node could read documents at that moment — it is tried again in a few minutes')
          : t('it would not take the file');
  return t('Scans and pictures were read as pictures (the first pages only): MICO360 AI refused whole-document reading (HTTP {status}) — {why}.', { status: f.status, why });
}

/** Safety net: how long the server asks in JSON mode after this Connect refused strict answer shapes. */
const STRICT_JSON_PAUSE_MS = 24 * 60 * 60 * 1000;

/** Safety net: strict answer shapes were refused within the last 24 hours (the server is using JSON mode). */
function usingJsonMode(f: ProviderPlatform): boolean {
  const at = Date.parse(f.strictJsonRefused?.at ?? '');
  return Number.isFinite(at) && Date.now() - at < STRICT_JSON_PAUSE_MS;
}

/**
 * MICO360 AI's own facts on its card (b4, b5, b7, b11, b12): the Connect version it runs, how many requests
 * its key may run at once, what no AI node offers right now, scans read as pictures, stand-in models, and
 * (the safety net) JSON mode used because strict answer shapes were refused.
 */
function PlatformFacts({ provider: p }: { provider: RedactedProvider }) {
  const f = p.platform;
  if (!isMico360(p) || !f) return null;
  const missing = f.capabilities ? FLEET_USES.filter((x) => !f.capabilities!.includes(x.capability)) : [];
  const subs = f.substitutions ?? [];
  return (
    <div className="flex flex-col gap-2 text-xs">
      {f.version || f.concurrencyLimit ? (
        <p className="text-ink-2">
          {f.version ? <>{t('Runs MICO360 Connect {version}', { version: f.version })}</> : null}
          {f.version && f.concurrencyLimit ? ' · ' : null}
          {f.concurrencyLimit ? <>{t('Its key may run {count} requests at once, shared by every model', { count: f.concurrencyLimit })}</> : null}
          {f.checkedAt ? <span className="text-ink-3"> {t('(checked {when})', { when: relativeTimeL(f.checkedAt) })}</span> : null}
        </p>
      ) : null}
      {missing.length ? (
        <div role="note" aria-label={t('No AI node offers this right now')} className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-ink">
          <p className="font-medium">{t('No AI node offers this right now:')}</p>
          <ul className="mt-0.5 list-disc ps-4">
            {missing.map((x) => (
              <li key={x.capability}>
                <span className="font-semibold">{x.capability}</span> — {t(x.use)}
              </li>
            ))}
          </ul>
          <p className="mt-0.5 text-ink-2">{t('An administrator of MICO360 Connect can install a model that offers it on a node (AI Platform → Ollama engine).')}</p>
        </div>
      ) : null}
      {f.ocrFallback ? (
        <p role="note" aria-label={t('Scans read as pictures')} className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-ink">
          {ocrFallbackWords(f.ocrFallback)}
          {f.ocrFallback.reason ? <span className="text-ink-2"> {t('It said: {reason}', { reason: f.ocrFallback.reason })}</span> : null}
        </p>
      ) : null}
      {usingJsonMode(f) ? (
        <p role="note" aria-label={t('Using JSON mode')} className="text-ink-2">
          {t('Strict answer shapes not accepted by this Connect — using JSON mode')}</p>
      ) : null}
      {subs.length ? (
        <div>
          <p className="font-medium text-ink-2">{t('Stand-in models (another model answered when the one asked for was unavailable):')}</p>
          <ul className="mt-0.5 flex flex-col gap-0.5 text-ink-2">
            {subs.map((s) => (
              <li key={`${s.asked}|${s.answered}`} className="break-words">
                {plural(s.count, { one: '{asked} answered by {answered} · once · last {when}', other: '{asked} answered by {answered} · {count} times · last {when}' }, { asked: s.asked, answered: s.answered, when: relativeTimeL(s.at) })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** Opens the form's first field (it is below the cards on a narrower screen). */
function toConnectForm() {
  const field = document.getElementById('ap-preset');
  field?.scrollIntoView?.({ block: 'center' });
  field?.focus({ preventScroll: true });
}

/** The services that supply models: a card each, with the form that connects another beside them (below, on a narrower screen). */
export function ProvidersSection({ config, apply, api, onSeeModels }: SectionProps & { onSeeModels: (providerId: string) => void }) {
  const any = config.providers.length > 0;
  return (
    <section aria-labelledby="ai-providers-h">
      <PartHeading
        id="ai-providers-h"
        title={t('Providers & API access')}
        action={
          any ? (
            <Button size="sm" variant="secondary" className={`xl:hidden ${TOUCH}`} onClick={toConnectForm}>
              {t('Connect another')}
            </Button>
          ) : null
        }
      >
        {t('The services that supply models. Each one’s models load by themselves and are checked again every day. API keys are stored encrypted and never shown again.')}
      </PartHeading>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        {any ? (
          <ul aria-label={t('Connected providers')} className="grid items-start gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr))]">
            {config.providers.map((p) => (
              <li key={p.id} className="min-w-0">
                <ProviderCard provider={p} models={config.models.filter((m) => m.providerId === p.id)} apply={apply} api={api} onSeeModels={() => onSeeModels(p.id)} />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            titleAs="h3"
            title={t('Connect your first AI provider')}
            description={t('Pick the service and paste its key. Its models load by themselves, and a recommended one is switched on so the AI features work.')}
          />
        )}
        <ConnectProviderForm config={config} apply={apply} api={api} />
      </div>
    </section>
  );
}

const STATE: Record<ProviderState, { label: string; tone: BadgeTone }> = {
  ok: { label: msg('Working'), tone: 'success' },
  new: { label: msg('Not checked yet'), tone: 'neutral' },
  problem: { label: msg('Problem'), tone: 'danger' },
  off: { label: msg('Switched off'), tone: 'neutral' },
};

function ProviderCard({ provider: p, models, apply, api, onSeeModels }: { provider: RedactedProvider; models: AiModel[]; onSeeModels: () => void } & Omit<SectionProps, 'config'>) {
  const qc = useQueryClient();
  const [sync, setSync] = useState<{ msg: string; error?: boolean } | null>(null);
  const [editKey, setEditKey] = useState(false);
  const [key, setKey] = useState('');

  // A change that fails must say so — a switch that silently springs back looks like it worked.
  const [problem, setProblem] = useState<string | null>(null);
  const clear = () => setProblem(null);
  const mToggle = useMutation({
    mutationFn: (enabled: boolean) => api.updateProvider(p.id, { enabled }),
    onMutate: clear,
    onSuccess: apply,
    onError: (e) => setProblem(failed(t('Couldn’t save that change.'), e)),
  });
  const mSaveKey = useMutation({
    mutationFn: (apiKey: string) => api.updateProvider(p.id, { apiKey }),
    onMutate: clear,
    onSuccess: (c) => { apply(c); setEditKey(false); setKey(''); },
    onError: (e) => setProblem(failed(t('Couldn’t save the API key.'), e)),
  });
  const mRemove = useMutation({
    mutationFn: () => api.removeProvider(p.id),
    onMutate: clear,
    onSuccess: apply,
    onError: (e) => setProblem(failed(t('Couldn’t remove “{name}”.', { name: p.name }), e)),
  });
  const mSync = useMutation({
    mutationFn: () => api.syncProvider(p.id),
    onSuccess: (res) => {
      apply(res.config);
      setSync({
        msg: res.added
          ? plural(res.detected, { one: '{count} model offered · {added} new', other: '{count} models offered · {added} new' }, { added: res.added })
          : plural(res.detected, { one: '{count} model offered · nothing new', other: '{count} models offered · nothing new' }),
      });
    },
    onError: (e) => {
      setSync({ msg: errMsg(e), error: true });
      void qc.invalidateQueries({ queryKey: AI_CONFIG_KEY }); // the provider now notes the problem
    },
  });

  const state = STATE[providerState(p)];
  const on = models.filter((m) => m.enabled).length;
  const hasHelp = PROVIDER_PRESETS.some((x) => x.id === p.preset && x.help);

  return (
    <div id={`ai-provider-${p.id}`} data-provider={p.id} tabIndex={-1} className="card flex scroll-mt-24 flex-col gap-3 p-4 outline-none focus-visible:ring-2 focus-visible:ring-brand/40">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 dir="auto" className="min-w-0 break-words font-semibold text-ink">{p.name}</h3>
            <Badge tone={state.tone} dot>{t(state.label)}</Badge>
          </div>
          <p title={p.apiBaseUrl} className="mt-0.5 truncate font-mono text-xs text-ink-2"><span dir="ltr">{p.apiBaseUrl}</span></p>
          <UnencryptedNote url={p.apiBaseUrl} />
        </div>
        <Switch on={p.enabled} label={t('Use {name}', { name: p.name })} disabled={mToggle.isPending} onChange={(v) => mToggle.mutate(v)} />
      </div>

      {p.lastSyncError ? (
        <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs font-medium text-danger">{t('Couldn’t load the models: {reason}', { reason: p.lastSyncError })}</p>
      ) : keyMissing(p) ? (
        <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs font-medium text-danger">{t('This service needs an API key: add one below.')}</p>
      ) : null}

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1.5 text-sm">
        <dt className="text-xs text-ink-2">{t('Service')}</dt>
        <dd><ProviderBadge provider={p} /></dd>
        <dt className="text-xs text-ink-2">{t('Models')}</dt>
        <dd className="flex flex-wrap items-baseline gap-x-2 text-ink">
          {plural(models.length, { one: '{on} on · {count} model', other: '{on} on · {count} models' }, { on })}
          {models.length > 0 ? (
            <button type="button" className="text-xs font-medium text-brand hover:underline" aria-label={t('See the models of {name}', { name: p.name })} onClick={onSeeModels}>
              {t('See models')}
            </button>
          ) : null}
        </dd>
        <dt className="text-xs text-ink-2">{t('Last loaded')}</dt>
        <dd className="text-ink">{p.lastSyncedAt ? relativeTimeL(p.lastSyncedAt) : t('Models not loaded yet')}</dd>
        <dt className="text-xs text-ink-2">{t('API key')}</dt>
        <dd className="flex flex-wrap items-baseline gap-x-2 text-ink">
          {p.hasApiKey ? <span dir="ltr" className="font-mono text-xs">{p.apiKeyHint}</span> : <span>{t('not set')}</span>}
          {!editKey ? (
            <button type="button" className="text-xs font-medium text-brand hover:underline" onClick={() => setEditKey(true)}>
              {p.hasApiKey ? t('Replace') : t('Add key')}
            </button>
          ) : null}
        </dd>
      </dl>

      {editKey ? (
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="password"
            value={key}
            autoComplete="off"
            aria-label={t('API key for {name}', { name: p.name })}
            placeholder={t('Paste new API key')}
            onChange={(e) => setKey(e.target.value)}
            className={fieldClass(false, 'min-w-0 flex-1 basis-40')}
          />
          <Button size="sm" className={TOUCH} loading={mSaveKey.isPending} disabled={!key.trim()} onClick={() => mSaveKey.mutate(key.trim())}>
            {t('Save')}</Button>
          <Button size="sm" variant="ghost" className={TOUCH} onClick={() => { setEditKey(false); setKey(''); }}>
            {t('Cancel')}</Button>
        </div>
      ) : null}

      <PlatformFacts provider={p} />
      {hasHelp ? (
        <details className="text-xs text-ink-2">
          <summary className="cursor-pointer select-none font-medium text-ink-2 hover:text-ink touch-wide:py-3">{t('About this service')}</summary>
          <div className="mt-1"><PresetHelp preset={p.preset} /></div>
        </details>
      ) : null}
      {problem ? <p role="alert" className="text-xs font-medium text-danger">{problem}</p> : null}

      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <div aria-live="polite" className={`min-w-0 text-xs ${sync?.error ? 'text-danger' : 'text-ink-2'}`}>
          {/* A failed refresh shows once: in the status line above, as soon as the card has it. */}
          {mSync.isPending ? t('Loading the models…') : sync?.error && p.lastSyncError ? null : sync?.msg}
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" className={TOUCH} loading={mSync.isPending} onClick={() => { setSync(null); mSync.mutate(); }}>
            {t('Refresh models')}</Button>
          <Button
            size="sm"
            variant="ghost"
            className={`!text-danger ${TOUCH}`}
            aria-label={t('Delete {name}', { name: p.name })}
            loading={mRemove.isPending}
            onClick={() => { if (confirm(t('Remove provider “{name}” and all its models?', { name: p.name }))) mRemove.mutate(); }}
          >
            {t('Delete')}</Button>
        </div>
      </div>
    </div>
  );
}

const presetById = (id: ProviderPreset['id']) => PROVIDER_PRESETS.find((x) => x.id === id)!;

/**
 * Connect a provider: pick the service and paste its key. The name and address of a ready-made
 * service fill themselves in (the address can still be changed), and the models load on connect.
 */
function ConnectProviderForm({ config, apply, api }: SectionProps) {
  const [presetId, setPresetId] = useState<ProviderPreset['id']>('openai');
  const preset = presetById(presetId);
  const [name, setName] = useState(preset.name);
  const [nameEdited, setNameEdited] = useState(false);
  const [url, setUrl] = useState(preset.baseUrl);
  const [changeUrl, setChangeUrl] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [errors, setErrors] = useState<{ name?: string; url?: string; key?: string }>({});
  const [notice, setNotice] = useState<string | null>(null);
  // A local server's address differs per install, and "Other" has none: type it.
  const urlEditable = changeUrl || !preset.baseUrl || preset.id === 'ollama';

  const choose = (id: ProviderPreset['id']) => {
    const next = presetById(id);
    setPresetId(id);
    if (!nameEdited) setName(next.name);
    setUrl(next.baseUrl);
    setChangeUrl(false);
    setErrors({});
    setNotice(null);
  };

  const mAdd = useMutation({
    mutationFn: () =>
      api.addProvider({ name: name.trim(), kind: preset.kind, preset: preset.id, apiBaseUrl: url.trim(), apiKey: apiKey.trim() || undefined }),
    onMutate: () => setNotice(null),
    onSuccess: (c: AiConfig) => {
      const before = new Set(config.providers.map((p) => p.id));
      const added = c.providers.find((p) => !before.has(p.id));
      apply(c);
      setApiKey('');
      setNameEdited(false);
      setName(preset.name);
      setErrors({});
      if (!added) return;
      if (added.lastSyncError) {
        setNotice(t('Connected to {name}, but its models couldn’t be loaded: {reason} You can add models by name under Models.', { name: added.name, reason: added.lastSyncError }));
        return;
      }
      const own = c.models.filter((m) => m.providerId === added.id);
      const on = own.filter((m) => m.enabled).map((m) => m.displayName);
      const found = plural(own.length, { one: 'Connected to {name}: {count} model found.', other: 'Connected to {name}: {count} models found.' }, { name: added.name });
      setNotice(
        on.length
          ? `${found} ${on.length === 1 ? t('{models} is switched on.', { models: on.join(', ') }) : t('{models} are switched on.', { models: on.join(', ') })}`
          : found,
      );
    },
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: typeof errors = {};
    if (!name.trim()) next.name = t('Give the provider a name.');
    if (!/^https?:\/\/\S+/i.test(url.trim())) next.url = t('A valid http(s) address is required.');
    if (preset.needsKey && !apiKey.trim()) next.key = t('Paste the API key from {name}.', { name: preset.name });
    setErrors(next);
    if (next.url && !urlEditable) setChangeUrl(true);
    if (Object.keys(next).length === 0) mAdd.mutate();
  };

  return (
    <form onSubmit={submit} noValidate className="card flex flex-col gap-3 p-4">
      <h3 className="font-display text-base font-semibold text-ink">{t('Connect a provider')}</h3>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor="ap-preset">{t('Service')}</FieldLabel>
          <select id="ap-preset" value={presetId} onChange={(e) => choose(e.target.value as ProviderPreset['id'])} className={fieldClass(false)}>
            {PROVIDER_PRESETS.map((x) => (
              <option key={x.id} value={x.id}>{t(x.label)}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor="ap-name" required>{t('Name')}</FieldLabel>
          <input
            id="ap-name"
            value={name}
            aria-required="true"
            aria-invalid={errors.name ? true : undefined}
            onChange={(e) => { setName(e.target.value); setNameEdited(true); if (errors.name) setErrors((x) => ({ ...x, name: undefined })); }}
            placeholder={t('e.g. Our AI service')}
            className={fieldClass(!!errors.name)}
          />
          <FieldError>{errors.name}</FieldError>
        </div>
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor="ap-key" required={preset.needsKey}>{t('API key')}</FieldLabel>
          <input
            id="ap-key"
            type="password"
            value={apiKey}
            autoComplete="off"
            aria-required={preset.needsKey ? 'true' : undefined}
            aria-invalid={errors.key ? true : undefined}
            onChange={(e) => { setApiKey(e.target.value); if (errors.key) setErrors((x) => ({ ...x, key: undefined })); }}
            placeholder={preset.needsKey ? t('Paste the key — stored encrypted') : t('Optional')}
            className={fieldClass(!!errors.key)}
          />
          <FieldError>{errors.key}</FieldError>
          {preset.keyUrl ? (
            <a href={preset.keyUrl} target="_blank" rel="noopener noreferrer" className="tap self-start text-xs text-brand hover:underline">
              {t('Get a key from {name}', { name: preset.name })}
            </a>
          ) : null}
        </div>
        <div className="flex flex-col gap-1">
          {urlEditable ? (
            <>
              <FieldLabel htmlFor="ap-url" required>{t('Address')}</FieldLabel>
              <input
                id="ap-url"
                value={url}
                aria-required="true"
                aria-invalid={errors.url ? true : undefined}
                onChange={(e) => { setUrl(e.target.value); if (errors.url) setErrors((x) => ({ ...x, url: undefined })); }}
                placeholder="https://api.example.com/v1"
                dir="ltr"
                className={fieldClass(!!errors.url)}
              />
              <FieldError>{errors.url}</FieldError>
            </>
          ) : (
            <>
              <span className="text-sm font-medium text-ink">{t('Address')}</span>
              <p className="flex min-h-[2.375rem] flex-wrap items-center gap-x-2 text-sm text-ink-2 xl:min-h-0">
                <span dir="ltr" className="break-all font-mono text-xs">{url}</span>
                <button type="button" className="text-xs font-medium text-brand hover:underline" onClick={() => setChangeUrl(true)}>
                  {t('Change')}</button>
              </p>
            </>
          )}
          <UnencryptedNote url={url} />
        </div>
      </div>
      <PresetHelp preset={preset.id} />
      {mAdd.isError ? <FieldError>{errMsg(mAdd.error)}</FieldError> : null}
      {notice ? (
        <p role="status" className="text-sm text-ink-2">{notice}</p>
      ) : null}
      <div>
        <Button type="submit" loading={mAdd.isPending}>{t('Connect & load models')}</Button>
      </div>
    </form>
  );
}
