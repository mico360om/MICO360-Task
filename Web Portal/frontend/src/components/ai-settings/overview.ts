import { AI_CAPABILITIES, CAPABILITY_LABELS, PROVIDER_PRESETS, type AiConfig, type RedactedProvider } from '../../api/ai';
import type { ApiSetting } from '../../api/system-settings';
import { MEETING_AI_KEY, MEETING_AI_ROWS, readMeetingAi } from '../meeting-ai/meeting-ai-value';
import { AI_FEATURE_GROUPS } from './feature-groups';
import { inUseFor, isUsable } from './usable';
import { t } from '../../lib/i18n';

/** AI Management at a glance: what works, what is on and what needs doing — worked out from the config and settings alone. */

/** The page's parts, in order; each has its address (#ai-models). */
export const AI_TABS = ['providers', 'models', 'defaults', 'features', 'usage', 'feedback', 'quality'] as const;
export type AiTab = (typeof AI_TABS)[number];
export const tabHash = (tab: AiTab): string => `#ai-${tab}`;

/** The part an address opens: the parts' own anchors and anything inside them (#ai-provider-…, #ai-features-projects-h). */
export function tabOfHash(hash: string): AiTab {
  const id = hash.replace(/^#/, '');
  return AI_TABS.find((tab) => id.startsWith(`ai-${tab.replace(/s$/, '')}`)) ?? 'providers';
}

/** ok: its models loaded; new: never loaded; problem: the last load failed or its key is missing; off: switched off. */
export type ProviderState = 'ok' | 'new' | 'problem' | 'off';

/** A service that needs a key has none. */
export const keyMissing = (p: RedactedProvider): boolean => !p.hasApiKey && Boolean(PROVIDER_PRESETS.find((x) => x.id === p.preset)?.needsKey);

export function providerState(p: RedactedProvider): ProviderState {
  if (!p.enabled) return 'off';
  if (p.lastSyncError || keyMissing(p)) return 'problem';
  return p.lastSyncedAt ? 'ok' : 'new';
}

export interface AiProblem {
  id: string;
  text: string;
  /** Where it is put right: the part, the button's words and, within the part, the element to go to. */
  tab: AiTab;
  action: string;
  anchor?: string;
}

/** What needs doing before the AI works well, most important first; empty when all is well. */
export function aiProblems(config: AiConfig): AiProblem[] {
  if (config.providers.length === 0) {
    return [{ id: 'no-provider', text: t('No AI provider is connected yet, so the AI features can’t answer.'), tab: 'providers', action: t('Connect a provider'), anchor: 'ap-preset' }];
  }
  if (config.providers.every((p) => !p.enabled)) {
    return [{ id: 'all-off', text: t('Every provider is switched off, so the AI features can’t answer.'), tab: 'providers', action: t('See providers') }];
  }
  const out: AiProblem[] = [];
  if (!inUseFor(config, 'chat')) {
    out.push({ id: 'no-chat', text: t('No chat model is ready to use. Switch one on so the AI features can answer.'), tab: 'models', action: t('Choose a model') });
  }
  for (const p of config.providers) {
    if (providerState(p) !== 'problem') continue;
    out.push({
      id: `provider-${p.id}`,
      text: keyMissing(p) ? t('{name} has no API key, so it can’t answer.', { name: p.name }) : t('{name} has a problem: its models couldn’t be loaded at the last check.', { name: p.name }),
      tab: 'providers',
      action: t('See the provider'),
      anchor: `ai-provider-${p.id}`,
    });
  }
  for (const cap of AI_CAPABILITIES) {
    const chosen = config.defaults[cap];
    if (!chosen || isUsable(config, chosen)) continue;
    const model = config.models.find((m) => m.id === chosen);
    if (!model) continue;
    out.push({
      id: `default-${cap}`,
      text: t('The model chosen for {capability}, {model}, can’t be used now.', { capability: t(CAPABILITY_LABELS[cap]), model: model.displayName }),
      tab: 'defaults',
      action: t('Change the default'),
      anchor: `ai-default-${cap}`,
    });
  }
  return out;
}

export interface OnCount {
  on: number;
  total: number;
}

/** The AI feature switches that are on: all of them, and per group (the three for meetings included). */
export function featureCounts(settings: readonly ApiSetting[]): OnCount & { groups: Record<string, OnCount> } {
  const groups: Record<string, OnCount> = {};
  for (const g of AI_FEATURE_GROUPS) {
    const on = g.rows.filter((r) => {
      const v = settings.find((s) => s.key === r.key)?.value;
      return typeof v === 'boolean' ? v : r.def;
    }).length;
    groups[g.id] = { on, total: g.rows.length };
  }
  const meetings = readMeetingAi(settings.find((s) => s.key === MEETING_AI_KEY)?.value);
  groups.meetings = { on: MEETING_AI_ROWS.filter((r) => meetings[r.key]).length, total: MEETING_AI_ROWS.length };
  const all = Object.values(groups);
  return { on: all.reduce((n, g) => n + g.on, 0), total: all.reduce((n, g) => n + g.total, 0), groups };
}
