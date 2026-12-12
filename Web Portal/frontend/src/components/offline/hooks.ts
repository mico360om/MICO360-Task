import { useEffect, useState } from 'react';

// Shared by the top bar's offline chip and the dashboard's "Offline ready" badge.

/** The browser says there is no connection (following it). */
export function useBrowserOffline(): boolean {
  const read = () => typeof navigator !== 'undefined' && navigator.onLine === false;
  const [offline, setOffline] = useState(read);
  useEffect(() => {
    const update = () => setOffline(read());
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return offline;
}

/** Re-render every minute ("10:42" becomes "11 Dec, 10:42" after midnight). */
export function useMinuteTick(): void {
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, []);
}
