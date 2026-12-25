import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useInstallApp } from '../../lib/install-app';
import { pageIsFree } from '../../lib/page-free';
import { Button } from '../ui/Button';
import { t } from '../../lib/i18n';

/** Drawn 44px tall on any touch screen (a phone's buttons are otherwise drawn small, with a bigger target). */
const TOUCH = '[@media(pointer:coarse)]:!min-h-11';
/** The page is quiet this long before the prompt comes back. */
const QUIET_MS = 1500;

/**
 * "Install MICO360 Tasks" (owner, 25 Dec 2026): a small card in the bottom corner — on a phone across the foot of the
 * screen, above the tab bar — with Install Now, Remind Me Later and Dismiss. Not a window: it takes no focus and holds
 * none; screen readers hear it politely, and it is the last thing on the page for Tab. Escape is Remind Me Later. It
 * steps aside (hidden) while anything else is open or a field is in use. When it comes up is InstallPromptHost's.
 */
export function InstallPrompt({ allowed }: { allowed: boolean }) {
  const { offer, steps, install, later, dismiss } = useInstallApp();
  const titleId = useId();
  const card = useRef<HTMLElement>(null);
  const [free, setFree] = useState(false);
  // Hidden while the keyboard was in it: it gets it back, if nothing else took it.
  const hadFocus = useRef(false);

  useEffect(() => {
    let frame = 0;
    let quiet = 0;
    const look = () => {
      frame = 0;
      if (allowed && pageIsFree()) {
        if (!quiet) quiet = window.setTimeout(() => setFree(true), QUIET_MS);
        return;
      }
      window.clearTimeout(quiet);
      quiet = 0;
      if (card.current?.contains(document.activeElement)) hadFocus.current = true;
      setFree(false);
    };
    const soon = () => (frame ||= window.requestAnimationFrame(look));
    // At once the first time: the host just found the page free.
    if (allowed && pageIsFree()) setFree(true);
    look();
    const changes = new MutationObserver(soon);
    changes.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-expanded', 'role'] });
    const events = ['focusin', 'focusout', 'visibilitychange'] as const;
    for (const e of events) document.addEventListener(e, soon);
    window.addEventListener('online', soon);
    window.addEventListener('offline', soon);
    return () => {
      changes.disconnect();
      window.cancelAnimationFrame(frame);
      window.clearTimeout(quiet);
      for (const e of events) document.removeEventListener(e, soon);
      window.removeEventListener('online', soon);
      window.removeEventListener('offline', soon);
    };
  }, [allowed]);

  useEffect(() => {
    if (!free) return;
    if (hadFocus.current && (!document.activeElement || document.activeElement === document.body)) card.current?.querySelector('button')?.focus();
    hadFocus.current = false;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && pageIsFree()) later();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [free, later]);

  // A phone's floating New task moves up by the card's height, so both can be reached.
  useLayoutEffect(() => {
    const root = document.documentElement;
    const el = card.current;
    if (!free || !el) return;
    const measure = () => root.style.setProperty('--install-prompt-room', `${el.offsetHeight + 8}px`);
    measure();
    const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    sizes?.observe(el);
    return () => {
      sizes?.disconnect();
      root.style.removeProperty('--install-prompt-room');
    };
  }, [free]);

  const line =
    steps === 'in-app'
      ? t('Open this page in your browser first, then install it like any app.')
      : steps?.startsWith('ios')
        ? t('Add it to your Home Screen and open it like any app.')
        : t('Open it from your home screen or desktop like any app, in its own window.');

  return (
    // Under the top bar's lists and every window (z-30 and up), above the page.
    <div aria-live="polite" data-install-prompt className="pointer-events-none fixed inset-x-2 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-[29] md:inset-x-auto md:bottom-4 md:end-4 md:w-[26rem] print:hidden">
      <section ref={card} hidden={!free} aria-labelledby={titleId} className="pointer-events-auto rounded-2xl border border-line bg-surface p-4 text-ink shadow-lift animate-fade-in-up">
        <div className="flex items-start gap-3">
          <img src="/icons/icon-192.png" alt="" width={48} height={48} className="h-12 w-12 flex-none rounded-xl border border-line bg-white" />
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-base font-semibold text-ink">
              {t('Install MICO360 Tasks')}</h2>
            <p className="mt-0.5 text-sm text-ink-2">{line}</p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            className={TOUCH}
            onClick={() => {
              // Whether the steps are then followed can't be seen from here: asked again in a week, not before.
              if (offer === 'steps') later();
              // The browser's install window must open within the click: install() asks for it at once.
              void install();
            }}
          >
            {t('Install Now')}</Button>
          <Button size="sm" variant="secondary" onClick={later} className={TOUCH}>
            {t('Remind Me Later')}</Button>
          <Button size="sm" variant="ghost" onClick={dismiss} className={TOUCH}>
            {t('Dismiss')}</Button>
        </div>
      </section>
    </div>
  );
}
