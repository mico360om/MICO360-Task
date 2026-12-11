import { useOfflineMode } from '../lib/offline/mode';
import type { UnsentCount } from '../lib/useSignOut';

/** Hardening: the count couldn't be read (the offline database or its code was missing). */
export const UNKNOWN_UNSENT = 'Some changes may not have been sent. Sign out anyway?';

/** The warning every "Sign out" shows first when changes are still on this device (see useSignOut). */
export function SignOutWarning({ unsent, onConfirm, onCancel, className = '' }: { unsent: UnsentCount; onConfirm: () => void; onCancel: () => void; className?: string }) {
  // Offline app (Task 14): the installed app asks in the plain words of the design; a tab keeps its words.
  const installed = useOfflineMode() === 'installed';
  return (
    <div role="alert" className={`rounded-lg bg-warning-soft px-2.5 py-2 text-xs text-warning ${className}`}>
      {unsent === 'unknown' ? (
        <p>{UNKNOWN_UNSENT}</p>
      ) : installed ? (
        <p>
          {unsent} change{unsent === 1 ? '' : 's'} {unsent === 1 ? "hasn't" : "haven't"} been sent. Sign out anyway?
        </p>
      ) : (
        <p>
          {unsent} change{unsent === 1 ? '' : 's'} saved on this device {unsent === 1 ? 'hasn’t' : 'haven’t'} been sent yet (made without signal, or waiting to be sent)
          and will be lost if you log out now.
        </p>
      )}
      <div className="mt-1.5 flex gap-2">
        <button type="button" onClick={onConfirm} className="min-h-8 rounded-md bg-danger px-2 py-1 font-semibold text-white">
          {installed ? 'Sign out anyway' : 'Log out anyway'}
        </button>
        <button type="button" onClick={onCancel} className="min-h-8 rounded-md px-2 py-1 font-medium text-ink-2 hover:bg-ground">
          {installed ? 'Cancel' : 'Stay signed in'}
        </button>
      </div>
    </div>
  );
}
