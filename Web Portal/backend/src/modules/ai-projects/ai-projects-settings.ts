/**
 * AI for projects: the per-feature switches (System Settings → AI Management → "AI for projects"). Until an
 * administrator changes them the four features are on and the weekly early-warning notice is off.
 */
export interface AiProjectSwitches {
  status: boolean;
  warnings: boolean;
  workload: boolean;
  plan: boolean;
  weeklyNotice: boolean;
}

export const AI_PROJECT_DEFAULTS: AiProjectSwitches = { status: true, warnings: true, workload: true, plan: true, weeklyNotice: false };
export const SWITCH_KEYS: Record<keyof AiProjectSwitches, string> = {
  status: 'aiProjects.status',
  warnings: 'aiProjects.warnings',
  workload: 'aiProjects.workload',
  plan: 'aiProjects.plan',
  weeklyNotice: 'aiProjects.weeklyNotice',
};

/** The switches from stored settings (anything not a true/false is the default). */
export async function readSwitches(get: (key: string) => Promise<unknown>): Promise<AiProjectSwitches> {
  const out = { ...AI_PROJECT_DEFAULTS };
  for (const k of Object.keys(SWITCH_KEYS) as (keyof AiProjectSwitches)[]) {
    const v = await get(SWITCH_KEYS[k]).catch(() => undefined);
    if (typeof v === 'boolean') out[k] = v;
  }
  return out;
}
