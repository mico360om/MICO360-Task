import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

/** What public/sw.js sends an open page when its notice is tapped, and the page's answer. */
export const OPEN_NOTICE = 'mico360-open-notice';
export const NOTICE_OPENED = 'mico360-notice-opened';

/**
 * 1.28 A tapped notice: the service worker asks this open page to go to the notice's page itself — a move
 * inside the app, not a reload, so unsaved work stays. Only a path on this site is followed; the answer
 * tells the worker it needn't reload the page.
 */
export function useNoticeOpen(): void {
  const navigate = useNavigate();
  useEffect(() => {
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
    if (!sw) return;
    const onMessage = (e: Event) => {
      const { data, ports } = e as MessageEvent;
      if (!data || data.type !== OPEN_NOTICE || typeof data.path !== 'string' || !/^\/(?![/\\])/.test(data.path)) return;
      navigate(data.path);
      ports?.[0]?.postMessage({ type: NOTICE_OPENED });
    };
    sw.addEventListener('message', onMessage);
    return () => sw.removeEventListener('message', onMessage);
  }, [navigate]);
}
