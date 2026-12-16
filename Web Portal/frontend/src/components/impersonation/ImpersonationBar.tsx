import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAuthStore } from '../../stores/auth-store';
import { IMPERSONATION_NOTICE_KEY, timeLeftText, useImpersonation } from '../../lib/impersonation';
import { t as tx } from '../../lib/i18n';
import { richSentence } from '../onboarding/rich-sentence';

const loadActions = () => import('../../lib/impersonation-actions');

/**
 * Sign in as (owner, 12 Dec 2026): the red bar at the top of every page while an administrator is signed in as
 * someone — who, that everything is recorded, the time left and "Back to my account". When the hour ends the page
 * goes back to the administrator's own account by itself (with a notice). The page below moves down by the bar's
 * height (index.css: html[data-impersonating]), so the bar never covers it; dialogs open above it.
 */
export function ImpersonationBar() {
  const info = useImpersonation();
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const endsAt = info ? Date.parse(info.endsAt) : 0;
  const shown = !!info && signedIn;

  // The time left, every 15 seconds — and exactly when the hour ends.
  useEffect(() => {
    if (!shown) return;
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    const end = setTimeout(() => setNow(Date.now()), Math.max(0, endsAt - Date.now()) + 50);
    return () => {
      clearInterval(tick);
      clearTimeout(end);
    };
  }, [shown, endsAt]);

  // The hour is up: back to the administrator's own account.
  const timeUp = shown && now >= endsAt;
  useEffect(() => {
    if (!timeUp) return;
    setBusy(true);
    void loadActions().then((m) => m.returnToAdmin('time-up'));
  }, [timeUp]);

  // The page moves down by the bar's height (it wraps to two lines on a phone).
  useLayoutEffect(() => {
    const root = document.documentElement;
    const bar = barRef.current;
    if (!shown || !bar) return;
    const apply = () => root.style.setProperty('--impersonation-bar', `${bar.offsetHeight}px`);
    apply();
    root.setAttribute('data-impersonating', '');
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(apply) : null;
    ro?.observe(bar);
    return () => {
      ro?.disconnect();
      root.removeAttribute('data-impersonating');
      root.style.removeProperty('--impersonation-bar');
    };
  }, [shown]);

  if (!shown) return null;
  const back = () => {
    setBusy(true);
    void loadActions().then((m) => m.returnToAdmin('back'));
  };
  const left = timeLeftText(info.endsAt, now);
  const lastMinutes = endsAt - now <= 5 * 60_000;
  return (
    <div
      ref={barRef}
      role="region"
      aria-label={tx('Signed in as someone else')}
      data-impersonation-bar
      className="fixed inset-x-0 top-0 z-[35] bg-[#b42318] text-white shadow-md print:hidden"
    >
      <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-3 py-1.5 text-sm sm:px-5">
        <p className="min-w-0 flex-1 leading-snug">
          {richSentence(tx('You are signed in as {name} {username}. Everything you do is recorded.'), {
            name: <strong className="font-semibold"><bdi>{info.target.name}</bdi></strong>,
            username: <span className="whitespace-nowrap" dir="ltr">(@{info.target.username})</span>,
          })}{' '}
          <span className="whitespace-nowrap font-semibold">{left}</span>
        </p>
        {/* Said once by a screen reader as the last minutes start (not on every tick). */}
        <span role="status" className="sr-only">{lastMinutes ? tx('Signed in as {name}: {left}.', { name: info.target.name, left }) : ''}</span>
        <button
          type="button"
          onClick={back}
          disabled={busy}
          className="min-h-9 flex-none rounded-lg border border-white/70 bg-white px-3 py-1 text-sm font-semibold text-[#b42318] transition-colors hover:bg-white/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-70 touch-wide:min-h-11"
        >
          {busy ? tx('Going back…') : tx('Back to my account')}
        </button>
      </div>
    </div>
  );
}

/**
 * After coming back to the administrator's own account (by the button or the hour running out), the page that
 * loads says so once.
 */
export function ImpersonationNotice() {
  const [text, setText] = useState<string | null>(() => {
    try {
      const t = sessionStorage.getItem(IMPERSONATION_NOTICE_KEY);
      if (t) sessionStorage.removeItem(IMPERSONATION_NOTICE_KEY);
      return t;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (!text) return;
    const t = setTimeout(() => setText(null), 8000);
    return () => clearTimeout(t);
  }, [text]);
  if (!text) return null;
  return (
    <div role="status" className="fixed inset-x-3 bottom-4 z-[60] mx-auto flex max-w-md items-start gap-3 rounded-xl bg-ink px-4 py-3 text-sm text-surface shadow-lift animate-fade-in sm:inset-x-auto sm:end-4">
      <span className="flex-1">{text}</span>
      <button type="button" onClick={() => setText(null)} aria-label={tx('Close the notice')} className="-m-1 grid h-8 w-8 flex-none place-items-center rounded-lg hover:bg-white/10">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
      </button>
    </div>
  );
}
