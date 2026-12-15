import { describe, it, expect } from 'vitest';
import { personPolicy } from '../../test/notify-policy';
import { IMPORTANT_KINDS, kindsForPerson, matchingPreset, presetPatch } from './presets';

const kinds = (over?: Parameters<typeof personPolicy>[0]) => personPolicy(over).kinds;
/** Apply a patch as the server would. */
const applied = (ks: ReturnType<typeof kinds>, patch: ReturnType<typeof presetPatch>) => ks.map((k) => ({ ...k, current: { ...k.current, ...(patch[k.key] ?? {}) } }));

describe('notification presets', () => {
  it('“Everything”: every channel on that the person may change', () => {
    const ks = kinds();
    const p = presetPatch(ks, 'everything');
    expect(p.assigned).toEqual({ email: true });
    expect(p.mentions).toBeUndefined(); // already all on
    expect(p.meetings).toBeUndefined(); // no email channel, bell and push already on
    expect(matchingPreset(applied(ks, p))).toBe('everything');
  });

  it('“Important only”: the important kinds in the app and on the phone; the rest in the app only; no emails', () => {
    const ks = kinds();
    const after = applied(ks, presetPatch(ks, 'important'));
    const of = (key: string) => after.find((k) => k.key === key)!.current;
    for (const key of IMPORTANT_KINDS) expect(of(key), key).toMatchObject({ bell: true, push: true, email: false });
    expect(of('comments')).toMatchObject({ bell: true, push: false, email: false });
    expect(matchingPreset(after)).toBe('important');
  });

  it('“Quiet”: the bell only', () => {
    const ks = kinds();
    const after = applied(ks, presetPatch(ks, 'quiet'));
    for (const k of after) expect(k.current, k.key).toMatchObject({ bell: true, push: false, email: false });
    expect(matchingPreset(after)).toBe('quiet');
  });

  it('never touches what the company decides: a required kind’s bell and push, a kind that is off', () => {
    const ks = kinds({ required: ['escalation'], off: ['training'] });
    expect(presetPatch(ks, 'everything').escalation).toEqual({ email: true });
    expect(presetPatch(ks, 'everything').training).toBeUndefined();
    const p = presetPatch(ks, 'quiet');
    expect(p.escalation).toBeUndefined();
    // …and they don't stop a preset from matching.
    expect(matchingPreset(applied(ks, p))).toBe('quiet');
  });

  it('a mix that is no preset is “custom” (null)', () => {
    expect(matchingPreset(kinds({ current: { comments: { push: false } } }))).toBeNull();
  });
});

describe('kinds that apply to this person', () => {
  const keys = (a: { admin: boolean; runsProjects: boolean }) => kindsForPerson(kinds(), a).map((k) => k.key);
  it('an employee who runs no project sees no escalation or approval-waiting rows', () => {
    const k = keys({ admin: false, runsProjects: false });
    expect(k).not.toContain('escalationAdmin');
    expect(k).not.toContain('escalation');
    expect(k).not.toContain('approvalWaiting');
    expect(k).toContain('assigned');
  });
  it('someone who runs a project sees escalations for their projects; an administrator sees them all', () => {
    expect(keys({ admin: false, runsProjects: true })).toEqual(expect.arrayContaining(['escalation', 'approvalWaiting']));
    expect(keys({ admin: false, runsProjects: true })).not.toContain('escalationAdmin');
    expect(keys({ admin: true, runsProjects: true })).toContain('escalationAdmin');
  });
});
