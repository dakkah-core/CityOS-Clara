import { describe, expect, it } from 'vitest';
import type { Program } from '../../../library/program/model.js';
import { selectMapBranches } from '../../../web/views/program/map-branches.js';
import { NODE_HEIGHT, NODE_WIDTH, revealMapNode } from '../../../web/views/program/map-facts.js';
import { selectProgramItems } from '../../../web/views/program/query.js';

function program(): Program {
  return {
    version: 1,
    sources: [],
    relationships: [],
    items: [
      {
        id: 'child',
        title: 'Needle',
        kind: 'task',
        parent_id: 'root',
        child_inventory: 'complete',
      },
      { id: 'other', title: 'Other root', kind: 'program', child_inventory: 'complete' },
      { id: 'root', title: 'Root', kind: 'program', child_inventory: 'complete' },
    ],
  };
}
function select(data: Program, query = '') {
  return selectProgramItems({ program: data, projection: [], query });
}
describe('Program map branches', () => {
  it('reveals full moved node bounds without changing zoom or moving an already visible node', () => {
    const view = { x: 100, y: 100, width: 500, height: 300 };
    expect(revealMapNode(view, { x: 150, y: 120 })).toEqual(view);
    const next = revealMapNode(view, { x: 550, y: 380 });
    expect(next).toEqual({ ...view, x: 550 + NODE_WIDTH - 500, y: 380 + NODE_HEIGHT - 300 });
    expect(revealMapNode(view, { x: 50, y: 60 })).toEqual({ ...view, x: 50, y: 60 });
  });
  it('keeps manual collapse separate from search paths and focus', () => {
    const data = program();
    const collapsed = new Set(['root']);
    const hidden = selectMapBranches(data, select(data), collapsed, undefined, false, 200);
    expect(hidden.collapsedCount).toBe(1);
    expect(hidden.matchesByLimit).toBe(0);
    const search = selectMapBranches(data, select(data, 'Needle'), collapsed, undefined, true, 200);
    expect(search.program.items.map((item) => item.id)).toEqual(['child', 'root']);
    expect(collapsed.has('root')).toBe(true);
    const focused = selectMapBranches(data, select(data), collapsed, 'other', false, 200);
    expect(focused.outsideFocus).toBe(2);
    expect(focused.matchesByLimit).toBe(0);
    expect(focused.breadcrumb).toEqual(['other']);
    const outside = selectMapBranches(data, select(data, 'Needle'), new Set(), 'other', true, 200);
    expect(outside.focusedMatches).toBe(0);
    expect(outside.program.items).toHaveLength(0);
  });
  it('prioritizes the selected path and counts matching ancestors beyond the cap', () => {
    const data = program();
    data.items.push(
      ...Array.from({ length: 205 }, (_, index) => ({
        id: `n${index}`,
        title: 'Needle',
        kind: 'task',
        parent_id: 'root',
        child_inventory: 'complete' as const,
      })),
    );
    const result = selectMapBranches(data, select(data), new Set(), 'root', false, 200, 'n204');
    expect(result.program.items.map((item) => item.id)).toEqual(
      expect.arrayContaining(['root', 'n204']),
    );
    expect(result.program.items).toHaveLength(200);
    expect(result.matchesByLimit).toBe(7);
    const tiny = selectMapBranches(
      data,
      select(data, 'Needle'),
      new Set(),
      undefined,
      true,
      1,
      'n204',
    );
    expect(tiny.program.items.map((item) => item.id)).toEqual(['n204']);
    expect(tiny.omittedAncestors).toBe(1);
    expect(tiny.matchesByLimit).toBe(205);
  });
  it('bounds traversal of malformed cycles and keeps focus paths finite', () => {
    const data = program();
    // The query evaluator expects a validated portfolio. Exercise the map's defensive
    // traversal separately with an intentionally malformed graph.
    const selection = select(data);
    const root = data.items.find((item) => item.id === 'root');
    if (root === undefined) throw new Error('Missing root');
    root.parent_id = 'child';
    const result = selectMapBranches(data, selection, new Set(), 'root', false, 200);
    expect(result.breadcrumb).toEqual(['child', 'root']);
    expect(result.program.items).toHaveLength(2);
  });
});
