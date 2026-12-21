import { describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TemplateField } from '../../api/monthly-reports';
import { FieldEditor } from './FieldEditor';
import { FieldPreview } from './FieldPreview';
import { EntryBody } from './management/EntryView';
import { ReportField } from './ReportField';
import { cleanSections, copyField, firstProblem, newField, retype } from './template-draft';

const FIELD: TemplateField = {
  id: 'mx',
  type: 'MATRIX',
  label: 'Risk matrix',
  required: true,
  rows: [{ id: 'time', label: 'Time' }, { id: 'cost', label: 'Cost' }],
  columns: [{ id: 'lvl', label: 'How likely', type: 'rating' }, { id: 'ok', label: 'Checked', type: 'yesno' }, { id: 'n', label: 'Times', type: 'number' }, { id: 'act', label: 'Action', type: 'text' }],
};
const shared = { figures: null, lastFigures: null, files: [], comments: [], onComment: null };

function Answering({ initial = {}, onValue }: { initial?: unknown; onValue: (v: unknown) => void }) {
  const [value, setValue] = useState<unknown>(initial);
  return <ReportField field={FIELD} value={value} onChange={(v) => { setValue(v); onValue(v); }} readOnly={false} {...shared} />;
}

describe('answering a matrix', () => {
  it('each cell has its own name and kind; the answer holds only what was filled in', async () => {
    const onValue = vi.fn();
    render(<Answering onValue={onValue} />);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Time, How likely' }), 'Red');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Time, Checked' }), 'No');
    await userEvent.type(screen.getByRole('textbox', { name: 'Cost, Times' }), '0');
    await userEvent.type(screen.getByRole('textbox', { name: 'Cost, Action' }), 'Ask');
    expect(onValue).toHaveBeenLastCalledWith({ time: { lvl: 'RED', ok: false }, cost: { n: 0, act: 'Ask' } });
    expect(screen.getByRole('combobox', { name: 'Time, How likely' })).toHaveAttribute('data-colour', 'RED');
    // Whole class names: the stylesheet only has those written out.
    expect(screen.getByRole('combobox', { name: 'Time, How likely' })).toHaveClass('!bg-health-late-soft');
  });
  it('clearing the last cell of a row takes the row out', async () => {
    const onValue = vi.fn();
    render(<Answering initial={{ time: { lvl: 'RED' }, cost: { act: 'Ask' } }} onValue={onValue} />);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Time, How likely' }), '—');
    expect(onValue).toHaveBeenLastCalledWith({ cost: { act: 'Ask' } });
  });
  it('is read as words (never the colour alone); nothing answered is a dash', () => {
    const { rerender } = render(<ReportField field={FIELD} value={{ time: { lvl: 'AMBER', ok: true, act: 'Order early' } }} onChange={() => {}} readOnly {...shared} />);
    const table = screen.getByRole('table', { name: 'Risk matrix' });
    expect(within(table).getByText('Amber')).toBeInTheDocument();
    expect(within(table).getByText('Yes')).toBeInTheDocument();
    expect(within(table).getByRole('rowheader', { name: 'Time' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).toBeNull();
    rerender(<ReportField field={FIELD} value={{}} onChange={() => {}} readOnly {...shared} />);
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByText('—')).toBeInTheDocument();
  });
  it('the management report shows it the same way', () => {
    render(<EntryBody e={{ reportId: 'r', targetKey: 'project:p', kind: 'PROJECT', id: 'p', name: 'Contoso', title: 'Risks', fields: [{ fieldId: 'mx', type: 'MATRIX', label: 'Risk matrix', matrix: { columns: [{ label: 'How likely', kind: 'rating' }], rows: [{ label: 'Time', cells: ['GREEN'] }] } }] }} />);
    expect(within(screen.getByRole('table', { name: 'Risk matrix' })).getByText('Green')).toBeInTheDocument();
  });
});

describe('building a matrix', () => {
  function Editor({ onField }: { onField: (f: TemplateField) => void }) {
    const [f, setF] = useState<TemplateField>({ ...newField('MATRIX'), label: 'Duties' });
    return <ul><FieldEditor field={f} index={0} count={1} onChange={(x) => { setF(x); onField(x); }} onMove={() => {}} onDuplicate={() => {}} onDelete={() => {}} /></ul>;
  }
  it('rows and columns are added, named, given a kind, moved and removed', async () => {
    const onField = vi.fn();
    render(<Editor onField={onField} />);
    await userEvent.type(screen.getByRole('textbox', { name: 'Row 1 label' }), 'Purchasing');
    await userEvent.click(screen.getByRole('button', { name: /Add row/ }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Row 2 label' }), 'Invoices');
    await userEvent.click(screen.getByRole('button', { name: 'Move “Invoices” up' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Column 1 label' }), 'Manager');
    expect(within(screen.getByRole('combobox', { name: 'Column 1 kind' })).getAllByRole('option').map((o) => o.textContent)).toEqual(['Colour rating', 'Yes or no', 'Number', 'Text']);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Column 1 kind' }), 'Text');
    const f = onField.mock.lastCall![0] as TemplateField;
    expect(f.rows!.map((r) => r.label)).toEqual(['Invoices', 'Purchasing']);
    expect(f.columns).toMatchObject([{ label: 'Manager', type: 'text' }]);
    await userEvent.click(screen.getByRole('button', { name: 'Remove “Purchasing”' }));
    expect((onField.mock.lastCall![0] as TemplateField).rows).toHaveLength(1);
  });
  it('a table offers text and number only', () => {
    render(<ul><FieldEditor field={{ ...newField('TABLE'), label: 'T' }} index={0} count={1} onChange={() => {}} onMove={() => {}} onDuplicate={() => {}} onDelete={() => {}} /></ul>);
    expect(within(screen.getByRole('combobox', { name: 'Column 1 kind' })).getAllByRole('option').map((o) => o.textContent)).toEqual(['Text', 'Number']);
  });
  it('is checked before saving, in the server’s words', () => {
    const say = (f: Partial<TemplateField>) => firstProblem('T', [{ id: 's', title: 'S', fields: [{ ...FIELD, ...f }] }])?.text ?? null;
    expect(say({})).toBeNull();
    expect(say({ rows: [] })).toBe('“Risk matrix” needs at least 1 row.');
    expect(say({ rows: [{ id: 'a', label: ' ' }] })).toBe('Every row in “Risk matrix” needs a label.');
    expect(say({ rows: Array.from({ length: 21 }, (_, i) => ({ id: `r${i}`, label: 'x' })) })).toBe('“Risk matrix” can have at most 20 rows.');
    expect(say({ columns: [] })).toBe('“Risk matrix” needs at least 1 column.');
    expect(cleanSections([{ id: 's', title: 'S', fields: [{ ...FIELD, rows: [{ id: 'a', label: ' A ' }] }] }])[0]!.fields[0]!.rows).toEqual([{ id: 'a', label: 'A' }]);
  });
  it('a copy has its own ids; changed to a table, colour and yes/no columns become text and the rows go', () => {
    const c = copyField(FIELD);
    expect(c.rows!.map((r) => r.label)).toEqual(['Time', 'Cost']);
    expect(c.rows!.some((r) => FIELD.rows!.some((x) => x.id === r.id))).toBe(false);
    const table = retype(FIELD, 'TABLE');
    expect(table.columns!.map((x) => x.type)).toEqual(['text', 'text', 'number', 'text']);
    expect(table.rows).toBeUndefined();
    expect(retype(table, 'MATRIX').rows).toHaveLength(1);
  });
  it('the preview is in the template’s language', () => {
    render(<FieldPreview field={FIELD} lang="ar" />);
    expect(screen.getAllByText('كهرماني')).toHaveLength(2);
    expect(screen.queryByText('Amber')).toBeNull();
  });
});
