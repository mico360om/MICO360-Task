import { describe, it, expect } from 'vitest';
import { mergeSet } from './merge-set';

describe('mergeSet (offline assignee / tag merges)', () => {
  it('I add Omar, they removed Sara: both happen', () => {
    const r = mergeSet(['ali'], ['ali', 'sara'], ['omar'], []);
    expect(r.clashes).toEqual([]);
    expect(r.next.sort()).toEqual(['ali', 'omar']);
  });
  it('I add Omar and they removed Omar: a clash', () => {
    const r = mergeSet(['ali'], ['ali', 'omar'], ['omar'], []);
    expect(r.clashes).toEqual([{ id: 'omar', mine: 'add', theirs: 'remove' }]);
    expect(r.next).toEqual(['ali']);
  });
  it('I remove Sara and they re-added Sara: a clash', () => {
    const r = mergeSet(['ali', 'sara'], ['ali'], [], ['sara']);
    expect(r.clashes).toEqual([{ id: 'sara', mine: 'remove', theirs: 'add' }]);
    expect(r.next.sort()).toEqual(['ali', 'sara']);
  });
  it('the same change made by both is no clash and no repeat', () => {
    const r = mergeSet(['ali', 'omar'], ['ali'], ['omar'], []);
    expect(r.clashes).toEqual([]);
    expect(r.next.sort()).toEqual(['ali', 'omar']);
    expect(mergeSet(['ali'], ['ali', 'sara'], [], ['sara']).next).toEqual(['ali']);
  });
  it('non-clashing parts apply even when another id clashes', () => {
    const r = mergeSet(['ali', 'bob'], ['ali', 'bob', 'omar'], ['omar', 'zed'], ['bob']);
    expect(r.clashes).toEqual([{ id: 'omar', mine: 'add', theirs: 'remove' }]);
    expect(r.next.sort()).toEqual(['ali', 'zed']);
  });
});
