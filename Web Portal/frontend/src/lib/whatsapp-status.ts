import type { SettingChip } from '../components/settings-hub/SettingCardTitle';
import type { WaStatus } from '../api/whatsapp';

/** System Settings → WhatsApp's own query: the hub's chip shares its answer. */
export const WHATSAPP_CONFIG_KEY = ['whatsapp', 'config'] as const;

const CHIPS: Record<WaStatus, SettingChip> = {
  NOT_SET_UP: { text: 'Not set up', tone: 'warning' },
  OFF: { text: 'Off', tone: 'neutral' },
  WORKING: { text: 'Working', tone: 'success' },
  ERROR: { text: 'Last error', tone: 'danger' },
};

/** The WhatsApp status chip (the settings page and the System Settings card); null while unknown. */
export function whatsappChip(v: unknown): SettingChip | null {
  const c = v as { status?: unknown } | null | undefined;
  if (!c || typeof c !== 'object' || typeof c.status !== 'string') return null;
  return CHIPS[c.status as WaStatus] ?? null;
}
