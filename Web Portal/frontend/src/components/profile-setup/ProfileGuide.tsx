import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { PROFILE_DETAILS, type ProfileDetail, type ProfileState } from '../../api/profile-setup';
import { useDialog } from '../../hooks/useDialog';
import { DETAIL_WORDS } from '../../lib/profile-setup';
import { greetingName } from '../../lib/own-user';
import { useAuthStore } from '../../stores/auth-store';
import { msg, t } from '../../lib/i18n';
import { useOwnProfile } from '../my-settings/ProfileHeader';
import { SheetHandle } from '../phone/SheetHandle';
import { Button } from '../ui/Button';
import { ModalPortal } from '../ui/ModalPortal';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { MissingButtons, ProfileBar } from './ProfileProgress';
import { BirthdayStep, DesignationStep, NameStep, PhoneStep, PhotoStep, type LeaveRef } from './steps';

const STEP_TITLES: Record<ProfileDetail, { title: string; why: string }> = {
  name: { title: msg('What is your name?'), why: msg('This is how your name shows to everyone.') },
  designation: { title: msg('What is your designation?'), why: msg('What you do, such as Site Engineer. Colleagues see it with your name.') },
  phone: { title: msg('What is your mobile number?'), why: msg('So your administrators can reach you, and for alerts if you choose them.') },
  photo: { title: msg('Add a photo of you'), why: msg('So people recognise you in tasks, chats and meetings.') },
  birthday: { title: msg('When is your birthday?'), why: msg('So colleagues can wish you well. The year is optional.') },
};
/** Is this browser offline now? (Any tab, not only the installed app: nothing here can be saved without internet.) */
function useIsOffline(): boolean {
  return useSyncExternalStore(
    (changed) => {
      window.addEventListener('online', changed);
      window.addEventListener('offline', changed);
      return () => {
        window.removeEventListener('online', changed);
        window.removeEventListener('offline', changed);
      };
    },
    () => navigator.onLine === false,
  );
}

const LAST = PROFILE_DETAILS[PROFILE_DETAILS.length - 1]!;

const Tick = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
);

/**
 * "Complete your profile" (owner, 21 Dec 2026): one short question at a time — name, designation, mobile number, photo,
 * birthday — each saved by itself. Nothing in the site waits for it: Later, Escape and a click beside it close it, and
 * what was typed and not saved stays on this device.
 */
export function ProfileGuide({ state, start, onClose }: { state: ProfileState; start: ProfileDetail | null; onClose: () => void }) {
  const user = useAuthStore((s) => s.user);
  const offline = useIsOffline();
  const [at, setAt] = useState<ProfileDetail | 'end'>(() => start ?? state.missing[0] ?? 'name');
  const dialogRef = useDialog(onClose, { initialFocus: 'container' });
  const heading = useRef<HTMLHeadingElement>(null);
  const leave: LeaveRef = useRef<() => Promise<boolean>>(async () => true);
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);
  const titleId = useId();
  const index = at === 'end' ? PROFILE_DETAILS.length : PROFILE_DETAILS.indexOf(at);
  useEffect(() => {
    heading.current?.focus();
  }, [at]);

  /** Save this step (its own problem shows when it can't), then go there. */
  async function go(to: ProfileDetail | 'end', checked = true) {
    if (busy && checked) return;
    // Back, Skip or another step while Next still waits (a photo uploading): the later choice counts.
    const mine = ++turn.current;
    if (checked && !offline) {
      setBusy(true);
      const ok = await leave.current().catch(() => false);
      if (mine !== turn.current) return;
      setBusy(false);
      if (!ok) return;
    } else setBusy(false);
    leave.current = async () => true;
    setAt(to);
  }
  const after = PROFILE_DETAILS[index + 1] ?? 'end';
  const before = at === 'end' ? LAST : PROFILE_DETAILS[index - 1];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (at === 'end') onClose();
    else void go(after);
  };

  return (
    <ModalPortal>
      <div className={dialogLayer('form')} data-profile-guide>
        <div className="absolute inset-0 bg-scrim animate-fade-in motion-reduce:animate-none" onClick={onClose} aria-hidden="true" />
        <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId} className={`card relative flex ${dialogPanel('form')} animate-scale-in flex-col overflow-hidden outline-none motion-reduce:animate-none`}>
          <div className="sm:hidden">
            <SheetHandle onClose={onClose} />
          </div>
          <header className="flex items-start gap-3 border-b border-line px-4 pb-3 pt-2 sm:px-6 sm:pb-4 sm:pt-5">
            <div className="min-w-0 flex-1">
              <h2 id={titleId} className="font-display text-lg font-bold text-ink">{t('Complete your profile')}</h2>
              {state.missing.length ? <p className="mt-0.5 text-sm text-ink-2">{t('Hello {name}. It takes about a minute, and you can do it later.', { name: greetingName(user) })}</p> : null}
              <ProfileBar state={state} className="mt-3" />
            </div>
            <button type="button" onClick={onClose} aria-label={t('Close')} className="-me-2 -mt-1 grid h-11 w-11 flex-none place-items-center rounded-lg text-ink-2 hover:bg-ground hover:text-ink">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </header>
          <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto sm:min-h-[19rem] sm:flex-row">
              <nav aria-label={t('Steps')} className="flex-none border-line px-3 pt-2 sm:w-52 sm:border-e sm:bg-ground/50 sm:p-3">
                <ol className="flex justify-between gap-1 sm:flex-col sm:justify-start">
                  {PROFILE_DETAILS.map((d, i) => {
                    const done = !state.missing.includes(d);
                    const here = d === at;
                    const dot = done ? 'bg-success-soft text-success' : here ? 'bg-brand text-white' : 'border border-line bg-surface text-ink-2';
                    return (
                      <li key={d} className="sm:w-full">
                        <button
                          type="button"
                          data-step={d}
                          data-done={done || undefined}
                          aria-current={here ? 'step' : undefined}
                          onClick={() => (here ? undefined : void go(d, false))}
                          className={`flex min-h-11 min-w-11 items-center justify-center gap-2.5 rounded-lg px-1.5 text-sm transition-colors sm:w-full sm:justify-start sm:px-2.5 ${here ? 'bg-brand/10 font-semibold text-ink' : 'text-ink-2 hover:bg-ground hover:text-ink'}`}
                        >
                          <span aria-hidden="true" className={`grid h-7 w-7 flex-none place-items-center rounded-full text-xs font-bold ${dot}`}>
                            {done ? <Tick /> : i + 1}
                          </span>
                          <span className="max-sm:sr-only">{t(DETAIL_WORDS[d].name)}</span>
                          <span className="sr-only">{done ? t('(done)') : t('(missing)')}</span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </nav>
              <div className="flex min-w-0 flex-1 flex-col gap-4 px-4 py-4 sm:px-6 sm:py-5" data-step-panel={at}>
                {at === 'end' ? (
                  <End state={state} heading={heading} onPick={(d) => void go(d, false)} onClose={onClose} />
                ) : (
                  <>
                    <div>
                      <h3 ref={heading} tabIndex={-1} className="font-display text-base font-semibold text-ink outline-none">
                        {t(STEP_TITLES[at].title)}
                      </h3>
                      <p className="mt-0.5 text-sm text-ink-2">{t(STEP_TITLES[at].why)}</p>
                    </div>
                    {offline ? (
                      <p role="status" className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
                        {t('This needs internet. You’re offline — you can do it when you’re back online.')}
                      </p>
                    ) : (
                      <Step key={at} detail={at} state={state} leave={leave} />
                    )}
                  </>
                )}
              </div>
            </div>
            <footer className="flex flex-none flex-wrap items-center justify-end gap-2 border-t border-line px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-6">
              {at === 'end' ? null : (
                <Button type="button" variant="ghost" size="sm" className="me-auto !min-h-11" onClick={onClose} data-guide-later>
                  {t('Later')}</Button>
              )}
              {before ? (
                <Button type="button" variant="secondary" size="sm" className="!min-h-11" onClick={() => void go(before, false)}>
                  {t('Back')}</Button>
              ) : null}
              {at !== 'end' && state.missing.includes(at) ? (
                <Button type="button" variant="secondary" size="sm" className="!min-h-11" onClick={() => void go(after, false)} data-guide-skip>
                  {t('Skip this step')}</Button>
              ) : null}
              <Button type="submit" size="sm" loading={busy} className="!min-h-11 min-w-[4.5rem]" data-guide-next>
                {at === 'end' ? t('Close') : at === LAST ? t('Finish') : t('Next')}
              </Button>
            </footer>
          </form>
        </div>
      </div>
    </ModalPortal>
  );
}

function Step({ detail, state, leave }: { detail: ProfileDetail; state: ProfileState; leave: LeaveRef }): ReactNode {
  const { user, me, sms, smsSettled } = useOwnProfile();
  if (!user || !me) return null;
  if (detail === 'name') return <NameStep user={{ id: user.id, firstName: me.firstName, lastName: me.lastName }} leave={leave} />;
  if (detail === 'designation') return <DesignationStep userId={user.id} saved={me.jobTitle?.trim() || null} leave={leave} />;
  if (detail === 'phone') {
    if (!smsSettled) return <div className="h-20 animate-pulse rounded-lg bg-ground motion-reduce:animate-none" aria-busy="true" aria-label={t('Loading…')} />;
    return <PhoneStep userId={user.id} sms={sms} leave={leave} />;
  }
  if (detail === 'photo') return <PhotoStep leave={leave} missing={state.missing.includes('photo')} />;
  return <BirthdayStep userId={user.id} declined={state.birthdayDeclined} leave={leave} />;
}

/** The last page: all done, or what is still missing; and where alerts on the phone are turned on. */
function End({ state, heading, onPick, onClose }: { state: ProfileState; heading: RefObject<HTMLHeadingElement>; onPick: (d: ProfileDetail) => void; onClose: () => void }) {
  const { sms, textsAvailable } = useOwnProfile();
  const all = state.missing.length === 0;
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 py-4 text-center" data-guide-end={all ? 'complete' : 'missing'}>
      <span aria-hidden="true" className={`grid h-14 w-14 place-items-center rounded-full ${all ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning'}`}>
        <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          {all ? <path d="m5 12.5 4.5 4.5L19 7.5" /> : <path d="M12 7v6M12 16.5v.01" />}
        </svg>
      </span>
      <h3 ref={heading} tabIndex={-1} className="font-display text-lg font-bold text-ink outline-none">
        {all ? t('Your profile is complete') : t('Almost there')}
      </h3>
      <p className="max-w-md text-sm text-ink-2">{all ? t('Thank you. You can change these details at any time in Settings.') : t('You can add the rest now, or at any time in Settings.')}</p>
      {all ? null : <MissingButtons missing={state.missing} onPick={onPick} />}
      {textsAvailable && sms?.smsPhone && !sms.smsUrgent ? (
        <p className="max-w-md text-sm text-ink-2">
          {t('Want urgent alerts on your phone?')}{' '}
          <Link to="/settings#notifications" onClick={onClose} className="font-semibold text-brand underline">
            {t('Turn them on in Settings')}</Link>
        </p>
      ) : null}
    </div>
  );
}
