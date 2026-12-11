import { afterEach, describe, expect, it, vi } from 'vitest';
import { offlineMode } from './mode';

function mm(matches: boolean) {
  return vi.fn(() => ({ matches, addEventListener: () => {} }));
}

describe('offlineMode', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is installed when the display mode is standalone', () => {
    vi.stubGlobal('matchMedia', mm(true));
    window.matchMedia = mm(true) as unknown as typeof window.matchMedia;
    expect(offlineMode()).toBe('installed');
  });

  it('is tab in a normal browser tab', () => {
    window.matchMedia = mm(false) as unknown as typeof window.matchMedia;
    expect(offlineMode()).toBe('tab');
  });
});
