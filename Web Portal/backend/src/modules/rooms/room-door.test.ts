import { describe, it, expect } from 'vitest';
import { bookNowChoices, bookerCompany, doorHomeCompany, doorProject } from './room-door';

// QA 1.28 #6: the door offers only Book now lengths that fit (never one silently cut short); with less than the
// shortest option free it offers "Book until <time>" with the real end, or nothing under the shortest booking.
const start = new Date('2027-01-12T05:00:00Z');
const freeFor = (minutes: number) => (end: Date) => end.getTime() - start.getTime() <= minutes * 60_000;

describe('bookNowChoices', () => {
  // Owner, 5 Dec 2026: 15 min, 30 min, 45 min, 1 hour, 1.5 hours and 2 hours.
  it('two free hours or more: all six lengths', () => {
    expect(bookNowChoices(start, () => true)).toEqual({ lengths: [15, 30, 45, 60, 90, 120], until: null });
    expect(bookNowChoices(start, freeFor(100))).toEqual({ lengths: [15, 30, 45, 60, 90], until: null });
  });

  it('only the lengths that fit', () => {
    expect(bookNowChoices(start, freeFor(45))).toEqual({ lengths: [15, 30, 45], until: null });
    expect(bookNowChoices(start, freeFor(40))).toEqual({ lengths: [15, 30], until: null });
    expect(bookNowChoices(start, freeFor(20))).toEqual({ lengths: [15], until: null });
  });

  it('less than 15 minutes free: "until" the real end', () => {
    expect(bookNowChoices(start, freeFor(7))).toEqual({ lengths: [], until: new Date('2027-01-12T05:07:00Z') });
  });

  it('under the shortest booking: nothing', () => {
    expect(bookNowChoices(start, freeFor(4))).toEqual({ lengths: [], until: null });
    expect(bookNowChoices(start, freeFor(7), 10)).toEqual({ lengths: [], until: null });
  });

  it('the room’s shortest booking drops the shorter lengths; "until" only when no length is left', () => {
    expect(bookNowChoices(start, () => true, 30)).toEqual({ lengths: [30, 45, 60, 90, 120], until: null });
    expect(bookNowChoices(start, freeFor(25), 20)).toEqual({ lengths: [], until: new Date('2027-01-12T05:25:00Z') });
  });
});

// Door design (4 Dec): each booking carries the booker's company (its name and logo) — never for a private one.
describe('bookerCompany', () => {
  const contoso = { id: 'c1', name: 'Contoso', logoUrl: '/uploads/company-logos/c1.png' };
  const fabrikam = { id: 'c2', name: 'Fabrikam', logoUrl: null };
  const northwind = { id: 'c3', name: 'Northwind', logoUrl: 'https://cdn.example.com/n.png' };

  it('a meeting: its project’s main company, else the meeting’s own company', () => {
    expect(bookerCompany({ projectCompany: contoso, meetingCompany: fabrikam, organizerPrimary: northwind })).toEqual(contoso);
    expect(bookerCompany({ projectCompany: null, meetingCompany: fabrikam, organizerPrimary: northwind })).toEqual(fabrikam);
  });

  it('otherwise the organizer’s main company, else their only company', () => {
    expect(bookerCompany({ organizerPrimary: northwind, organizerCompanies: [contoso, fabrikam] })).toEqual(northwind);
    expect(bookerCompany({ organizerCompanies: [fabrikam] })).toEqual(fabrikam);
    expect(bookerCompany({ organizerCompanies: [contoso, fabrikam] })).toBeNull();
  });

  it('a room booking made for a company (owner, 5 Dec 2026): that company, before the organizer’s', () => {
    expect(bookerCompany({ bookingCompany: fabrikam, organizerPrimary: northwind })).toEqual(fabrikam);
    expect(bookerCompany({ private: true, bookingCompany: fabrikam })).toBeNull();
  });

  it('none for a private booking or one made at the door', () => {
    expect(bookerCompany({ private: true, projectCompany: contoso })).toBeNull();
    expect(bookerCompany({ atDoor: true, organizerPrimary: contoso })).toBeNull();
  });

  it('only a stored logo (/uploads/…) or a web address is kept', () => {
    expect(bookerCompany({ organizerPrimary: { id: 'x', name: 'X', logoUrl: 'javascript:alert(1)' } })).toEqual({ id: 'x', name: 'X', logoUrl: null });
    expect(bookerCompany({ organizerPrimary: { id: 'x', name: 'X', logoUrl: '/etc/passwd' } })).toEqual({ id: 'x', name: 'X', logoUrl: null });
    expect(bookerCompany({ organizerPrimary: northwind })).toEqual(northwind);
  });
});

// Owner, 5 Dec 2026: "If project is selected that show on Room Screen also" — the booking's project, else its
// meeting's; never for a private booking or one made at the door.
describe('doorProject', () => {
  it('the booking’s project, else the meeting’s, else none', () => {
    expect(doorProject({ bookingProject: 'Harbour fit-out', meetingProject: 'Other' })).toBe('Harbour fit-out');
    expect(doorProject({ bookingProject: null, meetingProject: 'Plant upgrade' })).toBe('Plant upgrade');
    expect(doorProject({})).toBeNull();
  });
  it('hidden for a private booking or one made at the door', () => {
    expect(doorProject({ private: true, bookingProject: 'Harbour fit-out' })).toBeNull();
    expect(doorProject({ atDoor: true, bookingProject: 'Harbour fit-out' })).toBeNull();
  });
});

// 1.34.0 door design: the building's home company (its name and logo) is the door's brand; none: the MICO360 logo.
describe('doorHomeCompany', () => {
  it('the company with a stored logo or a web address', () => {
    expect(doorHomeCompany({ id: 'c1', name: 'Contoso', logoUrl: '/uploads/company-logos/c1.png' })).toEqual({ id: 'c1', name: 'Contoso', logoUrl: '/uploads/company-logos/c1.png' });
    expect(doorHomeCompany({ id: 'c3', name: 'Northwind', logoUrl: 'https://cdn.example.com/n.png' })).toEqual({ id: 'c3', name: 'Northwind', logoUrl: 'https://cdn.example.com/n.png' });
  });

  it('any other logo address is dropped; no company: null', () => {
    expect(doorHomeCompany({ id: 'x', name: 'Acme', logoUrl: 'javascript:alert(1)' })).toEqual({ id: 'x', name: 'Acme', logoUrl: null });
    expect(doorHomeCompany({ id: 'x', name: 'Acme', logoUrl: null })).toEqual({ id: 'x', name: 'Acme', logoUrl: null });
    expect(doorHomeCompany(null)).toBeNull();
  });
});
