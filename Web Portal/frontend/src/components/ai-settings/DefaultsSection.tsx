import { useMutation } from '@tanstack/react-query';
import { FieldError, fieldClass } from '../ui/Field';
import { CAPABILITY_LABELS, type AiCapability } from '../../api/ai';
import { PartHeading, errMsg, inUseFor, isUsable, type SectionProps } from './shared';
import { msg, t } from '../../lib/i18n';

/** What each capability is used for today. */
const USED_FOR: Record<AiCapability, string> = {
  chat: msg('Used by the AI features: task steps, describe a task, project summaries and priority suggestions.'),
  ocr: msg('Reads the words in photos and scanned files.'),
  embedding: msg('Search by meaning, not only by exact words.'),
  vision: msg('Not used by a feature yet.'),
  document: msg('Not used by a feature yet.'),
};
/** The ones a feature uses come first. */
const ORDER: AiCapability[] = ['chat', 'ocr', 'embedding', 'vision', 'document'];

/**
 * The model each capability uses. "Automatic" (the default) picks the recommended switched-on
 * model and moves on by itself when that one goes away; choosing a model pins it.
 */
export function DefaultsSection({ config, apply, api }: SectionProps) {
  const mSetDefault = useMutation({
    mutationFn: ({ cap, modelId }: { cap: AiCapability; modelId: string | null }) => api.setDefault(cap, modelId),
    onSuccess: apply,
  });

  return (
    <section aria-labelledby="ai-defaults-h">
      <PartHeading id="ai-defaults-h" title={t('Default models')}>
        {t('Which model each kind of work uses. Automatic picks the recommended switched-on model, and moves to the next one by itself if that model goes away. Pick a model to use that one instead.')}
      </PartHeading>

      <ul className="card divide-y divide-line">
        {ORDER.map((cap) => {
          const options = config.models.filter((m) => m.enabled && m.capabilities.includes(cap));
          const named = (id: string | null | undefined) => (id ? config.models.find((m) => m.id === id) : undefined);
          const auto = named(config.automatic?.[cap]);
          const chosen = named(config.defaults[cap]);
          const used = named(inUseFor(config, cap));
          // A chosen model the provider no longer offers (or that is off) isn't used: say what is.
          const stale = chosen && !isUsable(config, chosen.id)
            ? auto
              ? t('{model} isn’t available now, so Automatic’s choice ({auto}) is used until it’s back.', { model: chosen.displayName, auto: auto.displayName })
              : t('{model} isn’t available now, so no model is used until it’s back.', { model: chosen.displayName })
            : null;
          const inputId = `ai-default-${cap}`;
          return (
            <li key={cap} data-ai-default={cap} className="grid gap-x-8 gap-y-2 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:items-center">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <label htmlFor={inputId} className="text-sm font-semibold text-ink">{t(CAPABILITY_LABELS[cap])}</label>
                  <span className={`inline-flex min-w-0 items-center gap-1.5 text-xs font-medium ${used ? 'text-success' : 'text-ink-2'}`}>
                    <span aria-hidden="true" className={`h-1.5 w-1.5 flex-none rounded-full ${used ? 'bg-success' : 'bg-ink-3'}`} />
                    <span className="min-w-0 break-words">{used ? t('Uses {model} now', { model: used.displayName }) : t('No model now')}</span>
                  </span>
                </div>
                <p id={`${inputId}-use`} className="mt-0.5 text-sm text-ink-2">{t(USED_FOR[cap])}</p>
              </div>
              <div className="min-w-0">
                <select
                  id={inputId}
                  aria-label={t('Default {capability} model', { capability: t(CAPABILITY_LABELS[cap]) })}
                  aria-describedby={`${inputId}-use`}
                  value={config.defaults[cap] ?? ''}
                  disabled={mSetDefault.isPending}
                  onChange={(e) => mSetDefault.mutate({ cap, modelId: e.target.value || null })}
                  className={fieldClass(false, 'w-full')}
                >
                  <option value="">{auto ? t('Automatic — {model}', { model: auto.displayName }) : t('Automatic — no model switched on')}</option>
                  {/* A chosen model that is switched off is still the choice: shown, not read as Automatic. */}
                  {chosen && !options.includes(chosen) ? <option value={chosen.id}>{t('{model} (unavailable)', { model: chosen.displayName })}</option> : null}
                  {config.providers.map((p) => {
                    const own = options.filter((m) => m.providerId === p.id);
                    return own.length > 0 ? (
                      <optgroup key={p.id} label={p.name}>
                        {own.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.available ? m.displayName : t('{model} (unavailable)', { model: m.displayName })}
                          </option>
                        ))}
                      </optgroup>
                    ) : null;
                  })}
                </select>
                {stale ? <p className="mt-1 text-xs font-medium text-warning">{stale}</p> : null}
              </div>
            </li>
          );
        })}
      </ul>
      {mSetDefault.isError ? <FieldError>{errMsg(mSetDefault.error)}</FieldError> : null}
    </section>
  );
}
