import type { SettingChip } from '../components/settings-hub/SettingCardTitle';
import type { WaStatus } from '../api/whatsapp';
import { msg, t } from './i18n';

/** System Settings → WhatsApp's own query: the hub's chip shares its answer. */
export const WHATSAPP_CONFIG_KEY = ['whatsapp', 'config'] as const;

const CHIPS: Record<WaStatus, SettingChip> = {
  NOT_SET_UP: { text: msg('Not set up'), tone: 'warning' },
  OFF: { text: msg('Off'), tone: 'neutral' },
  WORKING: { text: msg('Working'), tone: 'success' },
  ERROR: { text: msg('Last error'), tone: 'danger' },
};

/** The WhatsApp status chip (the settings page and the System Settings card); null while unknown. */
export function whatsappChip(v: unknown): SettingChip | null {
  const c = v as { status?: unknown } | null | undefined;
  if (!c || typeof c !== 'object' || typeof c.status !== 'string') return null;
  const chip = CHIPS[c.status as WaStatus];
  return chip ? { ...chip, text: t(chip.text) } : null;
}
