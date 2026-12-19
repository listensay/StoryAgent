export function pruneSelectedIds(selected: ReadonlySet<string>, visibleIds: readonly string[]): Set<string> {
  if (!selected.size) return new Set();
  const visible = new Set(visibleIds);
  const next = new Set<string>();
  for (const id of selected) if (visible.has(id)) next.add(id);
  return next;
}

export function toggleSelectedId(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function toggleAllSelectedIds(selected: ReadonlySet<string>, visibleIds: readonly string[]): Set<string> {
  if (!visibleIds.length) return new Set();
  const allSelected = visibleIds.every(id => selected.has(id));
  return allSelected ? new Set() : new Set(visibleIds);
}

export function selectionState(selected: ReadonlySet<string>, visibleIds: readonly string[]) {
  const selectedIds = visibleIds.filter(id => selected.has(id));
  const count = selectedIds.length;
  return {
    selectedIds,
    count,
    allSelected: visibleIds.length > 0 && count === visibleIds.length,
    indeterminate: count > 0 && count < visibleIds.length,
  };
}
