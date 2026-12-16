import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import type { DoorOrientation } from './door-kit';
import type { DoorScreenProps } from '../DoorScreen';
import { t } from '../../../lib/i18n';

/**
 * Door screen templates (Dec 2026): the door screen loads on its own (the templates are a separate download, fetched
 * only by the door page, a preview or Settings → Door screens).
 */
const DoorScreenChunk = lazy(() => import('../DoorScreen'));
export function LazyDoorScreen(props: DoorScreenProps) {
  return (
    <Suspense fallback={<div className="grid h-full w-full place-items-center bg-ground text-sm text-ink-2">{t('Loading the door screen…')}</div>}>
      <DoorScreenChunk {...props} />
    </Suspense>
  );
}

/** A tablet's screen (1280 × 800 landscape, 800 × 1280 portrait), drawn at full size and scaled to fit its box. */
export const TABLET_SIZES: Record<DoorOrientation, { width: number; height: number }> = { landscape: { width: 1280, height: 800 }, portrait: { width: 800, height: 1280 } };

export function TabletFrame({ children, orientation = 'landscape', className = '', label }: { children: ReactNode; orientation?: DoorOrientation; className?: string; label?: string }) {
  const size = TABLET_SIZES[orientation];
  const box = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0.5);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setScale(Math.max(0.08, el.clientWidth / size.width));
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [size.width]);
  return (
    <div ref={box} className={`relative w-full overflow-clip rounded-xl border border-line bg-ground ${className}`} style={{ aspectRatio: `${size.width} / ${size.height}` }} data-door-preview={orientation} aria-label={label} role={label ? 'img' : undefined}>
      <div className="absolute left-0 top-0 origin-top-left" style={{ width: size.width, height: size.height, transform: `scale(${scale})` }} aria-hidden={label ? true : undefined}>
        {children}
      </div>
    </div>
  );
}
