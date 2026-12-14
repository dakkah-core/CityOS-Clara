import type { Program, ProgramItem } from './model.js';

export type ProgressReason =
  | 'known'
  | 'incomplete_children'
  | 'unknown_children'
  | 'missing_progress'
  | 'missing_weight'
  | 'unknown_descendant';

export interface ProgramProgress {
  value: number | null;
  reason: ProgressReason;
  child_count: number;
  total_weight: number | null;
}

const PROGRESS_REASON_TEXT: Record<ProgressReason, string> = {
  known: '',
  incomplete_children: 'Child inventory is incomplete',
  unknown_children: 'Child inventory is unknown',
  missing_progress: 'Progress is not recorded',
  missing_weight: 'A required weight is unknown',
  unknown_descendant: 'A descendant has unknown progress',
};

/** The single displayed form used by Program views and Program query matching. */
export function formatProgramProgress(progress: ProgramProgress | undefined): string {
  if (progress === undefined) return 'Unknown — item not found';
  if (progress.value === null) {
    return `Unknown — ${PROGRESS_REASON_TEXT[progress.reason] ?? 'progress is unavailable'}`;
  }
  return `${Number(progress.value.toFixed(2))}%`;
}

/**
 * Computes only over the primary parent relation, never secondary associations. A value is
 * available only with confirmed child inventory and known required values. No result is
 * rounded; rounding belongs to a presentation. This function never mutates the input.
 * The caller must validate the file at its trust boundary before passing it here.
 */
export function calculateProgramProgress(input: Program): Record<string, ProgramProgress> {
  const program = input;
  const children = new Map<string, ProgramItem[]>();
  for (const item of program.items) {
    if (item.parent_id != null) {
      const siblings = children.get(item.parent_id) ?? [];
      siblings.push(item);
      children.set(item.parent_id, siblings);
    }
  }

  const results = new Map<string, ProgramProgress>();
  // Process children before parents without recursion, including very deep hierarchies.
  for (const item of program.items) {
    if (results.has(item.id)) continue;
    const stack: Array<{ item: ProgramItem; ready: boolean }> = [{ item, ready: false }];
    while (stack.length > 0) {
      const entry = stack.pop();
      if (entry === undefined || results.has(entry.item.id)) continue;
      const descendants = children.get(entry.item.id) ?? [];
      if (!entry.ready) {
        stack.push({ item: entry.item, ready: true });
        for (const child of descendants) {
          if (!results.has(child.id)) stack.push({ item: child, ready: false });
        }
        continue;
      }
      const count = descendants.length;
      if (entry.item.child_inventory !== 'complete') {
        results.set(entry.item.id, {
          value: null,
          reason:
            entry.item.child_inventory === 'incomplete'
              ? 'incomplete_children'
              : 'unknown_children',
          child_count: count,
          total_weight: null,
        });
      } else if (count === 0) {
        const value = entry.item.progress ?? null;
        results.set(entry.item.id, {
          value,
          reason: value === null ? 'missing_progress' : 'known',
          child_count: 0,
          total_weight: null,
        });
      } else if (descendants.some((child) => child.weight == null)) {
        results.set(entry.item.id, {
          value: null,
          reason: 'missing_weight',
          child_count: count,
          total_weight: null,
        });
      } else {
        let weight = 0;
        let weighted = 0;
        let scaledWeight = 0;
        // Scaling first prevents valid tiny weights from underflowing when multiplied by a
        // percentage. It also avoids spreading an arbitrarily large child list into Math.max.
        let largestWeight = 0;
        for (const child of descendants) {
          largestWeight = Math.max(largestWeight, child.weight as number);
        }
        let unknown = false;
        for (const child of descendants) {
          // All weights were checked above. validateProgram rejects non-finite and non-positive weights.
          const childWeight = child.weight as number;
          weight += childWeight;
          const scaled = childWeight / largestWeight;
          scaledWeight += scaled;
          const childValue = results.get(child.id)?.value;
          if (childValue == null) unknown = true;
          else weighted += scaled * childValue;
        }
        results.set(entry.item.id, {
          value: unknown ? null : weighted / scaledWeight,
          reason: unknown ? 'unknown_descendant' : 'known',
          child_count: count,
          total_weight: weight,
        });
      }
    }
  }
  // Object.fromEntries also safely stores IDs such as "__proto__" as ordinary own keys.
  return Object.fromEntries(results);
}
