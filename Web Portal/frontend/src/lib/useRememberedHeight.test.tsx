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

// 15 Dec 2026 (live Error log: "The page jumped around" on My Tasks): the boxes above the list (To approve, Checklist
// items for me) are there for some people and not for others, and come with their own answers. A box that is empty
// once ready remembers that (0), so next time nothing is reserved (it never holds a gap for good) — and the page knows
// it is known on this device (`known`), so a first visit can wait for it instead.
function Slot({ storeKey, ready, height }: { storeKey: string; ready: boolean; height: number }) {
  const { ref, style } = useRememberedHeight(storeKey, ready, { emptyForgets: true });
  return (
    <div data-testid="slot" ref={ref} style={style}>
      <div style={{ height }} />
    </div>
  );
}

describe('useRememberedHeight: a box that may be empty', () => {
  it('empty once ready: remembers it as nothing (no room held next time)', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(0);
    localStorage.setItem('mico360.h.top.u1', '240');
    render(<Slot storeKey="mico360.h.top.u1" ready height={0} />);
    expect(localStorage.getItem('mico360.h.top.u1')).toBe('0');
  });

  it('says whether this device knows the box’s height (a first visit doesn’t)', () => {
    function Known({ k }: { k: string }) {
      const { known } = useRememberedHeight(k, false, { emptyForgets: true });
      return <p>{known ? 'known' : 'unknown'}</p>;
    }
    localStorage.setItem('a', '0');
    localStorage.setItem('b', '120');
    render(<><Known k="a" /><Known k="b" /><Known k="c" /></>);
    expect(screen.getAllByText(/known/).map((e) => e.textContent)).toEqual(['known', 'known', 'unknown']);
  });

  it('…but while loading it still holds what it had last time', () => {
    localStorage.setItem('mico360.h.top.u1', '240');
    render(<Slot storeKey="mico360.h.top.u1" ready={false} height={0} />);
    expect(screen.getByTestId('slot').style.minHeight).toBe('240px');
    expect(localStorage.getItem('mico360.h.top.u1')).toBe('240');
  });
});
