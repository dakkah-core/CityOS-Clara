import { describe, expect, it } from 'vitest';
import type { Program } from '../../../library/program/model.js';
import { calculateProgramProgress } from '../../../library/program/progress.js';
import { hierarchyOf, progressText } from '../../../web/views/program/facts.js';

const program: Program = {
  version: 1,
  items: [
    { id: 'root', title: 'Root', kind: 'program', child_inventory: 'complete' },
    {
      id: 'one',
      title: 'One',
      kind: 'task',
      parent_id: 'root',
      child_inventory: 'complete',
      progress: 0,
      weight: 1,
    },
    {
      id: 'two',
      title: 'Two',
      kind: 'task',
      parent_id: 'root',
      child_inventory: 'unknown',
      progress: 100,
      weight: 1,
    },
  ],
  sources: [],
  relationships: [],
};

describe('program hierarchy and progress display', () => {
  it('keeps one primary hierarchy with children under their parent', () => {
    const roots = hierarchyOf(program);
    expect(roots.map((root) => root.item.id)).toEqual(['root']);
    expect(roots[0]?.children.map((child) => child.item.id)).toEqual(['one', 'two']);
  });

  it('shows unknown inventory and known zero distinctly instead of inventing progress', () => {
    const progress = calculateProgramProgress(program);
    expect(progressText(progress.one)).toBe('0%');
    expect(progressText(progress.two)).toBe('Unknown — Child inventory is unknown');
    expect(progressText(progress.root)).toBe('Unknown — A descendant has unknown progress');
    expect(progressText(undefined)).toBe('Unknown — item not found');
  });

  it('does not silently hide an orphan or an unrooted hierarchy cycle', () => {
    const invalid = {
      ...program,
      items: [
        {
          id: 'orphan',
          title: 'Orphan',
          kind: 'task',
          parent_id: 'missing',
          child_inventory: 'unknown' as const,
        },
        { id: 'a', title: 'A', kind: 'task', parent_id: 'b', child_inventory: 'unknown' as const },
        { id: 'b', title: 'B', kind: 'task', parent_id: 'a', child_inventory: 'unknown' as const },
      ],
    };
    expect(hierarchyOf(invalid).map((root) => root.item.id)).toEqual(['orphan', 'a']);
  });
});
