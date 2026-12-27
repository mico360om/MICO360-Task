import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import ProjectPhotosTab from './ProjectPhotosTab';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const photo = (id: string, over: Record<string, unknown> = {}) => ({
  id, url: `/uploads/${id}.jpg?u=1&e=2&s=3`, filename: `${id}.jpg`, createdAt: '2026-12-20T08:00:00.000Z', day: '2026-12-20', by: 'Sara Ali', kind: 'task', on: { id: `task-${id}`, key: 'CNT-1', title: `Slab ${id}` }, clientVisible: false, ...over,
});
const walk = photo('m-1', { kind: 'meeting', on: { id: 'meet1', key: null, title: 'Contoso site walk' }, day: '2026-12-19', createdAt: '2026-12-19T08:00:00.000Z' });

let pages: Record<string, unknown>;
let asked: URL[];
let sent: Array<Record<string, unknown>>;
let pdfAnswer: (signal?: AbortSignal | null) => Response | Promise<Response>;
const saved: string[] = [];
beforeEach(() => {
  asked = [];
  sent = [];
  saved.length = 0;
  pages = { '': { photos: [photo('t-1', { clientVisible: true }), photo('t-2')], nextCursor: 'more', canMakePdf: true, shownToClient: { total: 2, ids: ['t-1', 't-9'] } }, more: { photos: [photo('t-2'), walk], nextCursor: null, canMakePdf: true } };
  pdfAnswer = () => new Response('%PDF', { headers: { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="cnt-photos.pdf"' } });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x');
    if (url.pathname.endsWith('/photos')) {
      asked.push(url);
      const page = url.searchParams.get('show') === 'meetings' ? { photos: [], nextCursor: null, canMakePdf: true, shownToClient: { total: 0, ids: [] } } : pages[url.searchParams.get('cursor') ?? ''];
      return page ? json({ data: page }) : json({ error: { code: 'INTERNAL', message: 'x' } }, 500);
    }
    if (url.pathname.endsWith('/photos.pdf')) return sent.push(JSON.parse(String(init?.body))), pdfAnswer(init?.signal);
    return json({ data: null });
  }));
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { if (this.download) saved.push(this.download); });
});
afterEach(() => {
  document.documentElement.removeAttribute('dir');
  document.body.style.direction = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function open(onOpenTask = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><ProjectPhotosTab projectId="p1" onOpenTask={onOpenTask} /></MemoryRouter>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), onOpenTask };
}
const pic = (name: string) => screen.findByRole('button', { name });

describe('the Photos tab', () => {
  it('shows small copies by day with who and where, and loads more (each picture once)', async () => {
    const { user } = open();
    await pic('Photo on task CNT-1 Slab t-1');
    expect(screen.getByRole('heading', { level: 2 }).textContent).toMatch(/20 Dec/);
    const img = screen.getByAltText('Photo on task CNT-1 Slab t-1') as HTMLImageElement;
    expect(img.src).toMatch(/\/uploads\/t-1\.jpg\?u=1&e=2&s=3&small=1$/);
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(screen.getAllByText('Sara Ali')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    await pic('Photo from the meeting “Contoso site walk”');
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(2);
    expect(screen.getAllByRole('img')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('filters by task or meeting; nothing found says so and can be cleared', async () => {
    const { user } = open();
    await pic('Photo on task CNT-1 Slab t-1');
    await user.click(within(screen.getByRole('group', { name: 'Photos of' })).getByRole('button', { name: 'Meetings' }));
    await screen.findByText('No photos for these filters');
    expect(asked.at(-1)!.searchParams.get('show')).toBe('meetings');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await pic('Photo on task CNT-1 Slab t-1')).toBeInTheDocument();
  });

  it('a failed load can be tried again', async () => {
    const first = pages[''];
    delete pages[''];
    const { user } = open();
    await screen.findByText(/Couldn’t load the photos/);
    pages[''] = first;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await pic('Photo on task CNT-1 Slab t-1')).toBeInTheDocument();
  });

  it('the viewer: full picture, next reads on, opens the task or meeting, Esc gives the focus back', async () => {
    const { user, onOpenTask } = open();
    await user.click(await pic('Photo on task CNT-1 Slab t-1'));
    const box = await screen.findByRole('dialog', { name: 'Photo' });
    expect((within(box).getByRole('img') as HTMLImageElement).src).not.toContain('small=1');
    expect(within(box).getByRole('button', { name: 'Previous photo' })).toHaveAttribute('aria-disabled', 'true');
    fireEvent.keyDown(box, { key: 'ArrowRight' });
    await within(box).findByAltText('Photo on task CNT-1 Slab t-2');
    fireEvent.keyDown(box, { key: 'ArrowRight' }); // the next page
    await within(box).findByAltText('Photo from the meeting “Contoso site walk”');
    expect(within(box).getByRole('link', { name: 'Open meeting' })).toHaveAttribute('href', '/meetings/meet1');
    expect(within(box).getByRole('button', { name: 'Next photo' })).toHaveAttribute('aria-disabled', 'true');
    fireEvent.keyDown(box, { key: 'ArrowLeft' });
    await within(box).findByAltText('Photo on task CNT-1 Slab t-2');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await pic('Photo on task CNT-1 Slab t-1')).toHaveFocus();
    await user.click(await pic('Photo on task CNT-1 Slab t-1'));
    await user.click(screen.getByRole('button', { name: 'Open task' }));
    expect(onOpenTask).toHaveBeenCalledWith('task-t-1');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('right to left, the arrow keys are mirrored', async () => {
    document.body.style.direction = 'rtl';
    const { user } = open();
    await user.click(await pic('Photo on task CNT-1 Slab t-1'));
    const box = await screen.findByRole('dialog', { name: 'Photo' });
    box.style.direction = 'rtl'; // jsdom doesn't inherit it
    fireEvent.keyDown(box, { key: 'ArrowLeft' });
    await within(box).findByAltText('Photo on task CNT-1 Slab t-2');
    fireEvent.keyDown(box, { key: 'ArrowRight' });
    await within(box).findByAltText('Photo on task CNT-1 Slab t-1');
  });
});

describe('the PDF for the client', () => {
  it('starts with the ones shown to the client ticked, and sends what is ticked, names off', async () => {
    const { user } = open();
    await user.click(await screen.findByRole('button', { name: 'PDF for the client' }));
    const bar = screen.getByRole('region', { name: 'Photos for the PDF' });
    expect(bar).toHaveFocus();
    expect(bar).toHaveTextContent('Photos ticked: 2 (up to 60)');
    expect(bar).toHaveTextContent('1 ticked photo isn’t on the page');
    expect(screen.getByRole('checkbox', { name: 'Photo on task CNT-1 Slab t-1' })).toBeChecked();
    const second = screen.getByRole('checkbox', { name: 'Photo on task CNT-1 Slab t-2' });
    expect(second).not.toBeChecked();
    await user.click(second);
    await user.click(screen.getByRole('button', { name: 'Make the PDF…' }));
    const box = screen.getByRole('dialog', { name: 'PDF for the client' });
    expect(within(box).getByLabelText('Title')).toHaveValue('Project photos');
    expect(within(box).getByRole('checkbox')).not.toBeChecked();
    await user.clear(within(box).getByLabelText('Title'));
    await user.type(within(box).getByLabelText('Title'), 'Slab works');
    await user.click(within(box).getByRole('button', { name: 'Make the PDF' }));
    await waitFor(() => expect(saved).toEqual(['cnt-photos.pdf']));
    expect(sent).toEqual([{ ids: ['t-1', 't-9', 't-2'], title: 'Slab works', showNames: false }]);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Photos for the PDF' })).toBeNull());
    expect(screen.getByRole('button', { name: 'PDF for the client' })).toHaveFocus();
  });

  it('a refusal is said in the dialog, and the ticks stay', async () => {
    pdfAnswer = () => json({ error: { code: 'PHOTOS_CHANGED', message: 'Some of the ticked pictures aren’t here any more. Reload the page and tick them again.' } }, 409);
    const { user } = open();
    await user.click(await screen.findByRole('button', { name: 'PDF for the client' }));
    await user.click(screen.getByRole('button', { name: 'Make the PDF…' }));
    await user.click(screen.getByRole('button', { name: 'Make the PDF' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Some of the ticked pictures aren’t here any more.');
    expect(saved).toEqual([]);
    expect(screen.getByText('Photos ticked: 2 (up to 60)')).toBeInTheDocument();
  });

  it('Cancel stops the PDF on its way: no file comes, and the ticks stay', async () => {
    let signal: AbortSignal | null | undefined;
    let give!: () => void;
    const late = pdfAnswer;
    pdfAnswer = (s) => new Promise((ok) => { signal = s; give = () => ok(late() as Response); });
    const { user } = open();
    await user.click(await screen.findByRole('button', { name: 'PDF for the client' }));
    await user.click(screen.getByRole('button', { name: 'Make the PDF…' }));
    await user.click(screen.getByRole('button', { name: 'Make the PDF' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(signal!.aborted).toBe(true);
    give();
    await new Promise((ok) => setTimeout(ok, 30));
    expect(saved).toEqual([]);
    expect(screen.getByText('Photos ticked: 2 (up to 60)')).toBeInTheDocument();
  });

  it('a ticked photo that is gone is unticked, and the others can be made', async () => {
    const fine = pdfAnswer;
    pdfAnswer = () => json({ error: { code: 'PHOTOS_CHANGED', message: 'x', details: { ids: ['t-9'] } } }, 409);
    const { user } = open();
    await user.click(await screen.findByRole('button', { name: 'PDF for the client' }));
    await user.click(screen.getByRole('button', { name: 'Make the PDF…' }));
    await user.click(screen.getByRole('button', { name: 'Make the PDF' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('1 ticked photo isn’t here any more, so it was unticked.');
    pdfAnswer = fine;
    await user.click(screen.getByRole('button', { name: 'Make the PDF' }));
    await waitFor(() => expect(saved).toEqual(['cnt-photos.pdf']));
    expect(sent.at(-1)!.ids).toEqual(['t-1']);
  });

  it('what started ticked is said only while the same filters are chosen', async () => {
    const { user } = open();
    await user.click(await screen.findByRole('button', { name: 'PDF for the client' }));
    expect(screen.getByText(/start ticked/)).toBeInTheDocument();
    await user.click(within(screen.getByRole('group', { name: 'Photos of' })).getByRole('button', { name: 'Meetings' }));
    expect(screen.queryByText(/start ticked/)).toBeNull();
  });

  it('sixty at most: the others can’t be ticked', async () => {
    const many = Array.from({ length: 61 }, (_, i) => photo(`t-${i}`));
    pages = { '': { photos: many, nextCursor: null, canMakePdf: true, shownToClient: { total: 75, ids: many.slice(0, 60).map((p) => p.id) } } };
    const { user } = open();
    await user.click(await screen.findByRole('button', { name: 'PDF for the client' }));
    const last = screen.getByRole('checkbox', { name: 'Photo on task CNT-1 Slab t-60' });
    expect(last).toBeDisabled();
    expect(screen.getByText(/A PDF holds 60 photos at most/)).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Photo on task CNT-1 Slab t-0' }));
    expect(last).toBeEnabled();
    expect(screen.getByText(/The newest 60 of 75 photos/)).toBeInTheDocument();
  });

  it('isn’t offered to someone who doesn’t run the project', async () => {
    pages[''] = { photos: [photo('t-1')], nextCursor: null, canMakePdf: false };
    open();
    await pic('Photo on task CNT-1 Slab t-1');
    expect(screen.queryByRole('button', { name: 'PDF for the client' })).toBeNull();
  });
});
