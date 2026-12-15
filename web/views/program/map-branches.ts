import type { Program } from '../../../library/program/model.js';
import type { ProgramSelection } from './query.js';

/** Apply focus and manual collapse to the full hierarchy before bounding the drawing. */
export function selectMapBranches(
  program: Program,
  selection: ProgramSelection,
  collapsed: ReadonlySet<string>,
  focus: string | undefined,
  searching: boolean,
  limit: number,
  selected?: string,
) {
  const byId = new Map(program.items.map((item) => [item.id, item]));
  const children = new Map<string, string[]>();
  for (const item of program.items) {
    if (item.parent_id == null || !byId.has(item.parent_id)) continue;
    const siblings = children.get(item.parent_id) ?? [];
    siblings.push(item.id);
    children.set(item.parent_id, siblings);
  }
  const root = focus !== undefined && byId.has(focus) ? focus : undefined;
  const inFocus = new Set<string>();
  const walk = (start: string, into: Set<string>, stop: (id: string) => boolean) => {
    const stack = [start];
    while (stack.length > 0) {
      const id = stack.pop();
      if (id === undefined || into.has(id)) continue;
      into.add(id);
      if (!stop(id)) for (const child of children.get(id) ?? []) stack.push(child);
    }
  };
  if (root !== undefined) walk(root, inFocus, () => false);
  else for (const item of program.items) inFocus.add(item.id);
  const eligible = new Set<string>();
  for (const id of inFocus)
    if (!searching || selection.matchIds.has(id) || selection.contextIds.has(id)) eligible.add(id);
  const visible = new Set<string>();
  const stop = (id: string) => collapsed.has(id) && !(searching && selection.ancestorIds.has(id));
  if (root !== undefined) walk(root, visible, stop);
  else {
    for (const item of program.items)
      if (item.parent_id == null || !byId.has(item.parent_id)) walk(item.id, visible, stop);
    // Malformed cycles are not traversed as roots; keep their omission explicit.
  }
  const candidates = new Set([...visible].filter((id) => eligible.has(id)));
  const chosen = new Set<string>();
  if (root !== undefined && candidates.has(root) && limit > 0) chosen.add(root);
  const addPath = (id: string) => {
    const seen = new Set<string>();
    let cursor = byId.get(id);
    while (
      cursor !== undefined &&
      candidates.has(cursor.id) &&
      !seen.has(cursor.id) &&
      chosen.size < limit
    ) {
      seen.add(cursor.id);
      chosen.add(cursor.id);
      if (cursor.id === root || cursor.parent_id == null) break;
      cursor = byId.get(cursor.parent_id);
    }
  };
  if (selected !== undefined && candidates.has(selected)) addPath(selected);
  for (const item of selection.matches)
    if (chosen.size < limit && candidates.has(item.id)) addPath(item.id);
  for (const item of program.items)
    if (chosen.size < limit && candidates.has(item.id)) chosen.add(item.id);
  const renderedMatches = [...chosen].filter((id) => selection.matchIds.has(id)).length;
  const context = chosen.size - renderedMatches;
  const needed = new Set<string>();
  for (const id of chosen) {
    let cursor = byId.get(id);
    const seen = new Set<string>([id]);
    while (cursor?.id !== root && cursor?.parent_id != null && !seen.has(cursor.parent_id)) {
      seen.add(cursor.parent_id);
      if (root !== undefined && !inFocus.has(cursor.parent_id)) break;
      needed.add(cursor.parent_id);
      cursor = byId.get(cursor.parent_id);
    }
  }
  const omittedAncestors = [...needed].filter((id) => !chosen.has(id)).length;
  const breadcrumb: string[] = [];
  const seen = new Set<string>();
  let cursor = root === undefined ? undefined : byId.get(root);
  while (cursor !== undefined && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    breadcrumb.unshift(cursor.id);
    cursor = cursor.parent_id == null ? undefined : byId.get(cursor.parent_id);
  }
  return {
    program: { ...program, items: program.items.filter((item) => chosen.has(item.id)) },
    renderedMatches,
    context,
    omittedAncestors,
    breadcrumb,
    children,
    root,
    collapsedCount: [...eligible].filter((id) => !visible.has(id)).length,
    outsideFocus: program.items.length - inFocus.size,
    outsideSearch: inFocus.size - eligible.size,
    omittedByLimit: candidates.size - chosen.size,
    matchesByLimit: [...candidates].filter((id) => selection.matchIds.has(id) && !chosen.has(id))
      .length,
    focusedMatches: [...inFocus].filter((id) => selection.matchIds.has(id)).length,
  };
}
