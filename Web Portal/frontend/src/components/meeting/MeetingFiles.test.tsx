import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NoteFiles, MeetingFilesSection } from './MeetingFiles';
import type { MeetingFile } from '../../api/meetings';

// Files on meetings (owner, 12 Dec 2026): drawings, site photos and documents on each note (a decision is a note),
// pictures as thumbnails that open larger, and a "Files" section listing every file of the meeting, newest first.
const file = (over: Partial<MeetingFile>): MeetingFile => ({
  id: 'f1', noteId: 'n1', meetingId: 'm1', uploadedById: 'me', filename: 'gate-plan.pdf', mimeType: 'application/pdf', sizeBytes: 2048,
  url: '/uploads/f1.pdf?sig=x', createdAt: '2026-12-12T09:00:00.000Z', ...over,
});
const photo = file({ id: 'f2', filename: 'north-gate.jpg', mimeType: 'image/jpeg', url: '/uploads/f2.jpg?sig=y', sizeBytes: 500_000, createdAt: '2026-12-12T09:05:00.000Z' });

const wrap = (ui: React.ReactNode) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
};

describe('NoteFiles (the files on one note)', () => {
  it('shows pictures as thumbnails and other files by name and size', () => {
    wrap(<NoteFiles files={[file({}), photo]} canEdit={false} />);
    const list = screen.getByRole('list', { name: 'Files on this note' });
    expect(within(list).getByRole('img', { name: 'north-gate.jpg' })).toBeInTheDocument();
    expect(within(list).getByText('gate-plan.pdf')).toBeInTheDocument();
    expect(within(list).getByText('2.0 KB')).toBeInTheDocument();
  });

  it('a picture opens larger in the viewer', async () => {
    wrap(<NoteFiles files={[photo]} canEdit={false} />);
    await userEvent.click(screen.getByRole('button', { name: 'Open north-gate.jpg' }));
    const dialog = screen.getByRole('dialog', { name: 'Preview of north-gate.jpg' });
    expect(within(dialog).getByRole('img', { name: 'north-gate.jpg' })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close preview' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('someone who can’t edit the note sees no Add or Delete', () => {
    wrap(<NoteFiles files={[file({})]} canEdit={false} onUpload={vi.fn()} onRemove={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /add files/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument();
  });

  it('adds files (several at once) and offers the phone camera', async () => {
    const onUpload = vi.fn(async () => undefined);
    wrap(<NoteFiles files={[]} canEdit onUpload={onUpload} onRemove={vi.fn()} />);
    const pick = screen.getByLabelText('Add files to this note') as HTMLInputElement;
    expect(pick.multiple).toBe(true);
    const camera = screen.getByLabelText('Take a photo for this note') as HTMLInputElement;
    expect(camera.accept).toBe('image/*');
    expect(camera.getAttribute('capture')).toBe('environment');
    await userEvent.upload(pick, [new File(['a'], 'a.pdf', { type: 'application/pdf' }), new File(['b'], 'b.png', { type: 'image/png' })]);
    expect(onUpload).toHaveBeenCalledTimes(2);
    expect((onUpload.mock.calls[0] as unknown[])[0]).toMatchObject({ name: 'a.pdf' });
  });

  it('a refused upload says why, in plain words', async () => {
    const onUpload = vi.fn(async () => Promise.reject(new Error('That file type isn’t allowed.')));
    wrap(<NoteFiles files={[]} canEdit onUpload={onUpload} onRemove={vi.fn()} />);
    await userEvent.upload(screen.getByLabelText('Add files to this note'), new File(['a'], 'x.exe', { type: 'application/octet-stream' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('x.exe: That file type isn’t allowed.');
  });

  it('removing asks first', async () => {
    const onRemove = vi.fn(async () => undefined);
    wrap(<NoteFiles files={[file({})]} canEdit onUpload={vi.fn()} onRemove={onRemove} />);
    await userEvent.click(screen.getByRole('button', { name: 'Delete file gate-plan.pdf' }));
    expect(onRemove).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onRemove).toHaveBeenCalledWith('f1');
  });

  it('a file added offline is marked "Waiting to upload" and can’t be deleted yet', () => {
    wrap(<NoteFiles files={[file({ id: 'c1', offlinePending: true, url: '' })]} canEdit onUpload={vi.fn()} onRemove={vi.fn()} />);
    expect(screen.getByText('Waiting to upload')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /delete file/i })).not.toBeInTheDocument();
  });
});

describe('MeetingFilesSection (every file of the meeting)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url);
      if (u.endsWith('/meetings/m1/files')) return new Response(JSON.stringify({ data: [photo, file({})] }), { headers: { 'content-type': 'application/json' } });
      return new Response(JSON.stringify({ data: [] }), { headers: { 'content-type': 'application/json' } });
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('lists them newest first, each with the note it is on (a link to it)', async () => {
    const notes = [{ id: 'n1', type: 'DECISION' as const, body: 'Use the north gate for deliveries' }];
    wrap(<MeetingFilesSection meetingId="m1" notes={notes} />);
    const list = await screen.findByRole('list', { name: 'Meeting files' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('north-gate.jpg');
    expect(rows[1]).toHaveTextContent('gate-plan.pdf');
    const link = within(rows[0]!).getByRole('link', { name: /Decision: Use the north gate/ });
    expect(link).toHaveAttribute('href', '#note-n1');
    expect(screen.getByRole('heading', { name: /Files/ })).toHaveTextContent('2');
  });

  it('says so when there are none (and says nothing about adding when none can be added)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [] }), { headers: { 'content-type': 'application/json' } })));
    wrap(<MeetingFilesSection meetingId="m1" notes={[]} />);
    await waitFor(() => expect(screen.getByText(/No files yet/)).toBeInTheDocument());
  });
});
