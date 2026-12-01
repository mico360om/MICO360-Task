import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useRememberedHeight } from './useRememberedHeight';

// 1.25.3 (the Error log's Dashboard "page jumped around"): a box whose content height is only known once its data
// comes keeps, while loading, the height it had last time on this device — so what is below it doesn't jump.
function Box({ storeKey, ready, contentHeight }: { storeKey: string | null; ready: boolean; contentHeight: number }) {
  const { ref, style } = useRememberedHeight(storeKey, ready);
  return (
    <div data-testid="box" ref={ref} style={style}>
      <div style={{ height: contentHeight }}>{ready ? 'content' : 'loading'}</div>
    </div>
  );
}

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('useRememberedHeight', () => {
  it('reserves the height remembered last time while loading', () => {
    localStorage.setItem('mico360.h.prio.u1', '434');
    render(<Box storeKey="mico360.h.prio.u1" ready={false} contentHeight={184} />);
    expect(screen.getByTestId('box').style.minHeight).toBe('434px');
  });

  it('nothing remembered: no reserved height', () => {
    render(<Box storeKey="mico360.h.prio.u1" ready={false} contentHeight={184} />);
    expect(screen.getByTestId('box').style.minHeight).toBe('');
  });

  it('once ready: no reserved height, and the real height is remembered for next time', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(512);
    localStorage.setItem('mico360.h.prio.u1', '434');
    render(<Box storeKey="mico360.h.prio.u1" ready contentHeight={512} />);
    expect(screen.getByTestId('box').style.minHeight).toBe('');
    expect(localStorage.getItem('mico360.h.prio.u1')).toBe('512');
  });

  it('a zero height (hidden, not laid out) or an absurd one is never remembered', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(0);
    render(<Box storeKey="k0" ready contentHeight={0} />);
    expect(localStorage.getItem('k0')).toBeNull();
    localStorage.setItem('k1', '999999');
    render(<Box storeKey="k1" ready={false} contentHeight={10} />);
    expect(screen.getAllByTestId('box')[1]!.style.minHeight).toBe('');
  });

  it('no key (nobody signed in): does nothing', () => {
    render(<Box storeKey={null} ready={false} contentHeight={10} />);
    expect(screen.getByTestId('box').style.minHeight).toBe('');
  });
});
