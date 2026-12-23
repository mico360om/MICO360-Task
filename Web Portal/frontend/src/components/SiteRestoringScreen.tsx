import { useEffect, useRef, useState } from 'react';
import { apiBaseUrl } from '../api/client';
import { useSiteRestoringStore } from '../stores/site-restoring-store';
import { t } from '../lib/i18n';

/** How often the screen asks the server whether the restore is over. */
const ASK_EVERY_MS = 3000;

interface Props {
  askEveryMs?: number;
  /** Loads the page again (the data under it was replaced, and everyone signs in again). */
  reload?: () => void;
}

/**
 * Backup and recovery (23 Dec 2026): "The site is being restored. Please wait a few minutes." over the whole page,
 * from the moment the server refuses a request because an administrator is restoring a backup. It asks the server
 * every few seconds; when the restore is over the page loads again. If the restore is stuck it says so.
 */
export function SiteRestoringScreen({ askEveryMs = ASK_EVERY_MS, reload = () => window.location.reload() }: Props) {
  const restoring = useSiteRestoringStore((s) => s.restoring);
  const [stuck, setStuck] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!restoring) return;
    boxRef.current?.focus();
    let over = false;
    const ask = async () => {
      try {
        const res = await fetch(`${apiBaseUrl}/restore-status`, { cache: 'no-store' });
        if (!res.ok) return; // the server is restarting: ask again
        const body = (await res.json()) as { data?: { restoring?: boolean; stuck?: boolean } };
        if (over || !body.data) return;
        if (body.data.restoring) setStuck(Boolean(body.data.stuck));
        else {
          over = true;
          reload();
        }
      } catch {
        // No answer yet: ask again.
      }
    };
    const timer = setInterval(() => void ask(), askEveryMs);
    void ask();
    return () => {
      over = true;
      clearInterval(timer);
    };
    // `reload` is the same function for the life of the screen.
  }, [restoring, askEveryMs]);

  if (!restoring) return null;
  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-ground p-6" data-site-restoring>
      <div ref={boxRef} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="site-restoring-title" aria-describedby="site-restoring-text" className="card card-pad w-full max-w-md text-center outline-none">
        <svg className={`mx-auto mb-4 ${stuck ? 'text-danger' : 'animate-spin text-brand motion-reduce:animate-none'}`} viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {stuck ? (
            <>
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7v6M12 16.5v.5" />
            </>
          ) : (
            <path d="M21 12a9 9 0 1 1-6.2-8.6" />
          )}
        </svg>
        <h1 id="site-restoring-title" className="font-display text-xl font-semibold text-ink">
          {stuck ? t('The restore needs help') : t('The site is being restored')}
        </h1>
        <p id="site-restoring-text" role="status" className="mt-2 text-sm text-ink-2">
          {stuck
            ? t('The restore did not finish, so the site stays paused to keep the data safe. Please tell an administrator. This page opens again by itself when it is fixed.')
            : t('Please wait a few minutes. This page opens again by itself when the site is back. You will need to sign in again.')}
        </p>
      </div>
    </div>
  );
}
