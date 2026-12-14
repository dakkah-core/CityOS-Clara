import type { Program, ProgramItem } from '../../../library/program/model.js';
import type { calculateProgramProgress } from '../../../library/program/progress.js';

export interface ProgramNode {
  item: ProgramItem;
  children: ProgramNode[];
}

/** A hierarchy contains every item at most once, even for malformed cyclic input. */
export function hierarchyOf(program: Program): ProgramNode[] {
  const nodes = new Map<string, ProgramNode>();
  for (const item of program.items) {
    if (!nodes.has(item.id)) nodes.set(item.id, { item, children: [] });
  }
  const roots: ProgramNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.item.parent_id == null ? undefined : nodes.get(node.item.parent_id);
    if (parent === undefined || parent === node) roots.push(node);
    else parent.children.push(node);
  }
  // Include unrooted cycles as a visible conflict, rather than silently hiding their records.
  const seen = new Set<string>();
  const visit = (node: ProgramNode) => {
    const pending = [node];
    while (pending.length > 0) {
      const next = pending.pop();
      if (next === undefined || seen.has(next.item.id)) continue;
      seen.add(next.item.id);
      pending.push(...next.children);
    }
  };
  for (const root of roots) visit(root);
  for (const node of nodes.values()) {
    if (!seen.has(node.item.id)) {
      roots.push(node);
      visit(node);
    }
  }
  return roots;
}

const reasons: Record<string, string> = {
  incomplete_children: 'Child inventory is incomplete',
  unknown_children: 'Child inventory is unknown',
  missing_progress: 'Progress is not recorded',
  missing_weight: 'A required weight is unknown',
  unknown_descendant: 'A descendant has unknown progress',
};

/** Never substitute a missing progress value with zero or with a ticket status. */
export function progressText(
  progress: ReturnType<typeof calculateProgramProgress>[string] | undefined,
): string {
  if (progress === undefined) return 'Unknown — item not found';
  if (progress.value === null)
    return `Unknown — ${reasons[progress.reason] ?? 'progress is unavailable'}`;
  return `${Number(progress.value.toFixed(2))}%`;
}
