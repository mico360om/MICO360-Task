import type { ReactNode } from 'react';
import { ApiError } from '../../lib/api-client';
import { Toggle } from '../ui/Toggle';
import { fieldClass } from '../ui/Field';
import { providerLabel, type aiApi, type AiConfig, type ProviderKind } from '../../api/ai';
import { t } from '../../lib/i18n';

export { inUseFor, isUsable } from './usable';

/** The AI Management page's query: the whole (redacted) config. */
export const AI_CONFIG_KEY = ['ai-config'] as const;

/** 44px tall on a touch screen. */
export const TOUCH = 'touch-wide:!min-h-11';

export type Api = ReturnType<typeof aiApi>;
export interface SectionProps {
  config: AiConfig;
  apply: (c: AiConfig) => void;
  api: Api;
}

export function errMsg(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return e instanceof Error ? e.message : t('Something went wrong.');
}

/** Why a change did not happen: the server's own reason when it gave one, else "try again". */
export function failed(what: string, e: unknown): string {
  const reason = e instanceof ApiError && e.status >= 400 && e.status < 500 && e.message && !/^Request failed/.test(e.message) ? e.message : t('Please try again.');
  return `${what} ${reason}`;
}

/** Which service a provider is: "Anthropic", "OpenRouter", "OpenAI-compatible"… */
export function ProviderBadge({ provider }: { provider: { preset?: string | null; kind: ProviderKind } }) {
  return (
    <span className="rounded-md bg-ground px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-ink-2">{t(providerLabel(provider))}</span>
  );
}

/** An on/off switch (the shared one, 44px to tap on touch screens). */
export function Switch({ on, label, disabled, onChange }: { on: boolean; label: string; disabled?: boolean; onChange: (on: boolean) => void }) {
  return <Toggle on={on} label={label} disabled={disabled} onChange={() => onChange(!on)} />;
}

/** A part's heading, its one or two lines, and its own control at the end of the row. */
export function PartHeading({ id, title, action, children }: { id: string; title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
      <div className="min-w-0 flex-1 basis-72">
        <h2 id={id} className="scroll-mt-20 font-display text-lg font-bold text-ink">{title}</h2>
        <p className="max-w-4xl text-sm text-ink-2">{children}</p>
      </div>
      {action}
    </div>
  );
}

/** A search box with its magnifying glass. */
export function SearchBox({ value, onChange, label, placeholder, className = '' }: { value: string; onChange: (v: string) => void; label: string; placeholder: string; className?: string }) {
  return (
    <div className={`relative ${className}`}>
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-3">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} placeholder={placeholder} className={fieldClass(false, 'w-full !ps-9')} />
    </div>
  );
}
