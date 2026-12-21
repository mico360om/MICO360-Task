import { beforeEach, describe, expect, it } from 'vitest';
import { createMemoryReportStore, type MemoryReportSeed } from './memory-report-store';
import type { ReportStore } from './report-store';
import { createSetupService, type SetupViewer } from './setup-service';
import { READY_KEYS } from './ready-templates';
import type { TemplateSection } from './template-rules';

const amal: SetupViewer = { id: 'amal', roles: ['ADMIN'], ip: null };
const omar: SetupViewer = { id: 'omar', roles: ['ADMIN'], ip: null };
const manager: SetupViewer = { id: 'mgr', roles: ['MANAGER'], ip: null };
const V1: TemplateSection[] = [{ id: 's_main', title: 'Progress', fields: [{ id: 'f_done', type: 'LONG_TEXT', label: 'What was done', required: true }] }];
const V2: TemplateSection[] = [{ id: 's_main', title: 'Progress', goesTo: 'projects', fields: [{ id: 'f_done', type: 'LONG_TEXT', label: 'What was finished', required: true }] }];
const report = (id: string, status: MemoryReportSeed['status']): MemoryReportSeed => ({ id, templateId: 'tpl', status, templateVersion: 1, structure: structuredClone(V1), answers: { f_done: '<p>Done</p>' }, lang: 'en', version: 3 });

let mem: ReturnType<typeof createMemoryReportStore>;
let audits: string[];
const svc = (store: ReportStore = mem.store) => createSetupService({ store, zone: 'Asia/Muscat', now: () => new Date('2026-12-21T08:00:00Z'), audit: async (e) => void audits.push(e.action) });

beforeEach(() => {
  audits = [];
  mem = createMemoryReportStore({
    companies: [{ id: 'co-c', name: 'Contoso', active: true }],
    people: [
      { id: 'amal', name: 'Amal Haddad', active: true, client: false },
      { id: 'omar', name: 'Omar Said', active: true, client: false },
    ],
    templates: [{ id: 'tpl', name: 'Project monthly', sections: V1 }],
    reports: [report('sent', 'SUBMITTED'), report('ok', 'APPROVED'), report('open', 'DRAFT'), report('new', 'PENDING')],
    admins: ['amal', 'omar'],
  });
});
const stored = () => JSON.stringify(mem.reports());

describe('Draft and publish', () => {
  it('Save draft changes nothing anybody else reads: the published template, its versions and every report', async () => {
    const before = stored();
    const t = await svc().saveDraft(amal, 'tpl', { rev: 0, sections: V2 });
    expect(t).toMatchObject({ version: 1, sections: V1, draft: { sections: V2, byId: 'amal' }, draftBy: 'Amal Haddad', draftRev: 1 });
    expect(stored()).toBe(before);
    expect((await svc().templateVersions(amal, 'tpl')).map((v) => v.version)).toEqual([1]);
    expect((await svc().listTemplates(amal))[0]).toMatchObject({ draftBy: 'Amal Haddad', version: 1 });
  });

  it('Publish makes the next version; submitted and approved reports are byte for byte the same, Draft and Pending change only when ticked', async () => {
    const fixed = () => JSON.stringify(mem.reports().filter((r) => ['SUBMITTED', 'APPROVED'].includes(r.status)));
    const [before, all] = [fixed(), stored()];
    await svc().saveDraft(amal, 'tpl', { rev: 0, sections: V2 });
    const out = await svc().publishTemplate(amal, 'tpl', { rev: 1 });
    expect(out).toMatchObject({ applied: 0, template: { version: 2, sections: V2, draft: null, draftRev: 2 } });
    expect(stored()).toBe(all);
    const again = await svc().publishTemplate(amal, 'tpl', { rev: 2, applyToOpen: true });
    expect(again).toMatchObject({ applied: 2, template: { version: 2 } });
    expect(fixed()).toBe(before);
    expect(mem.reports().filter((r) => r.templateVersion === 2).map((r) => r.id).sort()).toEqual(['new', 'open']);
  });

  it('Publish takes what the editor holds, so it needs no Save draft first', async () => {
    const out = await svc().publishTemplate(amal, 'tpl', { rev: 0, name: 'Site monthly', sections: V2 });
    expect(out.template).toMatchObject({ name: 'Site monthly', version: 2 });
  });

  it('Discard goes back to the published version; a draft the same as it is no draft', async () => {
    await svc().saveDraft(amal, 'tpl', { rev: 0, name: 'Other' });
    expect(await svc().discardDraft(amal, 'tpl', 1)).toMatchObject({ draft: null, name: 'Project monthly', version: 1, draftRev: 2 });
    expect(await svc().saveDraft(amal, 'tpl', { rev: 2, sections: V1 })).toMatchObject({ draft: null });
    expect(audits).toContain('template.draft_discard');
  });

  it('two administrators: the second is told who changed it, and nothing is overwritten', async () => {
    await svc().saveDraft(amal, 'tpl', { rev: 0, name: 'By Amal' });
    for (const late of [
      () => svc().saveDraft(omar, 'tpl', { rev: 0, name: 'By Omar' }),
      () => svc().publishTemplate(omar, 'tpl', { rev: 0, name: 'By Omar' }),
      () => svc().discardDraft(omar, 'tpl', 0),
      () => svc().restoreVersion(omar, 'tpl', 1, 0),
    ])
      await expect(late()).rejects.toMatchObject({ status: 409, message: expect.stringContaining('Amal Haddad changed this template after you opened it.') });
    expect((await svc().getTemplate(omar, 'tpl')).draft?.name).toBe('By Amal');
    // The newest copy opened: now it can be published, and an editor still holding the older one is told again.
    await svc().publishTemplate(omar, 'tpl', { rev: 1 });
    await expect(svc().saveDraft(amal, 'tpl', { rev: 1, name: 'Late' })).rejects.toMatchObject({ status: 409, message: expect.stringContaining('was changed after you opened it') });
  });

  it.each(['publishTemplate', 'updateTemplate'] as const)('a draft saved in the very moment of %s isn’t thrown away: nothing is published', async (how) => {
    const mine = { name: 'By Amal', lang: 'en' as const, sections: V2, byId: 'amal', at: new Date('2027-04-01T06:00:00Z') };
    // Between the read of the template and the write of its next version.
    const raced: ReportStore = {
      ...mem.store,
      withSetupLock: (work) =>
        mem.store.withSetupLock((s) =>
          work({
            ...s,
            template: async (id) => {
              const t = await s.template(id);
              await s.saveTemplateDraft(id, t!.draftRev, mine);
              return t;
            },
          }),
        ),
    };
    const before = JSON.stringify(mem.versions());
    await expect(svc(raced)[how](omar, 'tpl', { rev: 0, name: 'By Omar' })).rejects.toMatchObject({ status: 409, message: expect.stringContaining('Amal Haddad changed this template') });
    expect(JSON.stringify(mem.versions())).toBe(before);
    expect((await svc().getTemplate(omar, 'tpl')).draft).toMatchObject({ name: 'By Amal' });
  });

  it('an older page (PUT without drafts) never throws a draft away', async () => {
    await svc().saveDraft(amal, 'tpl', { rev: 0, name: 'By Amal' });
    await expect(svc().updateTemplate(omar, 'tpl', { name: 'Old page' })).rejects.toMatchObject({ status: 409 });
  });

  it('Restore copies an old version into the draft; publishing makes a new version and the old ones stay as they were', async () => {
    await svc().publishTemplate(amal, 'tpl', { rev: 0, sections: V2 });
    const old = JSON.stringify(mem.versions());
    const t = await svc().restoreVersion(omar, 'tpl', 1, 1);
    expect(t).toMatchObject({ version: 2, sections: V2, draft: { sections: V1, byId: 'omar' } });
    expect(JSON.stringify(mem.versions())).toBe(old);
    const out = await svc().publishTemplate(omar, 'tpl', { rev: 2 });
    expect(out.template).toMatchObject({ version: 3, sections: V1 });
    const versions = await svc().templateVersions(amal, 'tpl');
    expect(versions.map((v) => [v.version, v.createdBy])).toEqual([[3, 'Omar Said'], [2, 'Amal Haddad'], [1, null]]);
    expect(versions[2]!.sections).toEqual(V1);
    await expect(svc().restoreVersion(amal, 'tpl', 9, 3)).rejects.toMatchObject({ status: 404 });
  });

  it('a draft must follow the template rules, in the same words', async () => {
    await expect(svc().saveDraft(amal, 'tpl', { rev: 0, sections: [] })).rejects.toMatchObject({ status: 400, message: 'Add at least one section.' });
    await expect(svc().publishTemplate(amal, 'tpl', { rev: 0, name: ' ' })).rejects.toMatchObject({ status: 400, message: 'Give the template a name.' });
  });

  it('administrators only', async () => {
    for (const call of [
      () => svc().saveDraft(manager, 'tpl', { rev: 0, name: 'X' }),
      () => svc().publishTemplate(manager, 'tpl', { rev: 0 }),
      () => svc().discardDraft(manager, 'tpl', 0),
      () => svc().restoreVersion(manager, 'tpl', 1, 0),
      () => svc().readyTemplates(manager, 'en'),
      () => svc().importReady(manager, { keys: ['hr'], lang: 'en' }),
    ])
      await expect(call()).rejects.toMatchObject({ status: 403 });
  });
});

describe('Ready-made templates', () => {
  it('nothing is imported by itself; the panel lists them all in the language asked for', async () => {
    const list = await svc().readyTemplates(amal, 'ar');
    expect(list.map((r) => r.key)).toEqual([...READY_KEYS]);
    expect(list.every((r) => r.imported === 0 && r.lang === 'ar')).toBe(true);
    expect(await svc().listTemplates(amal)).toHaveLength(1);
  });

  it('Import publishes it at once: active, version 1, ready to assign with no editing', async () => {
    const { made } = await svc().importReady(amal, { keys: ['hr'], lang: 'en' });
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ name: 'HR monthly report', version: 1, status: 'ACTIVE', draft: null, readyKey: 'hr:en' });
    expect((await svc().options(amal)).templates.map((t) => t.name)).toContain('HR monthly report');
    expect((await svc().readyTemplates(amal, 'en')).find((r) => r.key === 'hr')!.imported).toBe(1);
    expect((await svc().readyTemplates(amal, 'ar')).find((r) => r.key === 'hr')!.imported).toBe(0);
    expect(audits).toEqual(['template.import']);
  });

  it('imported again: a second copy with its own name; the first (even edited) is not touched', async () => {
    const first = (await svc().importReady(amal, { keys: ['finance'], lang: 'en' })).made[0]!;
    await svc().publishTemplate(amal, first.id, { rev: 0, sections: V2 });
    const second = (await svc().importReady(amal, { keys: ['finance'], lang: 'en' })).made[0]!;
    expect(second.name).toBe('Finance monthly report (2)');
    expect(second.id).not.toBe(first.id);
    expect(await svc().getTemplate(amal, first.id)).toMatchObject({ version: 2, sections: V2 });
  });

  it('Import all imports the ones not there yet, and says how many were', async () => {
    await svc().importReady(amal, { keys: ['it'], lang: 'en' });
    const all = await svc().importReady(omar, { keys: [...READY_KEYS], lang: 'en', missingOnly: true });
    expect(all).toMatchObject({ already: 1 });
    expect(all.made).toHaveLength(READY_KEYS.length - 1);
    expect(await svc().importReady(omar, { keys: [...READY_KEYS], lang: 'en', missingOnly: true })).toEqual({ made: [], already: READY_KEYS.length });
    expect((await svc().importReady(omar, { keys: [...READY_KEYS], lang: 'ar', missingOnly: true })).made).toHaveLength(READY_KEYS.length);
  });

  it('New template from a ready-made one takes the name given', async () => {
    const { made } = await svc().importReady(amal, { keys: ['hse'], lang: 'ar', name: 'سلامة الموقع' });
    expect(made[0]).toMatchObject({ name: 'سلامة الموقع', lang: 'ar', readyKey: 'hse:ar' });
  });
});
