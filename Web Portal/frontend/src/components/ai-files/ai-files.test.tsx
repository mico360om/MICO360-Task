import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { ApiError } from '../../lib/api-client';
import { AiFilesProvider, AiReadFile, AiTranslate } from './ai-files';
import TranslateButton from './TranslateButton';
import FileFactsButton, { factRows } from './FileFactsButton';
import { untilDone } from './ai-job-poll';

afterEach(() => vi.restoreAllMocks());

const wrap = (ui: React.ReactNode) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
};

describe('AI buttons show only for who has them', () => {
  it('nothing without the provider (tests, the Client portal)', () => {
    const { container } = render(<AiTranslate kind="comment" id="c1" />);
    expect(container.innerHTML).toBe('');
  });

  it('Translate for an Arabic user; Read this file only on PDFs and photos', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { translate: true, readFiles: true } });
    wrap(
      <AiFilesProvider>
        <AiTranslate kind="comment" id="c1" />
        <AiReadFile fileId="f1" filename="invoice.pdf" mimeType="application/pdf" />
        <AiReadFile fileId="f2" filename="notes.docx" mimeType="application/msword" />
      </AiFilesProvider>,
    );
    expect(await screen.findByRole('button', { name: /Translate/ })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Read invoice.pdf with AI' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /notes\.docx/ })).toBeNull();
  });

  it('no Translate for someone whose language is English', async () => {
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { translate: false, readFiles: true } });
    wrap(
      <AiFilesProvider>
        <AiTranslate kind="comment" id="c1" />
      </AiFilesProvider>,
    );
    await waitFor(() => expect(get).toHaveBeenCalledWith('/ai/files/status'));
    expect(screen.queryByRole('button', { name: /Translate/ })).toBeNull();
  });
});

describe('TranslateButton', () => {
  it('asks until the translation is ready, shows it under the original with "Show original"', async () => {
    const post = vi
      .spyOn(apiClient, 'post')
      .mockResolvedValueOnce({ data: { status: 'working', target: 'ar' } })
      .mockResolvedValueOnce({ data: { status: 'done', text: 'أرسل الفاتورة', target: 'ar' } });
    render(<TranslateButton kind="comment" id="c1" />);
    await userEvent.click(screen.getByRole('button', { name: /Translate/ }));
    const text = await screen.findByText('أرسل الفاتورة', {}, { timeout: 5000 });
    expect(text.getAttribute('dir')).toBe('auto');
    expect(text.getAttribute('lang')).toBe('ar');
    expect(screen.getByText(/Translated by AI/)).toBeTruthy();
    expect(post).toHaveBeenCalledWith('/ai/translate', { kind: 'comment', id: 'c1' });
    await userEvent.click(screen.getByRole('button', { name: /Show original/ }));
    expect(screen.queryByText('أرسل الفاتورة')).toBeNull();
  });

  it('says a failure plainly, and the next press tries again', async () => {
    const post = vi.spyOn(apiClient, 'post').mockRejectedValueOnce(new ApiError(429, 'AI_LIMIT', 'You’ve reached your AI limit for now.'));
    render(<TranslateButton kind="task" id="t1" />);
    await userEvent.click(screen.getByRole('button', { name: /Translate/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('You’ve reached your AI limit for now.');
    post.mockResolvedValueOnce({ data: { status: 'done', text: 'Hello', target: 'en' } });
    await userEvent.click(screen.getByRole('button', { name: /Translate/ }));
    expect(await screen.findByText('Hello')).toBeTruthy();
    expect(post).toHaveBeenLastCalledWith('/ai/translate', { kind: 'task', id: 't1', retry: true });
  });
});

describe('FileFactsButton', () => {
  const done = {
    status: 'done',
    found: true,
    method: 'text',
    readAt: '2026-12-16T08:00:00Z',
    canFill: true,
    facts: { amount: 1250.5, currency: 'OMR', invoiceNumber: 'INV-142', poNumber: 'PO-7781', invoiceDate: '2026-12-01', dueDate: null, supplier: 'Contoso', customer: null, references: [], summary: 'Invoice from Contoso' },
    suggestions: [
      { fieldId: 'cost', fieldName: 'Cost', display: '1,250.500 OMR', currentDisplay: null, preselected: true },
      { fieldId: 'inv', fieldName: 'Invoice number', display: 'INV-142', currentDisplay: 'INV-001', preselected: false },
    ],
  };

  it('shows what was found, ticks empty fields only, and fills them in one click', async () => {
    const post = vi.spyOn(apiClient, 'post').mockImplementation(async (path: string) => {
      if (path.endsWith('/read')) return { data: done };
      return { data: { filled: ['Cost'], fields: {} } };
    });
    wrap(<FileFactsButton fileId="f1" filename="invoice.pdf" mimeType="application/pdf" />);
    await userEvent.click(screen.getByRole('button', { name: 'Read invoice.pdf with AI' }));
    expect(await screen.findByRole('heading', { name: 'Found in this file' })).toBeTruthy();
    expect(screen.getByText('INV-142', { selector: 'dd' })).toBeTruthy();
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([true, false]);
    await userEvent.click(screen.getByRole('button', { name: 'Fill 1 field' }));
    expect(post).toHaveBeenLastCalledWith('/ai/files/f1/fill', { fieldIds: ['cost'] });
    expect(await screen.findByText('Filled Cost.')).toBeTruthy();
  });

  it('says plainly when nothing was found', () => {
    expect(factRows({ ...done.facts, amount: null, invoiceNumber: null, poNumber: null, invoiceDate: null, supplier: null })).toEqual([]);
    expect(factRows(done.facts)[0]).toEqual(['Amount', '1,250.5 OMR']);
  });
});

describe('untilDone', () => {
  it('stops waiting when the page goes', async () => {
    const c = new AbortController();
    const p = untilDone(async () => ({ status: 'working' }), c.signal, { every: 50 });
    c.abort();
    await expect(p).rejects.toThrow();
  });
});
