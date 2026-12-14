import type { Program, ProgramItem } from '../../../library/program/model.js';
import { formatProgramProgress } from '../../../library/program/progress.js';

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

/** Never substitute a missing progress value with zero or with a ticket status. */
export const progressText = formatProgramProgress;
