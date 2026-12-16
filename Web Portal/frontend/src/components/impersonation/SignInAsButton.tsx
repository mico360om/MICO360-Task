import { useState } from 'react';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { ApiError } from '../../lib/api-client';
import { signInAsBlocked, useImpersonation } from '../../lib/impersonation';
import { useAuthStore } from '../../stores/auth-store';
import { t } from '../../lib/i18n';

export interface SignInAsPerson {
  id: string;
  username: string;
  firstName: string;
  lastName: string;
  status: string;
  emailVerifiedAt?: string | null;
  locked?: boolean;
  invitationCancelledAt?: string | null;
}

const nameOf = (u: SignInAsPerson) => `${u.firstName} ${u.lastName}`.trim() || u.username;

/**
 * Sign in as (owner, 12 Dec 2026): User & Profile Management's "Sign in as" (each row, and the Manage account
 * window's header). Asks first; greyed with the reason for an account it can't be used on (yourself, not active,
 * not verified, locked) and while already signed in as someone. Administrators only (the page is theirs).
 */
export function SignInAsButton({ user, className = '', compact = false }: { user: SignInAsPerson; className?: string; compact?: boolean }) {
  const meId = useAuthStore((s) => s.user?.id);
  const impersonating = useImpersonation() !== null;
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const blocked = signInAsBlocked(user, meId, impersonating);
  const name = nameOf(user);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const { startImpersonation } = await import('../../lib/impersonation-actions');
      await startImpersonation(user.id);
    } catch (err) {
      setBusy(false);
      setError(err instanceof ApiError && err.status >= 400 && err.status < 500 && err.message ? err.message : t('Couldn’t sign in as them. Try again.'));
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setError(null);
          setAsking(true);
        }}
        disabled={!!blocked}
        aria-label={t('Sign in as {name}', { name: user.username })}
        title={blocked ?? t('See and do everything as {name} for up to an hour', { name })}
        data-sign-in-as={user.id}
        className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-line px-2 py-1 text-xs font-medium text-ink-2 transition-colors hover:border-brand/30 hover:bg-ground hover:text-ink disabled:opacity-50 ${className}`}
      >
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3" />
        </svg>
        <span className={compact ? 'hidden sm:inline' : undefined}>{t('Sign in as')}</span>
      </button>
      {asking ? (
        <ConfirmDialog
          title={t('Sign in as {name}?', { name })}
          confirmLabel={t('Sign in as {name}', { name: user.firstName.trim() || user.username })}
          keepLabel={t('Cancel')}
          tone="primary"
          busy={busy}
          error={error}
          onConfirm={() => void confirm()}
          onClose={() => setAsking(false)}
        >
          <p>{t('You’ll see and do everything as them. Everything you do is recorded under your name. Ends after 1 hour.')}</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
