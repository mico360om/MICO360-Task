import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { roomsApi, ROOMS_KEY, type AdminRoom } from '../../api/rooms';
import { LoadError } from '../ui/LoadError';
import { RoomViewDialog } from './RoomViewDialog';
import { LazyDoorScreen, TabletFrame } from './door/DoorPreviewFrame';
import { templateLabel } from './door/door-templates';
import type { DoorOrientation } from './door/door-kit';

/**
 * 1.28 stage 1b: Admin › Manage rooms → Door screen preview — the screen the room's door shows now (read-only), in the
 * template it uses (door screen templates, Dec 2026: its own, else the site default), landscape or portrait.
 */
export function DoorPreviewDialog({ room, onClose }: { room: AdminRoom; onClose: () => void }) {
  const preview = useQuery({ queryKey: [...ROOMS_KEY, 'door-preview', room.id], queryFn: () => roomsApi(apiClient).admin.doorPreview(room.id), refetchInterval: 30_000 });
  const [orientation, setOrientation] = useState<DoorOrientation>('landscape');
  return (
    <RoomViewDialog title={`Door screen — ${room.name}`} size="wide" onClose={onClose}>
      {preview.isError ? (
        <LoadError what="the door screen" onRetry={() => void preview.refetch()} />
      ) : !preview.data ? (
        <p className="text-sm text-ink-2">Loading…</p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-ink-2">
              Template: <span className="font-semibold text-ink" data-preview-template>{templateLabel(preview.data.template)}</span>
            </p>
            <OrientationToggle value={orientation} onChange={setOrientation} />
          </div>
          <div className={orientation === 'portrait' ? 'mx-auto max-w-[22rem]' : ''}>
            <TabletFrame orientation={orientation}>
              <LazyDoorScreen status={preview.data} online readOnly orientation={orientation} />
            </TabletFrame>
          </div>
        </div>
      )}
    </RoomViewDialog>
  );
}

/** Landscape | Portrait (a two-button switch). */
export function OrientationToggle({ value, onChange }: { value: DoorOrientation; onChange: (v: DoorOrientation) => void }) {
  return (
    <div role="group" aria-label="Screen orientation" className="inline-flex rounded-lg border border-line bg-surface p-0.5">
      {(['landscape', 'portrait'] as const).map((o) => (
        <button
          key={o}
          type="button"
          aria-pressed={value === o}
          onClick={() => onChange(o)}
          className={`min-h-9 rounded-md px-3 text-sm font-semibold capitalize transition-colors [@media(pointer:coarse)]:min-h-11 ${value === o ? 'bg-brand text-white' : 'text-ink-2 hover:text-ink'}`}
        >
          {o}
        </button>
      ))}
    </div>
  );
}
