import { cloneElement, useEffect, useId, useState, type MouseEvent, type ReactElement, type ReactNode } from 'react';
import { isOnlineOnlyRoute, isTabOfflineRoute, NEEDS_INTERNET, PAGE_NEEDS_INTERNET, tabOpenedOffline, useNeedsInternet } from '../../lib/offline/online-only';
import { Button } from '../ui/Button';
import { TOUCH_TALL } from '../../lib/touch';
import { t } from '../../lib/i18n';

type ChildProps = {
  onClick?: (e: MouseEvent<HTMLElement>) => void;
  className?: string;
  title?: string;
  'aria-describedby'?: string;
};

/**
 * Offline app (Task 15): an online-only button or link. In the installed app without a connection it is shown
 * unavailable — aria-disabled, dimmed, a "Needs internet" tooltip and description — and a press (or Enter in its
 * form) does nothing. It stays focusable, so the reason can be found with the keyboard. Otherwise: unchanged.
 * `when` adds a reason of the caller's own (e.g. only the parts of a form that need the server).
 */
export function NeedsInternet({ children, when = true }: { children: ReactElement<ChildProps>; when?: boolean }) {
  const offline = useNeedsInternet();
  const id = useId();
  if (!offline || !when) return children;
  const own = children.props;
  const block = (e: MouseEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <>
      {cloneElement(children, {
        onClick: block,
        title: t(NEEDS_INTERNET),
        'aria-disabled': 'true',
        'aria-describedby': [own['aria-describedby'], id].filter(Boolean).join(' '),
        'data-needs-internet': '',
        className: `${own.className ?? ''} cursor-not-allowed opacity-50`.trim(),
      } as Partial<ChildProps>)}
      <span id={id} hidden>
        {t(NEEDS_INTERNET)}
      </span>
    </>
  );
}

/**
 * A whole online-only part of a page (e.g. the Final MOM section): in the installed app offline its controls are
 * disabled together (a disabled fieldset) under a "Needs internet" note, with the same tooltip. Otherwise unchanged.
 */
export function NeedsInternetArea({ children, when = true }: { children: ReactNode; when?: boolean }) {
  const offline = useNeedsInternet();
  if (!offline || !when) return <>{children}</>;
  return (
    <fieldset disabled title={t(NEEDS_INTERNET)} data-needs-internet-area className="m-0 min-w-0 border-0 p-0">
      <p data-needs-internet className="mb-2 inline-flex items-center gap-1.5 rounded-md bg-ground px-2 py-1 text-xs font-medium text-ink-2">
        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M3 3l18 18M8.5 8.6A5 5 0 0 0 7 12.1 4 4 0 0 0 7.5 20H17" />
        </svg>
        {t(NEEDS_INTERNET)}
      </p>
      {children}
    </fieldset>
  );
}

/** The card an online-only page shows in the installed app offline (it opens again by itself once back online). */
export function NeedsInternetCard() {
  return (
    <section data-needs-internet-page className="card card-pad mx-auto mt-6 flex max-w-md flex-col items-center gap-3 text-center">
      <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-ink-2">
        <path d="M3 3l18 18M8.5 8.6A5 5 0 0 0 7 12.1 4 4 0 0 0 7.5 20H17m3.2-1.6A3.5 3.5 0 0 0 18 12a6 6 0 0 0-7.7-5.7" />
      </svg>
      <p role="status" className="text-sm text-ink-2">
        {t(PAGE_NEEDS_INTERNET)}
      </p>
    </section>
  );
}

/**
 * Task 16 (design §2): the worker opens the app shell with no internet in a normal tab too (it can't tell a tab from
 * the installed app). A tab keeps no offline copy, so a tab that opened offline shows the full-page card — except an
 * inspection or a door screen, which keep their own copy as before — and the page opens by itself once back online.
 * A tab that opened online is unchanged, whatever happens later; the installed app is never stopped here.
 */
export function TabOfflineGate({ path, children }: { path: string; children: ReactNode }) {
  const [openedOffline, setOpenedOffline] = useState(tabOpenedOffline);
  useEffect(() => {
    if (!openedOffline) return;
    const back = () => setOpenedOffline(false);
    window.addEventListener('online', back);
    return () => window.removeEventListener('online', back);
  }, [openedOffline]);
  if (!openedOffline || isTabOfflineRoute(path)) return <>{children}</>;
  // Fix round 1 (M8): "Try again" opens the page anyway (the browser's online flag can lag behind a working connection).
  return (
    <div className="px-4">
      <NeedsInternetCard />
      <div className="mt-3 flex justify-center">
        <Button variant="secondary" onClick={() => setOpenedOffline(false)} className={TOUCH_TALL}>
          {t('Try again')}</Button>
      </div>
    </div>
  );
}

/** Around the routed page: an online-only page (lib/offline/online-only ONLINE_ONLY_ROUTES) shows the card offline. */
export function OnlineOnlyGate({ path, children }: { path: string; children: ReactNode }) {
  const offline = useNeedsInternet();
  return offline && isOnlineOnlyRoute(path) ? <NeedsInternetCard /> : <>{children}</>;
}
