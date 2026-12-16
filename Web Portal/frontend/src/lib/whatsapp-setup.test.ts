import { describe, expect, it } from 'vitest';
import type { WhatsAppView } from '../api/whatsapp';
import { currentStep, detailsProblems, neededTemplates, nextThing, pageState, qualityWords, setupSteps, templateStatus, tokenHint } from './whatsapp-setup';

const view = (over: Partial<WhatsAppView> = {}): WhatsAppView => ({
  configured: false,
  phoneNumberId: '',
  businessAccountId: '',
  tokenSaved: false,
  appSecretSaved: false,
  verifyToken: null,
  webhookUrl: 'https://task.example.com/api/v1/whatsapp/webhook',
  enabled: false,
  tested: false,
  testedAt: null,
  testedTo: null,
  templates: {
    superUrgent: { name: 'mico360_super_urgent', language: 'en' },
    meeting: { name: 'mico360_meeting_soon', language: 'en' },
    approval: { name: 'mico360_approval_waiting', language: 'en' },
    urgentOverdue: { name: 'mico360_urgent_overdue', language: 'en' },
    system: { name: 'mico360_system_alert', language: 'en' },
    signIn: { name: '', language: 'en' },
    rule: { name: 'mico360_rule_message', language: 'en' },
    test: { name: 'hello_world', language: 'en_US' },
  },
  kinds: { superUrgent: true, meeting: false, approval: false, urgentOverdue: false, system: false, signIn: true, rule: false },
  status: 'NOT_SET_UP',
  lastOkAt: null,
  lastError: null,
  lastErrorAt: null,
  problem: null,
  check: null,
  lastTest: null,
  ...over,
});
const saved = (over: Partial<WhatsAppView> = {}) => view({ configured: true, tokenSaved: true, phoneNumberId: '1098765432', businessAccountId: '2098765432', status: 'OFF', verifyToken: 'v', ...over });
const approved = (names: [string, string][]) => ({ ok: true, at: '2026-12-16T08:00:00Z', displayPhoneNumber: '+968 9123 4567', verifiedName: 'Contoso', qualityRating: 'GREEN', templates: names.map(([name, language]) => ({ name, language, status: 'APPROVED', category: 'UTILITY' })), templatesReason: null, reason: null });

describe('WhatsApp page state (the status header)', () => {
  it('Not set up · Set up but off · Working · Problem', () => {
    expect(pageState(view())).toBe('NOT_SET_UP');
    expect(pageState(saved())).toBe('SET_UP_OFF');
    expect(pageState(saved({ enabled: true, tested: true, status: 'WORKING' }))).toBe('WORKING');
    expect(pageState(saved({ enabled: true, tested: true, status: 'ERROR', lastError: 'x' }))).toBe('PROBLEM');
    expect(pageState(view({ problem: 'The saved access token can’t be read' }))).toBe('PROBLEM');
    expect(pageState(saved({ check: { ...approved([]), ok: false, reason: 'Meta refused the access token' } }))).toBe('PROBLEM');
    expect(pageState(saved({ lastTest: { ok: false, at: '2026-12-16T08:00:00Z', to: '+968 ••••4567', reason: 'not on the test list' } }))).toBe('PROBLEM');
  });
});

describe('the setup steps tick themselves', () => {
  it('nothing done: step 1 is next', () => {
    const steps = setupSteps(view(), {});
    expect(steps.map((s) => s.n)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(steps.every((s) => !s.done)).toBe(true);
    expect(steps.find((s) => s.key === 'reports')!.optional).toBe(true);
    expect(currentStep(steps)!.key).toBe('meta');
  });

  it('saved but not checked: step 3 (check the connection) is next', () => {
    const steps = setupSteps(saved(), {});
    expect(steps.filter((s) => s.done).map((s) => s.key)).toEqual(['meta', 'app']);
    expect(currentStep(steps)!.key).toBe('details');
  });

  it('checked: the test is next; tested: templates; all approved: switch on; the optional step never blocks', () => {
    const tpl = approved([['mico360_super_urgent', 'en'], ['hello_world', 'en_US']]);
    expect(currentStep(setupSteps(saved({ check: tpl }), {}))!.key).toBe('test');
    expect(currentStep(setupSteps(saved({ check: approved([]), tested: true }), {}))!.key).toBe('templates');
    expect(currentStep(setupSteps(saved({ check: tpl, tested: true }), {}))!.key).toBe('on');
    expect(currentStep(setupSteps(saved({ check: tpl, tested: true, enabled: true, status: 'WORKING' }), {}))).toBeNull();
  });

  it('a template that went counts as ready even without a check', () => {
    const steps = setupSteps(saved({ tested: true }), { superUrgent: { ok: true, at: '2026-12-16T08:00:00Z', reason: null }, test: { ok: true, at: '2026-12-16T08:00:00Z', reason: null } });
    expect(steps.find((s) => s.key === 'templates')!.done).toBe(true);
  });

  it('only templates in use are needed: the kinds switched on, a named sign-in template, and the test one', () => {
    expect(neededTemplates(view())).toEqual(['superUrgent', 'test']);
    const v = view({ kinds: { superUrgent: true, meeting: true, approval: false, urgentOverdue: false, system: false, signIn: true, rule: false }, templates: { ...view().templates, signIn: { name: 'mico360_code', language: 'en' } } });
    expect(neededTemplates(v)).toEqual(['superUrgent', 'meeting', 'signIn', 'test']);
  });
});

describe('the one next thing to do', () => {
  it('in plain words for each state', () => {
    expect(nextThing(view(), setupSteps(view(), {}))).toMatch(/Step 1/);
    expect(nextThing(saved(), setupSteps(saved(), {}))).toMatch(/Check connection/);
    const on = saved({ enabled: true, tested: true, status: 'WORKING' });
    expect(nextThing(on, setupSteps(on, {}))).toMatch(/Nothing to do/);
    const bad = saved({ enabled: true, tested: true, status: 'ERROR', lastError: 'Meta refused the access token (wrong or expired). Enter a new one.' });
    expect(nextThing(bad, setupSteps(bad, {}))).toContain('Meta refused the access token');
  });
});

describe('each template’s status', () => {
  const tpl = { name: 'mico360_super_urgent', language: 'en' };
  it('Not checked until a check or a send says more', () => {
    expect(templateStatus(tpl, null, null)).toMatchObject({ text: 'Not checked', tone: 'neutral', ready: false });
  });
  it('from Meta’s list: approved, waiting, rejected, missing, other language', () => {
    const list = (status: string, language = 'en') => ({ ...approved([]), templates: [{ name: 'mico360_super_urgent', language, status, category: 'UTILITY' }] });
    expect(templateStatus(tpl, list('APPROVED'), null)).toMatchObject({ text: 'Approved at Meta', tone: 'success', ready: true });
    expect(templateStatus(tpl, list('PENDING'), null)).toMatchObject({ tone: 'warning', ready: false });
    expect(templateStatus(tpl, list('REJECTED'), null)).toMatchObject({ text: 'Rejected by Meta', tone: 'danger', ready: false });
    expect(templateStatus(tpl, list('APPROVED', 'ar'), null).text).toMatch(/language/);
    expect(templateStatus(tpl, approved([]), null)).toMatchObject({ text: 'Not found at Meta', tone: 'danger' });
  });
  it('the newer of the check and the last send wins', () => {
    const check = approved([['mico360_super_urgent', 'en']]);
    expect(templateStatus(tpl, check, { ok: false, at: '2026-12-16T09:00:00Z', reason: 'WhatsApp: Meta has no approved template' })).toMatchObject({ tone: 'danger', ready: false, text: 'Failed: WhatsApp: Meta has no approved template' });
    expect(templateStatus(tpl, check, { ok: false, at: '2026-12-15T09:00:00Z', reason: 'old' })).toMatchObject({ text: 'Approved at Meta' });
    expect(templateStatus(tpl, null, { ok: true, at: '2026-12-15T09:00:00Z', reason: null })).toMatchObject({ text: 'Sent OK', tone: 'success', ready: true });
  });
  it('a template with no name is not used', () => {
    expect(templateStatus({ name: '', language: 'en' }, null, null)).toMatchObject({ text: 'Not used', ready: true });
  });
});

describe('details checks in plain words', () => {
  const ok = { phoneNumberId: '1098765432', businessAccountId: '2098765432', token: 'EAAG' + 'x'.repeat(40), tokenSaved: false, appSecret: '' };
  it('good details have no problems', () => {
    expect(detailsProblems(ok)).toEqual({});
    expect(detailsProblems({ ...ok, token: '', tokenSaved: true })).toEqual({});
  });
  it('IDs are digits only; the token is required once, in one piece; the app secret letters and numbers', () => {
    expect(detailsProblems({ ...ok, phoneNumberId: '' }).phoneNumberId).toMatch(/Enter the Phone number ID/);
    expect(detailsProblems({ ...ok, phoneNumberId: '10987abc' }).phoneNumberId).toMatch(/only digits/);
    expect(detailsProblems({ ...ok, businessAccountId: '12' }).businessAccountId).toMatch(/too short/);
    expect(detailsProblems({ ...ok, token: '' }).token).toMatch(/Paste the access token/);
    expect(detailsProblems({ ...ok, token: 'EAAG abc def ghi jkl mno pqr' }).token).toMatch(/space/);
    expect(detailsProblems({ ...ok, token: 'EAAGshort' }).token).toMatch(/too short/);
    expect(detailsProblems({ ...ok, appSecret: 'not-a-secret!' }).appSecret).toMatch(/letters and numbers/);
  });
  it('a token that doesn’t look like Meta’s gets a gentle hint, not a block', () => {
    expect(tokenHint('EAAGabc')).toBeNull();
    expect(tokenHint('')).toBeNull();
    expect(tokenHint('0123456789abcdef0123456789abcdef')).toMatch(/EAA/);
  });
});

describe('quality rating words', () => {
  it('GREEN/YELLOW/RED and unknown', () => {
    expect(qualityWords('GREEN')).toMatchObject({ text: 'High', tone: 'success' });
    expect(qualityWords('YELLOW')).toMatchObject({ text: 'Medium', tone: 'warning' });
    expect(qualityWords('RED')).toMatchObject({ text: 'Low', tone: 'danger' });
    expect(qualityWords(null)).toMatchObject({ text: 'Not rated yet', tone: 'neutral' });
  });
});
