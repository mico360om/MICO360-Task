import type { AiCapability, AiConfig } from '../../api/ai';

/** Whether a model can be used now: switched on, still offered, and its provider switched on. */
export function isUsable(config: AiConfig, id: string | null | undefined): boolean {
  const m = id ? config.models.find((x) => x.id === id) : undefined;
  return Boolean(m && m.enabled && m.available && config.providers.find((p) => p.id === m.providerId)?.enabled);
}

/** The model a capability really uses: the chosen default while it is usable, else Automatic's choice. */
export function inUseFor(config: AiConfig, cap: AiCapability): string | null {
  const chosen = config.defaults[cap];
  return chosen && isUsable(config, chosen) ? chosen : (config.automatic?.[cap] ?? null);
}
