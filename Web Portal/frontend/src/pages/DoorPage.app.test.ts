import { afterEach, describe, it, expect, vi } from 'vitest';
import { doorAppVersion, tellAppUnpaired } from './DoorPage';

// Door screen templates (Dec 2026): inside the Room Display App's WebView the page says the app's version in its
// heartbeat and tells the app at once when the screen is unpaired.
afterEach(() => {
  delete window.MICO360_DOOR_APP;
  delete window.ReactNativeWebView;
});

describe('the door page inside the Room Display App', () => {
  it('the heartbeat version: the app’s, else "web"', () => {
    expect(doorAppVersion()).toBe('web');
    window.MICO360_DOOR_APP = { version: '1.31.0', platform: 'android' };
    expect(doorAppVersion()).toBe('1.31.0');
  });

  it('unpaired: posts mico-door:unpaired to the app (nothing outside it)', () => {
    expect(() => tellAppUnpaired()).not.toThrow();
    const postMessage = vi.fn();
    window.ReactNativeWebView = { postMessage };
    tellAppUnpaired();
    expect(postMessage).toHaveBeenCalledWith(JSON.stringify({ type: 'mico-door:unpaired' }));
  });
});
