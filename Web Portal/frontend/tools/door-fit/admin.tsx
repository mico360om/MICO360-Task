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
import { FacilitiesPicker, FacilityChips } from '../../src/components/rooms/room-facilities';
import { setLanguage } from '../../src/lib/i18n';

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

/**
 * Facilities pass (16 Dec 2026), ?v=facilities: the room form's Facilities picker and the booking pages' chips
 * (Book a room, room details, Manage rooms, approvals). &lang=ar in Arabic, &theme=dark in the dark look.
 */
const OWNER_ROOM = ['LCD / TV screen', 'Projector', 'Conference phone', 'Whiteboard', 'Wi-Fi', 'Power sockets', 'Water'];
function Facilities() {
  const [value, setValue] = useState<string[]>([...OWNER_ROOM, 'Plant wall']);
  const [draft, setDraft] = useState('');
  return (
    <div className="mx-auto my-6 max-w-4xl space-y-6 rounded-2xl bg-surface p-6 shadow-lift">
      <FacilitiesPicker idBase="fac" value={value} onChange={setValue} draft={draft} onDraft={setDraft} />
      <div className="space-y-2 border-t border-line pt-4">
        <p className="text-sm font-semibold text-ink">Book a room / room details</p>
        <FacilityChips items={value} />
        <p className="text-sm font-semibold text-ink">Approvals card (four, then more)</p>
        <FacilityChips items={value} max={4} />
      </div>
    </div>
  );
}

function Picker() {
  const [value, setValue] = useState<string | null>('executive');
  return (
    <div className="mx-auto my-6 max-w-4xl rounded-2xl bg-surface p-6 shadow-lift">
      <DoorTemplateField value={value} onChange={setValue} brand={brand} />
    </div>
  );
}

const q = new URLSearchParams(location.search);
if (q.get('theme') === 'dark') document.documentElement.dataset.theme = 'dark';
else document.documentElement.dataset.theme = 'light';
const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
void setLanguage(q.get('lang') === 'ar' ? 'ar' : 'en').finally(() => createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={qc}>
    <MemoryRouter>
      <div className="min-h-screen bg-ground p-6">{v === 'facilities' ? <Facilities /> : v === 'picker' ? <Picker /> : <DoorScreensSettingsPage />}</div>
    </MemoryRouter>
  </QueryClientProvider>,
));
