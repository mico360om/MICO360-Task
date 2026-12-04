import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { DoorRoot, PairForm } from './DoorPage';

// Owner rule (4 Dec 2026): a door screen fits the whole screen with no scrollbars at any size — while a door page is
// shown the page itself never scrolls (html, body, #root: overflow hidden, one window tall); it goes back after.
describe('the door page never scrolls', () => {
  it('html, body and #root are locked while a door page is shown, and given back after', () => {
    const root = document.createElement('div');
    root.id = 'root';
    document.body.appendChild(root);
    document.body.style.overflow = 'auto';
    const { unmount, container } = render(<DoorRoot>screen</DoorRoot>, { container: root });
    for (const el of [document.documentElement, document.body, root]) {
      expect(el.style.overflow).toBe('hidden');
      expect(el.style.height).toBe('100dvh');
    }
    expect(container.querySelector('main[data-door-root]')!.className).toContain('overflow-hidden');
    unmount();
    expect(document.body.style.overflow).toBe('auto');
    expect(document.documentElement.style.overflow).toBe('');
    root.remove();
  });

  it('the pairing screen ("rooms off": a turned-off screen) is in the same locked box', () => {
    const { container } = render(<PairForm onPaired={() => {}} />);
    expect(container.querySelector('main[data-door-root]')).toBeTruthy();
    expect(document.body.style.overflow).toBe('hidden');
  });
});
