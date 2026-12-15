import { describe, expect, it } from 'vitest';
import type { Program } from '../../../library/program/model.js';
import {
  layoutProgramMap,
  MAP_NODE_LIMIT,
  MAP_RELATIONSHIP_LIMIT,
  panMap,
  zoomMap,
  zoomToMapNode,
} from '../../../web/views/program/map-facts.js';

describe('program map layout and navigation', () => {
  it('centres parents over ordered leaf rows independently of file order and bounds cycles', () => {
    const data: Program = {
      version: 1,
      sources: [],
      relationships: [],
      items: [
        { id: 'a', title: 'A', kind: 'task', parent_id: 'root', child_inventory: 'complete' },
        { id: 'b', title: 'B', kind: 'task', parent_id: 'root', child_inventory: 'complete' },
        { id: 'root', title: 'Root', kind: 'program', child_inventory: 'complete' },
        { id: 'other', title: 'Other', kind: 'program', child_inventory: 'complete' },
      ],
    };
    const positions = new Map(layoutProgramMap(data).nodes.map((node) => [node.item.id, node]));
    const root = positions.get('root');
    const a = positions.get('a');
    const b = positions.get('b');
    expect(root?.y).toBe(((a?.y ?? 0) + (b?.y ?? 0)) / 2);
    expect(positions.get('other')?.y).toBeGreaterThan(b?.y ?? 0);
    if (root === undefined) throw new Error('Missing root');
    data.items = data.items.map((item) =>
      item.id === 'root' ? { ...item, parent_id: 'a' } : item,
    );
    expect(layoutProgramMap(data).nodes).toHaveLength(4);
  });
  const program: Program = {
    version: 1,
    items: [
      { id: 'parent', title: 'Parent', kind: 'program', child_inventory: 'complete' },
      {
        id: 'child',
        title: 'Child',
        kind: 'task',
        parent_id: 'parent',
        child_inventory: 'unknown',
      },
      { id: 'other', title: 'Other', kind: 'task', child_inventory: 'unknown' },
    ],
    sources: [],
    relationships: [{ id: 'r', from_id: 'child', to_id: 'other', kind: 'blocks' }],
  };

  it('draws only the recorded parent and relationship, preserving direction', () => {
    const layout = layoutProgramMap(program);
    expect(layout.parents).toEqual([{ from: 'parent', to: 'child' }]);
    expect(layout.relationships).toEqual([
      { id: 'r', from_id: 'child', to_id: 'other', kind: 'blocks' },
    ]);
    expect(layout.nodes.find((node) => node.item.id === 'child')?.x).toBeGreaterThan(
      layout.nodes[0]?.x ?? 0,
    );
  });

  it('bounds nodes and relationships and reports the full input counts', () => {
    const items = Array.from({ length: MAP_NODE_LIMIT + 2 }, (_, index) => ({
      id: `item-${index}`,
      title: `Item ${index}`,
      kind: 'task',
      child_inventory: 'unknown' as const,
    }));
    const relationships = Array.from({ length: MAP_RELATIONSHIP_LIMIT + 2 }, (_, index) => ({
      id: `r-${index}`,
      from_id: 'item-0',
      to_id: 'item-1',
      kind: 'relates',
    }));
    relationships.push({
      id: 'hidden',
      from_id: 'item-0',
      to_id: `item-${MAP_NODE_LIMIT}`,
      kind: 'blocks',
    });
    const layout = layoutProgramMap({ version: 1, items, sources: [], relationships });
    expect(layout.nodes).toHaveLength(MAP_NODE_LIMIT);
    expect(layout.relationships).toHaveLength(MAP_RELATIONSHIP_LIMIT);
    expect(layout.totalItems).toBe(MAP_NODE_LIMIT + 2);
    expect(layout.totalRelationships).toBe(MAP_RELATIONSHIP_LIMIT + 3);
    expect(layout.relationships.some((edge) => edge.id === 'hidden')).toBe(false);
  });

  it('bounds zoom and pan and keeps fit finite, including for empty input', () => {
    const fit = layoutProgramMap({ version: 1, items: [], sources: [], relationships: [] }).fit;
    const zoomed = zoomMap(fit, fit, 0.00001);
    expect(zoomed.width).toBeCloseTo(fit.width * 0.02);
    expect(zoomed.height).toBeCloseTo(fit.height * 0.02);
    const moved = panMap(fit, fit, 1e20, -1e20);
    expect(moved.x).toBe(fit.x + fit.width * 2);
    expect(moved.y).toBe(fit.y - fit.height * 2);
  });

  it('keeps a deep or wide map zoomable to a selected readable node', () => {
    const items = Array.from({ length: 200 }, (_, index) => ({
      id: `n${index}`,
      title: `Node ${index}`,
      kind: 'task',
      child_inventory: 'complete' as const,
      ...(index > 0 && { parent_id: `n${index - 1}` }),
    }));
    const layout = layoutProgramMap({ version: 1, items, sources: [], relationships: [] });
    const last = layout.nodes[199];
    if (last === undefined) throw new Error('Missing node');
    const view = zoomToMapNode(layout.fit, last);
    expect(view.width).toBeLessThanOrEqual(640);
    expect(view.x).toBeLessThan(last.x);
    expect(view.x + view.width).toBeGreaterThan(last.x + 210);
    expect(zoomMap(layout.fit, layout.fit, 0.00001).width).toBeLessThanOrEqual(360);
  });
});
