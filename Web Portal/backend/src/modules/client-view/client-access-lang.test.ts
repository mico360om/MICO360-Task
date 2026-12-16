import { describe, it, expect } from 'vitest';
import { createClientAccessService, type ClientMailer } from './client-access-service';
import { createMemoryClientShareStore } from './client-share-store';
import { createMemoryClientViewSource } from './memory-client-view-source';
import type { Lang } from '../../lib/i18n-core';

// Arabic version (Dec 2026): a client-view invitation and its sign-in code go in the language of the person at the
// address (an account's language; anyone else English) — `locale` on the email's options; English as before.
function setup(langOfEmail?: (email: string) => Promise<Lang>) {
  const clock = Date.parse('2026-10-26T08:00:00Z');
  const source = createMemoryClientViewSource();
  source.addProject('p1', { name: 'Rig 7 Inspection', code: 'RIG', number: null, clientName: null, status: 'ACTIVE', color: '#1E6B8B', icon: null, imageUrl: null, startDate: null, targetDate: null });
  const sent: { kind: string; sharedBy?: string; opts: unknown }[] = [];
  const mailer: ClientMailer = {
    isConfigured: () => true,
    async sendClientInvitation(_email, params, opts) {
      sent.push({ kind: 'invite', sharedBy: params.sharedByName, opts });
      return 'sent';
    },
    async sendClientCode(_email, _params, opts) {
      sent.push({ kind: 'code', opts });
    },
  };
  const pending: Promise<void>[] = [];
  const svc = createClientAccessService({
    store: createMemoryClientShareStore(() => new Date(clock)),
    source,
    mailer,
    userName: async () => null,
    appUrl: 'https://task.mico360.test/',
    assetUrl: 'https://task.mico360.test',
    timeZone: 'Asia/Muscat',
    now: () => new Date(clock),
    runInBackground: (task) => void pending.push(task()),
    branding: { email: async () => ({ brand: { companyName: 'Alpha LLC' } }), pdf: async () => ({ companyName: null, logo: null }), page: async () => ({ name: 'Alpha LLC', logoUrl: null }) },
    ...(langOfEmail ? { langOfEmail } : {}),
  });
  return { svc, sent, settle: () => Promise.all(pending.splice(0)) };
}

describe('client-view emails in the reader’s language', () => {
  it('an address whose account reads Arabic: both emails carry the locale, and "The … team" is in Arabic', async () => {
    const t = setup(async (email) => (email === 'fatma@client.example' ? 'ar' : 'en'));
    const share = await t.svc.share({ projectId: 'p1', name: 'Fatma', email: 'fatma@client.example', actorId: 'u1', ip: null });
    expect(t.sent[0]).toEqual({ kind: 'invite', sharedBy: 'فريق Alpha LLC', opts: { brand: { companyName: 'Alpha LLC' }, locale: 'ar' } });
    expect(share.email).toBe('fatma@client.example');
  });

  it('English (or no lookup): exactly as before', async () => {
    for (const t of [setup(async () => 'en'), setup()]) {
      await t.svc.share({ projectId: 'p1', name: 'Fatma', email: 'fatma@client.example', actorId: 'u1', ip: null });
      expect(t.sent[0]).toEqual({ kind: 'invite', sharedBy: 'The Alpha LLC team', opts: { brand: { companyName: 'Alpha LLC' } } });
    }
  });
});
