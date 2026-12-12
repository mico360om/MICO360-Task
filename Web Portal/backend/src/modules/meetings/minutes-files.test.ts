import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import { buildMinutesPdf, MAX_NOTE_PICTURES, type MinutesData, type MinutesFile } from './minutes';
import { inspectPdf } from '../../lib/pdf-inspect';

// Files on meetings (owner, 12 Dec 2026): the minutes PDF lists a meeting's files under "Attachments", each with the
// note it belongs to; pictures as small thumbnails, at most six per note, then "+N more". Kept compact.
const base: MinutesData = {
  brand: { productName: 'MICO360 Tasks', companyName: 'Acme Builders' },
  project: null,
  meeting: { title: 'Contoso tower site meeting', statusLabel: 'Completed', organizerName: 'Olga Organizer', location: null, onlineLink: null, startAt: '2026-12-14T08:00:00.000Z', endAt: null, timeZone: 'UTC', description: null },
  attendees: [],
  agenda: [],
  notes: [
    { type: 'DECISION', typeLabel: 'Decision', body: 'Use the north gate for deliveries', authorName: 'Olga', createdAt: '2026-12-14T08:10:00.000Z', highlighted: false },
    { type: 'DISCUSSION', typeLabel: 'Discussion', body: 'Crane hours', authorName: 'Olga', createdAt: '2026-12-14T08:20:00.000Z', highlighted: false },
  ],
  generatedAt: '2026-12-14T10:00:00.000Z',
};

const jpeg = (rgb: [number, number, number]) => sharp({ create: { width: 40, height: 30, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).jpeg().toBuffer();
const lines = (d: MinutesData) => inspectPdf(buildMinutesPdf(d)).pages.flat();
const images = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Subtype \/Image/g) ?? []).length;

describe('minutes PDF attachments', () => {
  it('without files there is no Attachments section', () => {
    expect(lines(base)).not.toContain('Attachments');
    expect(lines({ ...base, files: [] })).not.toContain('Attachments');
  });

  it('lists each file under the note it belongs to', () => {
    const files: MinutesFile[] = [
      { filename: 'gate-plan.pdf', noteLabel: 'Decision: Use the north gate for deliveries', noteId: 'n1', picture: undefined, isPicture: false },
      { filename: 'crane-schedule.xlsx', noteLabel: 'Discussion: Crane hours', noteId: 'n2', picture: undefined, isPicture: false },
    ];
    const text = lines({ ...base, files });
    const at = text.indexOf('Attachments');
    expect(at).toBeGreaterThan(-1);
    const after = text.slice(at).join('\n');
    expect(after).toContain('Decision: Use the north gate for deliveries');
    expect(after).toContain('gate-plan.pdf');
    expect(after).toContain('Discussion: Crane hours');
    expect(after).toContain('crane-schedule.xlsx');
    expect(after.indexOf('gate-plan.pdf')).toBeLessThan(after.indexOf('Discussion: Crane hours'));
  });

  it('pictures print as thumbnails, at most six per note, then "+N more" with their names', async () => {
    const pic = await jpeg([200, 120, 40]);
    const files: MinutesFile[] = Array.from({ length: 8 }, (_, i) => ({ filename: `site-${i + 1}.jpg`, noteLabel: 'Decision: Use the north gate for deliveries', noteId: 'n1', picture: pic, isPicture: true }));
    const pdf = buildMinutesPdf({ ...base, files });
    expect(MAX_NOTE_PICTURES).toBe(6);
    // The same picture is embedded once by the PDF library; six shown, none for the two more.
    expect(images(pdf)).toBeGreaterThanOrEqual(1);
    const text = inspectPdf(pdf).pages.flat().join('\n');
    expect(text).toContain('+2 more: site-7.jpg, site-8.jpg');
    expect(text).toContain('site-1.jpg');
  });

  it('a picture that could not be read is listed by name', () => {
    const files: MinutesFile[] = [{ filename: 'broken.png', noteLabel: 'Discussion: Crane hours', noteId: 'n2', picture: null, isPicture: true }];
    expect(lines({ ...base, files }).join('\n')).toContain('broken.png');
  });

  it('stays compact: a note with six pictures adds well under a page', async () => {
    const pic = await jpeg([30, 90, 160]);
    const files: MinutesFile[] = Array.from({ length: 6 }, (_, i) => ({ filename: `p${i}.jpg`, noteLabel: 'Discussion: Crane hours', noteId: 'n2', picture: pic, isPicture: true }));
    expect(inspectPdf(buildMinutesPdf({ ...base, files })).pages.length).toBe(inspectPdf(buildMinutesPdf(base)).pages.length);
  });

  it('the Final MOM copy lists them too', () => {
    const files: MinutesFile[] = [{ filename: 'gate-plan.pdf', noteLabel: 'Decision: Use the north gate for deliveries', noteId: 'n1', isPicture: false }];
    const final = { content: { summary: 'Agreed the gate.', discussion: [], decisions: [], risks: [], nextSteps: [] }, status: 'FINAL' as const, approvedByName: 'Olga', approvedAt: '2026-12-14T09:00:00.000Z' };
    const text = lines({ ...base, files, final });
    expect(text).toContain('Attachments');
    expect(text.join('\n')).toContain('gate-plan.pdf');
  });
});
