import { vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuthStore } from '../stores/auth-store';
import { personPolicy } from './notify-policy';

/** The personal Settings page's server for tests: every card has its answer (each person's own). */
export type MySettingsRole = 'EMPLOYEE' | 'MANAGER' | 'ADMIN';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

export function mySettingsAnswers(role: MySettingsRole, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    '/notifications/preferences': { muted: [] },
    '/notifications/policy': personPolicy(),
    '/sms/me': { smsPhone: null, smsUrgent: false, kinds: { smsMeeting: true, smsApproval: true, smsUrgentOverdue: true, smsSystem: true, smsRule: true } },
    '/auth/two-step': { on: true, reason: null, trustedBrowsers: 1, thisBrowserTrustedUntil: null, codeBy: { smsShown: true, smsAllowed: false, choice: 'EMAIL', phone: null, hint: null } },
    '/management/access': { allowed: role !== 'EMPLOYEE', scope: null },
    '/integrations/microsoft': { available: true, connected: false, email: null, name: null, connectedAt: null, problem: null },
    '/config': { timeZone: 'Asia/Muscat', productName: '', companyName: '', serverTime: '', microsoftTeams: true },
    '/users/me/devices': [
      { id: 'd1', label: 'Chrome on Windows', kind: 'computer', fingerprint: false, ip: '10.0.0.1', firstSignedInAt: '2026-12-01T08:00:00.000Z', lastUsedAt: '2026-12-14T08:00:00.000Z', current: true },
      { id: 'd2', label: 'Phone app', kind: 'phone', fingerprint: false, ip: '10.0.0.2', firstSignedInAt: '2026-12-02T08:00:00.000Z', lastUsedAt: '2026-12-13T08:00:00.000Z', current: false },
    ],
    '/users/me/calendar-feed': { url: null },
    // My settings v2: the profile header's facts.
    '/users/me': { id: 'u1', email: 'ada@acme.test', username: 'ada', firstName: 'Ada', lastName: 'Lovelace', roles: [role], avatarUrl: null, jobTitle: 'Site engineer', companyName: 'Acme Projects', departmentName: null, profile: { missing: ['phone', 'photo', 'birthday'], total: 5, complete: false, guideDue: false, birthdayDeclined: false } },
    ...over,
  };
}

export function signInAs(role: MySettingsRole) {
  const user = { id: 'u1', email: 'ada@acme.test', username: 'ada', roles: [role] };
  useAuthStore.getState().setSession({ user, accessToken: 'at', refreshToken: 'rt' }, { remember: true });
}

/** fetch that answers GETs from `answers` (longest matching part wins) and records the rest. */
export function stubMySettingsFetch(answers: Record<string, unknown>) {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const parts = Object.keys(answers).sort((a, b) => b.length - a.length);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url).split('?')[0]!;
      const method = init?.method ?? 'GET';
      if (method !== 'GET') sent.push({ url: u, method, body: init?.body ? JSON.parse(String(init.body)) : null });
      const part = parts.find((p) => u.endsWith(p));
      if (part) return json({ data: answers[part] });
      return json({ data: [] });
    }),
  );
  return sent;
}

export function renderWithClient(node: ReactNode, entry = '/settings') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <QueryClientProvider client={qc}>{node}</QueryClientProvider>
    </MemoryRouter>,
  );
}
