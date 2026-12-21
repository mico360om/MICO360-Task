import { useEffect, useRef, useState } from 'react';
import { t } from '../../../lib/i18n';
import { NeedsInternet } from '../../offline/NeedsInternet';
import { Button } from '../../ui/Button';

/** "Print": the same PDF as Download, opened in the browser's print window (in a new tab where it can't print a page inside a page). */
export function PrintPdfButton({ make, onProblem }: { make: () => Promise<Blob>; onProblem: (err: unknown) => void }) {
  const [busy, setBusy] = useState(false);
  const clean = useRef<() => void>(() => undefined);
  useEffect(() => () => clean.current(), []);
  async function print() {
    if (busy) return;
    setBusy(true);
    try {
      const url = URL.createObjectURL(await make());
      clean.current();
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;width:0;height:0;border:0;inset-inline-end:0;bottom:0';
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      frame.dataset.printFrame = '';
      clean.current = () => {
        frame.remove();
        URL.revokeObjectURL(url);
      };
      frame.onload = () => {
        try {
          frame.contentWindow!.focus();
          frame.contentWindow!.print();
        } catch {
          window.open(url, '_blank', 'noopener');
        }
        setBusy(false);
      };
      frame.src = url;
      document.body.appendChild(frame);
    } catch (err) {
      onProblem(err);
      setBusy(false);
    }
  }
  return (
    <NeedsInternet>
      <Button variant="secondary" onClick={() => void print()} loading={busy} data-print-pdf>{t('Print')}</Button>
    </NeedsInternet>
  );
}
