import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useNoticeOpen } from './notice-open';

// 1.28 A tapped notice: the service worker asks an open staff page to go to the path itself, so the page
// moves inside the app (no reload) and unsaved work stays.
class FakeContainer extends EventTarget {}
let container: FakeContainer;

function Listener() {
  useNoticeOpen();
  return null;
}
function renderApp() {
  container = new FakeContainer();
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { serviceWorker: container }));
  return render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <Listener />
      <Routes>
        <Route path="/dashboard" element={<p>Dashboard page</p>} />
        <Route path="/my-tasks" element={<p>My Tasks page</p>} />
        <Route path="/notifications" element={<p>Notifications page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}
function send(data: unknown) {
  const reply = vi.fn();
  act(() => {
    container.dispatchEvent(Object.assign(new Event('message'), { data, ports: [{ postMessage: reply }] }));
  });
  return reply;
}
afterEach(() => vi.unstubAllGlobals());

describe('useNoticeOpen', () => {
  it('goes to the notice’s page inside the app and says so to the service worker', () => {
    renderApp();
    const reply = send({ type: 'mico360-open-notice', path: '/my-tasks?task=t1' });
    expect(screen.getByText('My Tasks page')).toBeInTheDocument();
    expect(reply).toHaveBeenCalledWith({ type: 'mico360-notice-opened' });
  });

  it('ignores other messages and anything that isn’t a path on this site', () => {
    renderApp();
    for (const data of [{ type: 'other', path: '/my-tasks' }, { type: 'mico360-open-notice', path: '//evil.example/' }, { type: 'mico360-open-notice', path: 'https://evil.example/' }, null]) {
      const reply = send(data);
      expect(reply).not.toHaveBeenCalled();
    }
    expect(screen.getByText('Dashboard page')).toBeInTheDocument();
  });
});
