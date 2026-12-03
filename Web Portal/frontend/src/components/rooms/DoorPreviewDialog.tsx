import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { roomsApi, ROOMS_KEY, type AdminRoom } from '../../api/rooms';
import { LoadError } from '../ui/LoadError';
import { DoorScreen } from './DoorScreen';
import { RoomViewDialog } from './RoomViewDialog';

/** 1.28 stage 1b: Admin › Manage rooms → Door screen preview — the screen the room's door shows now (read-only). */
export function DoorPreviewDialog({ room, onClose }: { room: AdminRoom; onClose: () => void }) {
  const preview = useQuery({ queryKey: [...ROOMS_KEY, 'door-preview', room.id], queryFn: () => roomsApi(apiClient).admin.doorPreview(room.id), refetchInterval: 30_000 });
  return (
    <RoomViewDialog title={`Door screen — ${room.name}`} size="wide" onClose={onClose}>
      {preview.isError ? (
        <LoadError what="the door screen" onRetry={() => void preview.refetch()} />
      ) : !preview.data ? (
        <p className="text-sm text-ink-2">Loading…</p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-line" style={{ aspectRatio: '16 / 10' }}>
          <DoorScreen status={preview.data} online readOnly />
        </div>
      )}
    </RoomViewDialog>
  );
}
