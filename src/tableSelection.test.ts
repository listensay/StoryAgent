import { describe, expect, it } from 'vitest';
import { pruneSelectedIds, selectionState, toggleAllSelectedIds, toggleSelectedId } from './tableSelection';

describe('tableSelection', () => {
  it('toggles single items and derives selection state accurately', () => {
    const visible = ['a', 'b', 'c'];
    let selected = toggleSelectedId(new Set(), 'a');
    expect(selectionState(selected, visible)).toEqual({
      selectedIds: ['a'],
      count: 1,
      allSelected: false,
      indeterminate: true,
    });

    selected = toggleSelectedId(selected, 'a');
    expect(selectionState(selected, visible)).toEqual({
      selectedIds: [],
      count: 0,
      allSelected: false,
      indeterminate: false,
    });
  });

  it('toggles all visible items cleanly and handles empty lists', () => {
    const visible = ['a', 'b'];
    const all = toggleAllSelectedIds(new Set(['a']), visible);
    expect(selectionState(all, visible)).toEqual({
      selectedIds: ['a', 'b'],
      count: 2,
      allSelected: true,
      indeterminate: false,
    });

    const cleared = toggleAllSelectedIds(all, visible);
    expect(selectionState(cleared, visible)).toEqual({
      selectedIds: [],
      count: 0,
      allSelected: false,
      indeterminate: false,
    });

    expect(selectionState(toggleAllSelectedIds(new Set(['x']), []), [])).toEqual({
      selectedIds: [],
      count: 0,
      allSelected: false,
      indeterminate: false,
    });
  });

  it('prunes hidden or deleted IDs from selection', () => {
    const pruned = pruneSelectedIds(new Set(['a', 'b', 'hidden']), ['b', 'c']);
    expect([...pruned]).toEqual(['b']);
  });
});
