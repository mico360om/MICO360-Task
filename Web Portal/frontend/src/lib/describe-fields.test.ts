import { describe, it, expect } from 'vitest';
import { fieldsStatedIn } from './describe-fields';

const f = (id: string, name: string, type: string, extra: Record<string, unknown> = {}) => ({ id, name, type, options: null, currency: null, archived: false, ...extra }) as never;
const fields = [
  f('site', 'Site', 'DROPDOWN', { options: [{ id: 'o1', label: 'Rig 3' }, { id: 'o2', label: 'Yard' }] }),
  f('cost', 'Cost', 'MONEY', { currency: 'OMR' }),
  f('po', 'PO number', 'TEXT'),
  f('due', 'Inspection date', 'DATE'),
  f('old', 'Old', 'TEXT', { archived: true }),
];

describe('Describe task: task fields the note clearly states (custom task fields, 15 Dec 2026)', () => {
  it('takes “Name: value” (or “Name = value”) for the project’s live fields, checked as the form checks them', () => {
    expect(fieldsStatedIn('Check the pump at the rig. Site: rig 3, Cost: 1,500 OMR; PO number = PO-77\nInspection date: 2026-12-20', fields)).toEqual({
      site: 'Rig 3',
      cost: '1500.000',
      po: 'PO-77',
      due: '2026-12-20',
    });
  });
  it('never invents: a dropdown value that isn’t an option, a bad amount, a field only mentioned, or an archived field fill nothing', () => {
    expect(fieldsStatedIn('Site: the north yard. Cost: a lot. Ask about the PO number tomorrow. Old: x', fields)).toEqual({});
    expect(fieldsStatedIn('The site is Yard and it costs 20', fields)).toEqual({});
  });
});
