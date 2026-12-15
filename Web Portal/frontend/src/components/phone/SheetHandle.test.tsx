import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import '../../test/pointer-events';
import { SheetHandle } from './SheetHandle';

function renderSheet() {
  const onClose = vi.fn();
  const { container } = render(
    <div role="dialog" aria-label="Sheet">
      <SheetHandle onClose={onClose} />
    </div>,
  );
  const handle = container.querySelector<HTMLElement>('[data-sheet-handle]')!;
  const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!;
  return { onClose, handle, dialog };
}
const drag = (el: HTMLElement, from: number, to: number, pointerType = 'touch') => {
  fireEvent.pointerDown(el, { clientY: from, pointerId: 1, pointerType });
  fireEvent.pointerMove(el, { clientY: to, pointerId: 1, pointerType });
  return () => fireEvent.pointerUp(el, { clientY: to, pointerId: 1, pointerType });
};

describe('SheetHandle: drag a bottom sheet down to close it (phone app)', () => {
  it('is hidden from screen readers (the sheet has a Close button)', () => {
    expect(renderSheet().handle).toHaveAttribute('aria-hidden', 'true');
  });

  it('the sheet follows the finger, and closes when let go past 80px', () => {
    const { handle, dialog, onClose } = renderSheet();
    const up = drag(handle, 100, 220);
    expect(dialog.style.transform).toBe('translateY(120px)');
    up();
    expect(onClose).toHaveBeenCalledOnce();
    expect(dialog.style.transform).toBe('');
  });

  it('a short drag springs back and keeps it open; dragging up does not move it', () => {
    const { handle, dialog, onClose } = renderSheet();
    drag(handle, 100, 150)();
    expect(onClose).not.toHaveBeenCalled();
    expect(dialog.style.transform).toBe('');
    drag(handle, 100, 40);
    expect(dialog.style.transform).toBe('');
  });

  it('a mouse does not drag it (the Close button and Escape are there)', () => {
    const { handle, onClose } = renderSheet();
    drag(handle, 100, 300, 'mouse')();
    expect(onClose).not.toHaveBeenCalled();
  });
});
