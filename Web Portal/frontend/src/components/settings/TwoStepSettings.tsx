import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { TWO_STEP_KEY, TWO_STEP_WHO, twoStepApi, type CodeBy, type CodeByOffer, type TwoStepStatus } from '../../api/two-step';
import { useAuthStore } from '../../stores/auth-store';
import { ADMIN_ROLE, isCompanyManager } from '../../lib/roles';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { SettingCardTitle } from '../settings-hub/SettingCardTitle';
import { useTwoStep } from './TwoStepOffBanner';

export { TwoStepOffBanner } from './TwoStepOffBanner';

/**
 * 1.24 two-step sign-in for administrators (Manager View too: it is their own sign-in) and, since 12 Dec 2026,
 * company Managers: exactly the same step. Settings →
 * Security says whether it is on, how many browsers are trusted (and until when this one is), and offers
 * "Forget all trusted browsers" — every browser then asks for a code at its next sign-in; this page stays
 * signed in. The red banner on every page says when it is off on the server.
 */
/** Who takes the two-step sign-in: administrators and company Managers. */
const useTakesTwoStep = () => useAuthStore((s) => (s.user?.roles ?? []).includes(ADMIN_ROLE) || isCompanyManager(s.user?.roles));


const dayMonth = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(iso));

function stateWords(s: TwoStepStatus): string {
  if (s.on) {
    if (s.codeBy?.choice === 'WHATSAPP' && s.codeBy.whatsappShown) return 'On (code by WhatsApp)';
    return s.codeBy?.choice === 'SMS' && s.codeBy.smsShown ? 'On (code by SMS)' : 'On (code by email)';
  }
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
    <section data-two-step className="card card-pad h-full" aria-labelledby="two-step-heading">
      <SettingCardTitle id="two-step-heading" icon="lock" chip={s ? (s.on ? { text: 'On', tone: 'success' } : { text: 'Off', tone: 'danger' }) : null}>
        Two-step sign-in
      </SettingCardTitle>
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-3">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">
            Status: <span className={s && !s.on ? 'text-danger' : ''}>{s ? stateWords(s) : q.isError ? 'couldn’t be read' : '…'}</span>
          </div>
          {s ? (
            <div className="text-xs text-ink-2">
              <span>Trusted browsers: {s.trustedBrowsers}</span>
              {s.thisBrowserTrustedUntil ? <span> · This browser is trusted until {dayMonth(s.thisBrowserTrustedUntil)}</span> : null}
            </div>
          ) : null}
          <div className="text-xs text-ink-2">{TWO_STEP_WHO} A trusted browser asks again after 30 days.</div>
          {s?.on && (s.codeBy?.smsShown || s.codeBy?.whatsappShown) ? <CodeByChoice offer={s.codeBy} /> : null}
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
    </section>
  );
}

/**
 * More SMS (owner, 12 Dec 2026): "Send my sign-in code by: Email / SMS". Shown only while SMS can take it (SMS on, a phone
 * online); the SMS choice is disabled, with a hint, without a mobile number. WhatsApp (15 Dec 2026) is a third choice,
 * shown only while WhatsApp can take it, and disabled the same way without a mobile number.
 */
function CodeByChoice({ offer }: { offer: CodeByOffer }) {
  const qc = useQueryClient();
  const hint = useId();
  const whatsappAllowed = offer.whatsappAllowed ?? Boolean(offer.phone);
  const set = useMutation({
    mutationFn: (by: CodeBy) => twoStepApi(apiClient).setCodeBy(by),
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
        {offer.smsShown ? (
          <label className="inline-flex items-center gap-2 [@media(pointer:coarse)]:min-h-11">
            <input type="radio" name="code-by" checked={offer.choice === 'SMS'} disabled={set.isPending || !offer.smsAllowed} aria-describedby={hint} onChange={() => set.mutate('SMS')} />
            SMS{offer.phone ? ` (${offer.phone})` : ''}
          </label>
        ) : null}
        {offer.whatsappShown ? (
          <label className="inline-flex items-center gap-2 [@media(pointer:coarse)]:min-h-11">
            <input type="radio" name="code-by" checked={offer.choice === 'WHATSAPP'} disabled={set.isPending || !whatsappAllowed} aria-describedby={hint} onChange={() => set.mutate('WHATSAPP')} />
            WhatsApp{offer.phone ? ` (${offer.phone})` : ''}
          </label>
        ) : null}
      </div>
      <p id={hint} className="text-xs text-ink-2">{offer.hint ?? (offer.whatsappShown ? 'If WhatsApp isn’t working when you sign in, the code goes by SMS, or else by email. If SMS isn’t working, it goes by email.' : 'If SMS isn’t working when you sign in, the code goes by email.')}</p>
      {set.isError ? <p role="alert" className="text-xs text-danger">Couldn’t save it. Please try again.</p> : null}
    </fieldset>
  );
}
