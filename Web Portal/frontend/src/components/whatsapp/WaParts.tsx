import { useId, useState, type ReactNode } from 'react';
import { ApiError } from '../../lib/api-client';
import { t } from '../../lib/i18n';

/** System Settings → WhatsApp (16 Dec 2026): small shared pieces of the page. */

export const waWords = (e: unknown, fallback: string) => (e instanceof ApiError && e.message && e.status < 500 ? e.message : fallback);

/** A Copy button for a value shown on the page ("Copied" for a moment, said to screen readers too). */
export function CopyButton({ value, label, className = '' }: { value: string; label: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      data-copy={label}
      className={`inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-ink transition-colors hover:bg-ground touch-wide:min-h-11 ${className}`}
      aria-label={copied ? t('{label} copied', { label }) : t('Copy {label}', { label })}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        } catch {
          setCopied(false);
        }
      }}
    >
      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {copied ? <path d="M5 12l5 5L20 7" /> : (
          <>
            <rect x="9" y="9" width="11" height="11" rx="2" />
            <path d="M5 15V5a2 2 0 0 1 2-2h10" />
          </>
        )}
      </svg>
      {copied ? t('Copied') : t('Copy')}
    </button>
  );
}

/** "Where do I find this?" beside a field: a button that opens a short, plain explanation under it. */
export function FieldHelp({ children, label = t('Where do I find this?') }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="text-xs">
      <button type="button" className="tap inline-flex items-center gap-1 font-medium text-brand underline-offset-2 hover:underline touch-wide:min-h-11" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.4M12 17h.01" />
        </svg>
        {label}
      </button>
      {open ? (
        <div id={id} className="mt-1 rounded-lg bg-ground p-2.5 leading-relaxed text-ink-2">
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** A link to Meta's own pages (a new tab). */
export function MetaLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="font-medium text-brand underline underline-offset-2">
      {children}
      <span className="sr-only"> {' '}{t('(opens in a new tab)')}</span>
    </a>
  );
}

/** A value to paste at Meta, shown in one line with its Copy button. */
export function CopyValue({ value, label }: { value: string; label: string }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      <code dir="ltr" className="min-w-0 break-all rounded-md bg-ground px-2 py-1 font-mono text-xs text-ink">
        {value}
      </code>
      <CopyButton value={value} label={label} />
    </span>
  );
}
