import { describe, it, expect, afterEach, vi } from 'vitest';
import { pageIsFree } from './page-free';

const page = (html: string) => {
  document.body.innerHTML = html;
  return pageIsFree();
};
afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('is this a quiet moment for the install prompt?', () => {
  it('an ordinary page, with the phone’s tab bar, empty notice places and the prompt itself', () => {
    expect(page('<main><button>Save</button></main><nav class="fixed bottom-0" data-bottom-tabs>x</nav><div class="fixed bottom-2" aria-live="polite"></div><div class="fixed" data-install-prompt><section>x</section></div>')).toBe(true);
  });
  it('not while a window or a menu is open', () => {
    expect(page('<div role="dialog">x</div>')).toBe(false);
    expect(page('<button aria-haspopup="menu" aria-expanded="true">Account</button>')).toBe(false);
    expect(page('<button aria-expanded="true">A section of the page</button>')).toBe(true);
    expect(page('<div role="dialog" style="display:none">x</div>')).toBe(true);
  });
  it('not while a notice or a bar at the foot of the page shows', () => {
    expect(page('<div class="pointer-events-none fixed inset-x-0 bottom-6"><p role="status">Archived</p></div>')).toBe(false);
    expect(page('<div class="sticky bottom-0 z-20"><button>Send</button></div>')).toBe(false);
    expect(page('<div class="sticky top-0"><button>Send</button></div>')).toBe(true);
  });
  it('not while a field is in use, offline, or out of sight', () => {
    page('<input id="f"><button id="b">x</button>');
    document.getElementById('f')!.focus();
    expect(pageIsFree()).toBe(false);
    document.getElementById('b')!.focus();
    expect(pageIsFree()).toBe(true);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(pageIsFree()).toBe(false);
    vi.restoreAllMocks();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    expect(pageIsFree()).toBe(false);
  });
});
