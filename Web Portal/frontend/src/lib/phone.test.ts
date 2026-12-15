import { describe, it, expect, afterEach, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { PHONE_MEDIA, isPhone, myTasksDue, useIsPhone } from './phone';
import { windowWidth } from '../test/window-width';

afterEach(() => vi.unstubAllGlobals());

describe('phone layout (owner 15 Dec 2026: a real app on a phone)', () => {
  it('is the width under Tailwind’s md (48em), the same as the `phone:` variant', () => {
    expect(PHONE_MEDIA).toBe('(max-width: 47.9375em)');
  });

  it('a phone is up to 767px; a tablet from 768px is not', () => {
    windowWidth(390);
    expect(isPhone()).toBe(true);
    windowWidth(767);
    expect(isPhone()).toBe(true);
    windowWidth(768);
    expect(isPhone()).toBe(false);
  });

  it('without matchMedia (an old browser, a test) it is not a phone: the full layout stays', () => {
    vi.stubGlobal('matchMedia', undefined);
    expect(isPhone()).toBe(false);
    const { result } = renderHook(() => useIsPhone());
    expect(result.current).toBe(false);
  });

  it('useIsPhone answers for the window it is in', () => {
    windowWidth(412);
    expect(renderHook(() => useIsPhone()).result.current).toBe(true);
    windowWidth(1280);
    expect(renderHook(() => useIsPhone()).result.current).toBe(false);
  });

  it('the My Tasks tab counts what is due: overdue and today (none: no badge)', () => {
    expect(myTasksDue({ overdue: 11, today: 4 })).toBe(15);
    expect(myTasksDue({ overdue: 0, today: 0 })).toBe(0);
    expect(myTasksDue(undefined)).toBe(0);
  });
});
