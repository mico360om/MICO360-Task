import { createRoot } from 'react-dom/client';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { t } from './i18n';
import { EarlierTaskList, earlierOf, type EarlierList } from './earlier-tasks';

/**
 * Task dependencies (18 Dec 2026, warn only): "Earlier tasks aren't finished yet" — Start anyway / Cancel.
 *
 * Loaded only when the server answers a start with EARLIER_TASKS_NOT_FINISHED (api/tasks.ts imports it then), so
 * none of it is in the main script. It draws in a small React root of its own at the end of <body> (the dialog
 * needs nothing from the page's providers), and answers true for Start anyway, false for Cancel / Escape.
 */

function StartEarlyDialog({ earlier, many, onDone }: { earlier: EarlierList; many: boolean; onDone: (start: boolean) => void }) {
  return (
    <ConfirmDialog
      title={t('Earlier tasks aren’t finished yet')}
      confirmLabel={t('Start anyway')}
      keepLabel={t('Cancel')}
      tone="primary"
      onConfirm={() => onDone(true)}
      onClose={() => onDone(false)}
    >
      <p>{many ? t('Some of these tasks wait on earlier tasks that aren’t finished:') : t('This task waits on earlier tasks that aren’t finished:')}</p>
      <EarlierTaskList earlier={earlier} />
      <p className="mt-3">{t('You can start anyway: it is noted in the task’s activity.')}</p>
    </ConfirmDialog>
  );
}

/** Ask the person. True: Start anyway; false: Cancel. `many`: a bulk change (one combined warning). */
export function confirmStart(details: unknown, many = false): Promise<boolean> {
  const host = document.createElement('div');
  host.setAttribute('data-start-early', '');
  document.body.appendChild(host);
  const root = createRoot(host);
  return new Promise((resolve) => {
    let answered = false;
    const done = (start: boolean) => {
      if (answered) return;
      answered = true;
      resolve(start);
      // Not while React is handling the click that answered.
      setTimeout(() => {
        root.unmount();
        host.remove();
      }, 0);
    };
    root.render(<StartEarlyDialog earlier={earlierOf(details)} many={many} onDone={done} />);
  });
}
