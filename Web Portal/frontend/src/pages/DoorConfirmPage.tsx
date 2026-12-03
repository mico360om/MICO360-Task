import { useParams, Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { roomsApi } from '../api/rooms';
import { problemText } from '../components/company/company-admin';
import { Button } from '../components/ui/Button';
import { PageHeader } from '../components/ui/PageHeader';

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
  const words = d ? `${d.actionWords}${d.minutes ? ` (${d.minutes} minutes)` : ''}` : '';
  return (
    <div className="mx-auto w-full max-w-md">
      <PageHeader title="Confirm at the door" />
      <section className="card card-pad space-y-4">
        {what.isLoading ? (
          <p className="text-sm text-ink-2">Loading…</p>
        ) : what.isError || !d ? (
          <p role="alert" className="text-sm text-danger">
            {problemText(what.error, 'That code is no longer valid. Scan the door screen again.')}
          </p>
        ) : confirm.isSuccess ? (
          <p role="status" className="rounded-lg bg-success-soft px-3 py-2 text-success">
            {confirm.data.message}
          </p>
        ) : d.done ? (
          <p className="text-sm text-ink">This was done already.</p>
        ) : d.expired ? (
          <p className="text-sm text-ink">The code ran out. Tap the button on the door screen again.</p>
        ) : (
          <>
            <p className="text-lg text-ink">
              <span className="font-semibold">{words}</span> at <span className="font-semibold">{d.roomLabel}</span>?
            </p>
            {confirm.isError ? (
              <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                {problemText(confirm.error, 'That didn’t work. Please try again.')}
              </p>
            ) : null}
            <Button onClick={() => confirm.mutate()} loading={confirm.isPending} className="w-full !min-h-12">
              Confirm
            </Button>
          </>
        )}
        <Link to="/rooms" className="block text-sm font-medium text-brand hover:underline">
          Go to Rooms
        </Link>
      </section>
    </div>
  );
}
