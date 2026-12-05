/**
 * 1.34.0 door design: the two admin places with no server — System Settings → Door screens (?v=settings) and the
 * room's Screen template picker (?v=picker). The answers are stubbed (demo rooms, the Northwind demo logo as the
 * company brand). For screenshots and a look in a browser only.
 */
import '../../src/index.css';
import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { DoorScreensSettingsPage } from '../../src/pages/DoorScreensSettingsPage';
import { DoorTemplateField } from '../../src/components/rooms/door/DoorTemplateField';
import { useAuthStore } from '../../src/stores/auth-store';

const v = new URLSearchParams(location.search).get('v') ?? 'settings';
const logoUrl = `${location.origin}/tools/door-fit/brand-logo.svg`;
const brand = { id: 'h1', name: 'Northwind Traders', logoUrl };
const overview = {
  default: 'split',
  templates: [],
  rooms: [
    { id: 'r1', name: 'Meeting Room 01', buildingName: 'Muscat HQ', doorTemplate: null, effective: 'split' },
    { id: 'r2', name: 'Boardroom', buildingName: 'Muscat HQ', doorTemplate: 'executive', effective: 'executive' },
    { id: 'r3', name: 'Huddle 2', buildingName: 'Sohar Office', doorTemplate: 'fullcolour', effective: 'fullcolour' },
  ],
};
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
window.fetch = (async (url: string) => {
  const path = new URL(String(url), location.origin).pathname.replace(/^\/api\/v1/, '');
  if (path === '/admin/door-templates') return json({ data: overview });
  if (path === '/me/companies') return json({ data: { companies: [{ ...brand, code: 'NW', timeZone: 'Asia/Muscat', weekStart: 0, workingHours: null }], primaryCompanyId: 'h1', siteCompanyCount: 1 } });
  return json({ data: [] });
}) as typeof fetch;
useAuthStore.getState().setSession({ user: { id: 'admin', email: 'admin@example.com', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });

function Picker() {
  const [value, setValue] = useState<string | null>('executive');
  return (
    <div className="mx-auto my-6 max-w-4xl rounded-2xl bg-surface p-6 shadow-lift">
      <DoorTemplateField value={value} onChange={setValue} brand={brand} />
    </div>
  );
}

const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={qc}>
    <MemoryRouter>
      <div className="min-h-screen bg-ground p-6">{v === 'picker' ? <Picker /> : <DoorScreensSettingsPage />}</div>
    </MemoryRouter>
  </QueryClientProvider>,
);
