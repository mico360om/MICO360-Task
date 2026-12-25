import { describe, it, expect } from 'vitest';
import { COMMENT_TITLE_MAX, commentTaskDraft } from './comment-task';

const people = [
  { id: 'u1', username: 'sara', name: 'Sara Ali' },
  { id: 'u2', username: 'omar.k', name: 'Omar Khan' },
  { id: 'u3', username: 'noname', name: '' },
];
const draft = (body: string) => commentTaskDraft(body, people);

describe('a new task’s title from a comment', () => {
  it('the comment’s words, without the people it starts with', () => {
    expect(draft('Check the pump').title).toBe('Check the pump');
    expect(draft('@sara @omar.k, check the pump').title).toBe('Check the pump');
    expect(draft('@sara: check the pump').title).toBe('Check the pump');
    expect(draft('@sara and @omar.k please check the pump').title).toBe('Please check the pump');
    expect(draft('- @sara – check the pump').title).toBe('Check the pump');
    expect(draft('@sara iPad for the crew').title).toBe('iPad for the crew');
    expect(draft('check the pump').title).toBe('check the pump');
  });
  it('a person named later in the line stays, by name', () => {
    expect(draft('@sara ask @omar.k for the  keys').title).toBe('Ask Omar Khan for the keys');
    expect(draft('and @sara too').title).toBe('and Sara Ali too');
    expect(draft('Ask @noname').title).toBe('Ask noname');
  });
  it('the first line that says something', () => {
    expect(draft('@sara @omar.k\n\n---\n👍\nOrder the filters\nand the oil').title).toBe('Order the filters');
    expect(draft('\r\n  * Order the filters\r\n').title).toBe('Order the filters');
  });
  it('someone unknown stays as written; an address is no mention; a minus stays', () => {
    expect(draft('@ghost check').title).toBe('@ghost check');
    expect(draft('Write to info@contoso.example').title).toBe('Write to info@contoso.example');
    expect(draft('-5°C in the store').title).toBe('-5°C in the store');
  });
  it('Arabic', () => {
    expect(draft('@sara، افحص المضخة').title).toBe('افحص المضخة');
    expect(draft('@sara و @omar.k افحصا المضخة').title).toBe('افحصا المضخة');
  });
  it('a long line is cut at a word', () => {
    const { title } = draft(`${'check every valve '.repeat(12)}now`);
    expect([...title].length).toBeLessThanOrEqual(COMMENT_TITLE_MAX);
    expect(title).toMatch(/ (check|every|valve)…$/);
    const one = draft('x'.repeat(300)).title;
    expect([...one]).toHaveLength(COMMENT_TITLE_MAX);
    expect([...draft('🔧a'.repeat(200)).title].length).toBeLessThanOrEqual(COMMENT_TITLE_MAX);
  });
  it('nothing to say: no title (the form asks for one)', () => {
    expect(draft('@sara @omar.k').title).toBe('');
    expect(draft('👍 !!').title).toBe('');
  });
});

describe('its description and people', () => {
  it('names side by side get a comma, in the comment’s script', () => {
    expect(draft('@sara @omar.k check it').description).toBe('Sara Ali, Omar Khan check it');
    expect(draft('@sara @omar.k افحصا المضخة').description).toBe('Sara Ali، Omar Khan افحصا المضخة');
  });
  it('the whole comment, names in place of @usernames; everyone mentioned once', () => {
    expect(draft(' @Sara check the pump\n\n- valve 1\n- valve 2 (@omar.k)\n@sara ')).toMatchObject({
      description: 'Sara Ali check the pump\n\n- valve 1\n- valve 2 (Omar Khan)\nSara Ali',
      mentionedIds: ['u1', 'u2'],
    });
  });
});
