import { describe, it, expect } from 'vitest';
import { IMPORT_FIELDS, IMPORT_KINDS, checkMatches, suggestMatches } from './import-fields';

describe('import fields (3 Dec 2026)', () => {
  it('has the owner’s fields for each kind, with one example in demo names', () => {
    expect(IMPORT_KINDS).toEqual(['tasks', 'users', 'guests', 'projects']);
    expect(IMPORT_FIELDS.tasks.map((f) => f.key)).toEqual(['title', 'description', 'assignees', 'dueDate', 'priority', 'status', 'tags', 'checklist', 'startDate', 'estimatedHours', 'categories']);
    expect(IMPORT_FIELDS.users.map((f) => f.key)).toEqual(['firstName', 'lastName', 'email', 'jobTitle', 'company', 'role', 'department', 'birthday', 'name']);
    expect(IMPORT_FIELDS.guests.map((f) => f.key)).toEqual(['name', 'company', 'designation', 'email', 'phone']);
    expect(IMPORT_FIELDS.projects.map((f) => f.key)).toEqual(['name', 'code', 'company', 'manager', 'startDate', 'targetDate', 'departments']);
    const examples = IMPORT_KINDS.flatMap((k) => IMPORT_FIELDS[k].map((f) => f.example)).join(' ');
    expect(examples).toMatch(/Contoso|Fabrikam|Northwind/);
    expect(examples).not.toMatch(/OXY|Occidental/i);
  });

  it('matches headers by name, case, spaces and punctuation aside, and by common other names', () => {
    expect(suggestMatches('tasks', ['Task title', 'DUE', 'Assigned to', 'Notes', 'Something else', 'Check-list', 'Column'])).toEqual(['title', 'dueDate', 'assignees', 'description', null, 'checklist', 'status']);
    expect(suggestMatches('users', ['E-mail', 'Full name', 'Position', 'Company'])).toEqual(['email', 'name', 'jobTitle', 'company']);
    expect(suggestMatches('users', ['Designation', 'Email'])).toEqual(['jobTitle', 'email']);
    expect(suggestMatches('users', ['Job title', 'Email'])).toEqual(['jobTitle', 'email']);
    expect(suggestMatches('guests', ['Name', 'Organisation', 'Title', 'Mobile', 'Email address'])).toEqual(['name', 'company', 'designation', 'phone', 'email']);
    expect(suggestMatches('projects', ['Project name', 'Project code', 'Project manager', 'Start', 'End date'])).toEqual(['name', 'code', 'manager', 'startDate', 'targetDate']);
  });

  it('gives a field to one column only (the first that matches)', () => {
    expect(suggestMatches('tasks', ['Title', 'Task'])).toEqual(['title', null]);
  });

  it('checks the person’s matches: required fields, a field twice, unknown fields', () => {
    expect(checkMatches('tasks', ['title', null])).toEqual([]);
    expect(checkMatches('tasks', ['description'])).toEqual(['Match a column to Title.']);
    expect(checkMatches('tasks', ['title', 'title'])).toEqual(['Title is matched to more than one column.']);
    expect(checkMatches('tasks', ['title', 'nope'])).toEqual(['“nope” isn’t a field you can import.']);
    // Users: a name in one column, or first and last names.
    expect(checkMatches('users', ['email', 'name'])).toEqual([]);
    expect(checkMatches('users', ['email', 'firstName', 'lastName'])).toEqual([]);
    expect(checkMatches('users', ['email', 'firstName'])).toEqual(['Match a column to Last name (or one column to Full name).']);
    expect(checkMatches('users', ['name'])).toEqual(['Match a column to Email.']);
    expect(checkMatches('projects', ['name'])).toEqual(['Match a column to Code.']);
  });
});
