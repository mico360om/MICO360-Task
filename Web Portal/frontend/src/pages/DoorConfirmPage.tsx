import { useParams, Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { roomsApi } from '../api/rooms';
import { problemText } from '../components/company/company-admin';
import { Button } from '../components/ui/Button';
import { PageHeader } from '../components/ui/PageHeader';
import { msg, plural, t } from '../lib/i18n';
import { Phrase } from '../components/portal/Phrase';
import { doorMessage } from '../components/rooms/door/door-messages';
import type { DoorAction } from '../api/rooms';

const ACTION_WORDS: Partial<Record<DoorAction, string>> = { BOOK_NOW: msg('Book now'), CHECK_IN: msg('Check in'), END_EARLY: msg('End early'), EXTEND: msg('Extend') };

/**
 * 1.28 Meeting rooms stage 1b: the page a door screen's QR code opens on a signed-in phone — "Check in to Room 3 ·
 * HQ?" with Confirm. The action is done as the person signed in (the server checks they may).
 */
export function DoorConfirmPage() {
  const { token = '' } = useParams();
  const api = roomsApi(apiClient);
  const what = useQuery({ queryKey: ['door-request', token], queryFn: () => api.qr.describe(token), retry: false });
  const confirm = useMutation({ mutationFn: () => api.qr.confirm(token) });
  const d = what.data;
  const action = d ? (ACTION_WORDS[d.action] ? t(ACTION_WORDS[d.action]!) : d.actionWords) : '';
  const words = d ? (d.minutes ? plural(d.minutes, { one: '{action} ({count} minute)', other: '{action} ({count} minutes)' }, { action }) : action) : '';
  return (
    <div className="mx-auto w-full max-w-md">
      <PageHeader title={t('Confirm at the door')} />
      <section className="card card-pad space-y-4">
        {what.isLoading ? (
          <p className="text-sm text-ink-2">{t('Loading…')}</p>
        ) : what.isError || !d ? (
          <p role="alert" className="text-sm text-danger">
            {doorMessage(problemText(what.error, t('That code is no longer valid. Scan the door screen again.')))}
          </p>
        ) : confirm.isSuccess ? (
          <p role="status" className="rounded-lg bg-success-soft px-3 py-2 text-success">
            {doorMessage(confirm.data.message)}
          </p>
        ) : d.done ? (
          <p className="text-sm text-ink">{t('This was done already.')}</p>
        ) : d.expired ? (
          <p className="text-sm text-ink">{t('The code ran out. Tap the button on the door screen again.')}</p>
        ) : (
          <>
            <p className="text-lg text-ink">
              <Phrase text={t('{action} at {room}?')} parts={{ action: <span className="font-semibold">{words}</span>, room: <bdi className="font-semibold">{d.roomLabel}</bdi> }} />
            </p>
            {confirm.isError ? (
              <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                {doorMessage(problemText(confirm.error, t('That didn’t work. Please try again.')))}
              </p>
            ) : null}
            <Button onClick={() => confirm.mutate()} loading={confirm.isPending} className="w-full !min-h-12">
              {t('Confirm')}</Button>
          </>
        )}
        <Link to="/rooms" className="block text-sm font-medium text-brand hover:underline">
          {t('Go to Rooms')}</Link>
      </section>
    </div>
  );
}
