import type { ReactNode } from 'react';
import type { AiConfig } from '../../api/ai';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { SettingIcon, type SettingIconName } from '../settings-hub/SettingIcon';
import { plural, t } from '../../lib/i18n';
import { aiProblems, providerState, type AiTab, type OnCount } from './overview';
import { TOUCH, inUseFor, isUsable } from './shared';

type Go = (tab: AiTab, anchor?: string) => void;

interface Fact {
  tab: AiTab;
  icon: SettingIconName;
  label: string;
  /** The card's figure, or the model's name. */
  value: ReactNode;
  /** The value is a name (it may be long), not a number. */
  name?: boolean;
  note: string;
  chip?: { text: string; tone: BadgeTone } | null;
}

/** The page at a glance — what is connected, the models on, the chat model in use, the features on — each opening its part. */
export function AiSummary({ config, features, featuresFailed, tab, onOpen }: { config: AiConfig; features: OnCount | null; featuresFailed: boolean; tab: AiTab; onOpen: Go }) {
  const states = config.providers.map(providerState);
  const off = states.filter((s) => s === 'off').length;
  const connected = states.length - off;
  const problems = states.filter((s) => s === 'problem').length;
  const chatId = inUseFor(config, 'chat');
  const chat = chatId ? config.models.find((m) => m.id === chatId) : undefined;
  const chatProvider = chat ? config.providers.find((p) => p.id === chat.providerId) : undefined;
  const facts: Fact[] = [
    {
      tab: 'providers',
      icon: 'link',
      label: t('Providers connected'),
      value: connected,
      note: states.length === 0 ? t('Connect one to start') : off > 0 ? t('{count} switched off', { count: off }) : t('Checked again every day'),
      chip:
        problems > 0
          ? { text: plural(problems, { one: '{count} problem', other: '{count} problems' }), tone: 'danger' }
          : connected > 0 && !states.includes('new')
            ? { text: t('Working'), tone: 'success' }
            : null,
    },
    {
      tab: 'models',
      icon: 'list',
      label: t('Models people can use'),
      value: config.models.filter((m) => isUsable(config, m.id)).length,
      note: plural(config.models.length, { one: 'of {count} model offered', other: 'of {count} models offered' }),
    },
    {
      tab: 'defaults',
      icon: 'sms',
      label: t('Chat model now'),
      value: chat ? <bdi>{chat.displayName}</bdi> : t('None'),
      name: true,
      note: chat
        ? config.defaults.chat === chat.id
          ? t('{provider} · chosen by an administrator', { provider: chatProvider?.name ?? '' })
          : t('{provider} · chosen automatically', { provider: chatProvider?.name ?? '' })
        : t('AI can’t answer without one'),
    },
    {
      tab: 'features',
      icon: 'ai',
      label: t('AI features on'),
      value: features ? features.on : featuresFailed ? '–' : <span className="skeleton inline-block h-6 w-10 align-middle" aria-hidden="true" />,
      note: features ? t('of {total} features', { total: features.total }) : featuresFailed ? t('Couldn’t be loaded') : t('Loading…'),
    },
  ];
  return (
    <ul aria-label={t('AI at a glance')} data-ai-summary className="mb-4 grid grid-cols-2 gap-3 xl:grid-cols-4 phone:gap-2">
      {facts.map((f) => (
        <li key={f.tab} className="min-w-0">
          <button
            type="button"
            data-ai-fact={f.tab}
            aria-current={tab === f.tab || undefined}
            onClick={() => onOpen(f.tab)}
            className={`card flex h-full w-full items-start gap-3 p-4 text-start transition-colors hover:border-brand/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 phone:p-3 ${tab === f.tab ? '!border-brand' : ''}`}
          >
            <span className="flex-none phone:hidden">
              <SettingIcon name={f.icon} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-medium text-ink-2">{f.label}</span>
              <span className="mt-0.5 flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1">
                <span className={`min-w-0 font-semibold text-ink ${f.name ? 'line-clamp-2 break-words text-base leading-6' : 'text-2xl leading-8 tabular-nums'}`}>{f.value}</span>
                {f.chip ? (
                  <Badge tone={f.chip.tone} dot>
                    {f.chip.text}
                  </Badge>
                ) : null}
              </span>
              <span className="mt-0.5 block break-words text-xs text-ink-2">{f.note}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** What needs doing, in plain words, each with the button that goes to the right place. Nothing to do: nothing shown. */
export function AiNotices({ config, tab, onOpen }: { config: AiConfig; tab: AiTab; onOpen: Go }) {
  // With nothing connected, the Providers part itself says so and has the form.
  const problems = aiProblems(config).filter((p) => !(p.id === 'no-provider' && tab === 'providers'));
  if (problems.length === 0) return null;
  return (
    <section aria-labelledby="ai-attention-h" data-ai-notices className="mb-4 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3">
      <h2 id="ai-attention-h" className="flex items-center gap-2 text-sm font-semibold text-ink">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="flex-none text-warning">
          <path d="M12 3.5 2.5 20h19L12 3.5zM12 10v4.5M12 17.5h.01" />
        </svg>
        {t('Needs attention')}
      </h2>
      <ul className="mt-1 divide-y divide-warning/20">
        {problems.map((p) => (
          <li key={p.id} data-ai-problem={p.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2 last:pb-0">
            <p className="min-w-0 flex-1 basis-56 text-sm text-ink">{p.text}</p>
            <Button size="sm" variant="secondary" className={TOUCH} onClick={() => onOpen(p.tab, p.anchor)}>
              {p.action}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The page's shape while its settings load. */
export function AiSkeleton() {
  return (
    <div role="status" aria-label={t('Loading…')} data-ai-skeleton>
      <div className="mb-4 grid grid-cols-2 gap-3 xl:grid-cols-4 phone:gap-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="skeleton h-24 rounded-xl" />
        ))}
      </div>
      <div className="mb-4 flex flex-wrap gap-1.5">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="skeleton h-10 w-20 !rounded-full" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="skeleton h-56 rounded-xl" />
        <div className="skeleton h-56 rounded-xl" />
      </div>
    </div>
  );
}
