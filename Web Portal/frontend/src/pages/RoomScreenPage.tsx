import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { roomsApi, ROOMS_KEY } from '../api/rooms';
import { RoomScreenView } from '../components/rooms/RoomScreenView';
import { usePageName } from '../lib/page-meta';
import { t } from '../lib/i18n';

/**
 * Owner request (4 Dec 2026): /admin/rooms/:id/screen — Manage rooms → View tablet screen → "Open in new tab": the
 * same live, view-only screen on a page of its own (administrators, signed in; no device token, no app menu).
 */
export function RoomScreenPage() {
  const roomId = useParams().id ?? '';
  // The same query the view reads (shared cache): only for the room's name in the heading.
  const q = useQuery({ queryKey: [...ROOMS_KEY, 'door-preview', roomId], queryFn: () => roomsApi(apiClient).admin.doorPreview(roomId), enabled: !!roomId });
  const name = q.data?.room.name;
  usePageName(name ? t('Tablet screen — {name}', { name }) : t('Tablet screen'));
  return (
    <main className="flex h-[100dvh] flex-col gap-3 bg-ground p-3 sm:p-5" data-page="room-screen">
      <header className="flex flex-none flex-wrap items-center justify-between gap-2">
        <h1 dir="auto" className="min-w-0 truncate font-display text-xl font-bold text-ink">{name ? t('Tablet screen — {name}', { name }) : t('Tablet screen')}</h1>
        <Link to="/admin/rooms" className="text-sm font-semibold text-brand hover:underline">
          {t('← Manage rooms')}</Link>
      </header>
      <div className="min-h-0 flex-1">
        <RoomScreenView roomId={roomId} newTab={false} />
      </div>
    </main>
  );
}
