import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { TWO_STEP_KEY, TWO_STEP_WHO, twoStepApi, type CodeByOffer, type TwoStepStatus } from '../../api/two-step';
import { useAuthStore } from '../../stores/auth-store';
import { ADMIN_ROLE, isCompanyManager } from '../../lib/roles';
import { ConfirmDialog } from '../ui/ConfirmDialog';

/**
 * 1.24 two-step sign-in for administrators (Manager View too: it is their own sign-in) and, since 12 Dec 2026,
 * company Managers: exactly the same step. Settings →
 * Security says whether it is on, how many browsers are trusted (and until when this one is), and offers
 * "Forget all trusted browsers" — every browser then asks for a code at its next sign-in; this page stays
 * signed in. The red banner on every page says when it is off on the server.
 */
const useIsAdmin = () => useAuthStore((s) => (s.user?.roles ?? []).includes(ADMIN_ROLE));
/** Who takes the two-step sign-in: administrators and company Managers. */
const useTakesTwoStep = () => useAuthStore((s) => (s.user?.roles ?? []).includes(ADMIN_ROLE) || isCompanyManager(s.user?.roles));

function useTwoStep(enabled: boolean) {
  return useQuery({ queryKey: TWO_STEP_KEY, queryFn: () => twoStepApi(apiClient).status(), enabled, staleTime: 5 * 60_000 });
}

const dayMonth = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(iso));

function stateWords(s: TwoStepStatus): string {
  if (s.on) return s.codeBy?.choice === 'SMS' && s.codeBy.smsShown ? 'On (code by SMS)' : 'On (code by email)';
  return s.reason === 'email-not-set-up' ? 'Off (email isn’t set up on the server)' : 'Off (switched off on the server)';
}

export function TwoStepSettings() {
  const takesTwoStep = useTakesTwoStep();
  const qc = useQueryClient();
  const q = useTwoStep(takesTwoStep);
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState(false);
  const forget = useMutation({
    mutationFn: () => twoStepApi(apiClient).forgetAll(),
    onSuccess: async () => {
      setAsking(false);
      setDone(true);
      await qc.invalidateQueries({ queryKey: TWO_STEP_KEY });
    },
  });
  if (!takesTwoStep) return null;
  const s = q.data;
  return (
    <div data-two-step className="mt-4 border-t border-line pt-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">
            Two-step sign-in: <span className={s && !s.on ? 'text-danger' : ''}>{s ? stateWords(s) : q.isError ? 'couldn’t be read' : '…'}</span>
          </div>
          {s ? (
            <div className="text-xs text-ink-2">
              <span>Trusted browsers: {s.trustedBrowsers}</span>
              {s.thisBrowserTrustedUntil ? <span> · This browser is trusted until {dayMonth(s.thisBrowserTrustedUntil)}</span> : null}
            </div>
          ) : null}
          <div className="text-xs text-ink-2">{TWO_STEP_WHO} A trusted browser asks again after 30 days.</div>
          {s?.on && s.codeBy?.smsShown ? <CodeByChoice offer={s.codeBy} /> : null}
        </div>
        {s && s.trustedBrowsers > 0 ? (
          <button
            type="button"
            onClick={() => {
              setDone(false);
              setAsking(true);
            }}
            className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink transition-colors hover:bg-ground [@media(pointer:coarse)]:min-h-11"
          >
            Forget all trusted browsers
          </button>
        ) : null}
      </div>
      {done ? (
        <p role="status" className="mt-2 text-xs text-ink-2">
          Done. Every browser will ask for a code at its next sign-in.
        </p>
      ) : null}
      {asking ? (
        <ConfirmDialog
          title="Forget all trusted browsers?"
          confirmLabel="Forget all"
          keepLabel="Cancel"
          tone="primary"
          busy={forget.isPending}
          error={forget.isError ? 'Couldn’t forget them. Please try again.' : null}
          onConfirm={() => forget.mutate()}
          onClose={() => setAsking(false)}
        >
          Every browser, this one too, will ask for a code at its next sign-in. You stay signed in here.
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

/**
 * More SMS (owner, 12 Dec 2026): "Send my sign-in code by: Email / SMS". Shown only while SMS can take it (SMS on, a phone
 * online); the SMS choice is disabled, with a hint, without a mobile number.
 */
function CodeByChoice({ offer }: { offer: CodeByOffer }) {
  const qc = useQueryClient();
  const hint = useId();
  const set = useMutation({
    mutationFn: (by: 'EMAIL' | 'SMS') => twoStepApi(apiClient).setCodeBy(by),
    onSuccess: (codeBy) => qc.setQueryData<TwoStepStatus>(TWO_STEP_KEY, (s) => (s ? { ...s, codeBy } : s)),
  });
  return (
    <fieldset data-code-by className="mt-2">
      <legend className="text-sm text-ink">Send my sign-in code by</legend>
      <div className="mt-1 flex flex-wrap gap-4 text-sm">
        <label className="inline-flex items-center gap-2 [@media(pointer:coarse)]:min-h-11">
          <input type="radio" name="code-by" checked={offer.choice === 'EMAIL'} disabled={set.isPending} onChange={() => set.mutate('EMAIL')} />
          Email
        </label>
        <label className="inline-flex items-center gap-2 [@media(pointer:coarse)]:min-h-11">
          <input type="radio" name="code-by" checked={offer.choice === 'SMS'} disabled={set.isPending || !offer.smsAllowed} aria-describedby={hint} onChange={() => set.mutate('SMS')} />
          SMS{offer.phone ? ` (${offer.phone})` : ''}
        </label>
      </div>
      <p id={hint} className="text-xs text-ink-2">{offer.hint ?? 'If SMS isn’t working when you sign in, the code goes by email.'}</p>
      {set.isError ? <p role="alert" className="text-xs text-danger">Couldn’t save it. Please try again.</p> : null}
    </fieldset>
  );
}

/** The red banner above every page for administrators while two-step sign-in is off on the server (only they can fix it). */
export function TwoStepOffBanner({ frameClass = '' }: { frameClass?: string }) {
  const isAdmin = useIsAdmin();
  const s = useTwoStep(isAdmin).data;
  if (!isAdmin || !s || s.on !== false) return null;
  return (
    <div className={frameClass}>
      <div role="status" data-two-step-off className="mt-3 flex items-start gap-3 rounded-xl border border-danger/50 bg-danger-soft px-3 py-2 text-sm text-ink">
        <svg className="mt-0.5 flex-none text-danger" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3z" />
          <path d="M12 8v5M12 16.5v.01" />
        </svg>
        <p className="min-w-0 flex-1">
          {s.reason === 'email-not-set-up' ? (
            <>
              <strong className="font-semibold text-danger">Two-step sign-in is off: email isn’t set up on the server.</strong> Admins and Managers sign in with their password alone until email works.
            </>
          ) : (
            <>
              <strong className="font-semibold text-danger">Two-step sign-in is switched off on the server.</strong> Remove ADMIN_TWO_STEP=off from the server’s environment variables to switch it back on.
            </>
          )}
        </p>
      </div>
    </div>
  );
}
