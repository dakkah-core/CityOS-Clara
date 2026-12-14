import type { Program, ProgramItem, ProgramRelationship } from '../../../library/program/model.js';

export const MAP_NODE_LIMIT = 200;
export const MAP_RELATIONSHIP_LIMIT = 400;
export const NODE_WIDTH = 210;
export const NODE_HEIGHT = 72;
const COLUMN = 260;
const ROW = 98;
const MARGIN = 50;
const ASPECT = 8 / 5;

export interface MapNode {
  item: ProgramItem;
  x: number;
  y: number;
}
export interface MapParent {
  from: string;
  to: string;
}
export interface ProgramMapLayout {
  nodes: MapNode[];
  parents: MapParent[];
  relationships: ProgramRelationship[];
  totalItems: number;
  totalParents: number;
  totalRelationships: number;
  fit: Viewport;
}
export interface Viewport {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Display only selected file records; never synthesize an edge for a missing endpoint. */
export function layoutProgramMap(program: Program): ProgramMapLayout {
  const visible = program.items.slice(0, MAP_NODE_LIMIT);
  const byId = new Map(visible.map((item) => [item.id, item]));
  const depthOf = (item: ProgramItem) => {
    let depth = 0;
    let cursor = item;
    const seen = new Set([item.id]);
    while (cursor.parent_id != null) {
      const parent = byId.get(cursor.parent_id);
      if (parent === undefined || seen.has(parent.id)) break;
      seen.add(parent.id);
      depth += 1;
      cursor = parent;
    }
    return depth;
  };
  const nodes = visible.map((item, index) => ({ item, x: depthOf(item) * COLUMN, y: index * ROW }));
  const parents = visible.flatMap((item) =>
    item.parent_id != null && byId.has(item.parent_id)
      ? [{ from: item.parent_id, to: item.id }]
      : [],
  );
  const relationships = program.relationships
    .filter((relation) => byId.has(relation.from_id) && byId.has(relation.to_id))
    .slice(0, MAP_RELATIONSHIP_LIMIT);
  const contentWidth = Math.max(640, ...nodes.map((node) => node.x + NODE_WIDTH + 2 * MARGIN));
  const contentHeight = Math.max(400, ...nodes.map((node) => node.y + NODE_HEIGHT + 2 * MARGIN));
  const width = Math.max(contentWidth, contentHeight * ASPECT);
  const height = width / ASPECT;
  return {
    nodes,
    parents,
    relationships,
    totalItems: program.items.length,
    totalParents: program.items.filter((item) => item.parent_id != null).length,
    totalRelationships: program.relationships.length,
    fit: { x: -MARGIN, y: -MARGIN, width, height },
  };
}

/** Bound zoom to a small, finite range around the initial fit and keep its centre stable. */
export function zoomMap(view: Viewport, fit: Viewport, factor: number): Viewport {
  const ratio = Math.max(0.02, Math.min(4, (view.width * factor) / fit.width));
  const width = fit.width * ratio;
  const height = fit.height * ratio;
  return {
    x: view.x + (view.width - width) / 2,
    y: view.y + (view.height - height) / 2,
    width,
    height,
  };
}

/** Bound panning so the map remains recoverable even with repeated input. */
export function panMap(view: Viewport, fit: Viewport, dx: number, dy: number): Viewport {
  const x = Math.max(fit.x - fit.width * 2, Math.min(fit.x + fit.width * 2, view.x + dx));
  const y = Math.max(fit.y - fit.height * 2, Math.min(fit.y + fit.height * 2, view.y + dy));
  return { ...view, x, y };
}
