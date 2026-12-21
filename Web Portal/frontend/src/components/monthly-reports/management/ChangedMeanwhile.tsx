import { useState } from 'react';
import { t } from '../../../lib/i18n';
import { Button } from '../../ui/Button';

/**
 * A save refused because somebody changed the report after this text was opened: what was typed stays, to be copied,
 * and can't be saved over theirs. The only way on is the newest text.
 */
export function ChangedMeanwhile({ onLoad }: { onLoad: () => Promise<void> }) {
  const [loading, setLoading] = useState(false);
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger" data-changed-meanwhile>
      <span className="min-w-0 flex-1 basis-60">{t('Somebody changed this report while you were writing, so your text was not saved. Copy what you need, then load the newest text and add it there.')}</span>
      <Button type="button" variant="secondary" loading={loading} onClick={() => { setLoading(true); void onLoad().finally(() => setLoading(false)); }}>{t('Load the newest text')}</Button>
    </div>
  );
}
