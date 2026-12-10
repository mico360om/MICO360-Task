import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render } from '@testing-library/react';
import { useRef } from 'react';
import { useFrameOffset } from './useFrameOffset';

// Owner, 10 Dec 2026 ("make sure the chat is working properly"): a notice that appears above the
// page after it opened (two-step off, database busy, an archived-company notice…) pushed the chat
// 50px below the window and the page scrolled — the chat's top was measured only at first and on resize.
describe('useFrameOffset', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('measures again when something above the page changes height (a notice appears)', () => {
    const observers: Array<() => void> = [];
    vi.stubGlobal('ResizeObserver', class {
      cb: () => void;
      constructor(cb: () => void) { this.cb = cb; observers.push(() => this.cb()); }
      observe() {}
      disconnect() {}
    });
    let top = 96;
    const seen: Array<number | null> = [];
    function Probe() {
      const ref = useRef<HTMLDivElement>(null);
      seen.push(useFrameOffset(ref));
      return <div ref={(el) => { (ref as { current: HTMLDivElement | null }).current = el; if (el) el.getBoundingClientRect = () => ({ top } as DOMRect); }} />;
    }
    render(<Probe />);
    expect(seen.at(-1)).toBe(96);
    top = 146; // a 50px notice appeared above
    act(() => observers.forEach((fire) => fire()));
    expect(seen.at(-1)).toBe(146);
  });
});
