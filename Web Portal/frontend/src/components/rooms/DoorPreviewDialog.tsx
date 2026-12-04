import { useEffect, useRef, useState, type ReactNode } from 'react';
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
        <TabletFrame>
          <DoorScreen status={preview.data} online readOnly />
        </TabletFrame>
      )}
    </RoomViewDialog>
  );
}

/** Door design (4 Dec): the preview draws the door at a landscape tablet's size (1280 × 800), scaled to fit. */
const TABLET = { width: 1280, height: 800 };
function TabletFrame({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0.5);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setScale(Math.max(0.2, el.clientWidth / TABLET.width));
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} className="relative w-full overflow-hidden rounded-xl border border-line" style={{ aspectRatio: `${TABLET.width} / ${TABLET.height}` }} data-door-preview>
      <div className="absolute left-0 top-0 origin-top-left" style={{ width: TABLET.width, height: TABLET.height, transform: `scale(${scale})` }}>
        {children}
      </div>
    </div>
  );
}
