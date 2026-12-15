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

/** Translate just enough to reveal a moved node, retaining the current zoom. */
export function revealMapNode(view: Viewport, node: Pick<MapNode, 'x' | 'y'>): Viewport {
  const x =
    view.width < NODE_WIDTH
      ? node.x + (NODE_WIDTH - view.width) / 2
      : node.x < view.x
        ? node.x
        : Math.max(view.x, node.x + NODE_WIDTH - view.width);
  const y =
    view.height < NODE_HEIGHT
      ? node.y + (NODE_HEIGHT - view.height) / 2
      : node.y < view.y
        ? node.y
        : Math.max(view.y, node.y + NODE_HEIGHT - view.height);
  return { ...view, x, y };
}

/** Display only selected file records; never synthesize an edge for a missing endpoint. */
export function layoutProgramMap(program: Program): ProgramMapLayout {
  const visible = program.items.slice(0, MAP_NODE_LIMIT);
  const byId = new Map(visible.map((item) => [item.id, item]));
  const children = new Map<string, string[]>();
  const roots: string[] = [];
  for (const item of visible) {
    if (item.parent_id == null || !byId.has(item.parent_id)) roots.push(item.id);
    else {
      const siblings = children.get(item.parent_id) ?? [];
      siblings.push(item.id);
      children.set(item.parent_id, siblings);
    }
  }
  // Place leaves in file order and parents at their children's midpoint. The fallback roots
  // keep malformed cycles finite without inventing a parent edge or changing recorded data.
  const positions = new Map<string, { x: number; y: number }>();
  const visited = new Set<string>();
  let leaf = 0;
  for (const root of [...roots, ...visible.map((item) => item.id)]) {
    if (visited.has(root)) continue;
    const stack = [{ id: root, depth: 0, exit: false, children: [] as string[] }];
    while (stack.length > 0) {
      const frame = stack.pop();
      if (frame === undefined) continue;
      if (!frame.exit) {
        if (visited.has(frame.id)) continue;
        visited.add(frame.id);
        const descendants = (children.get(frame.id) ?? []).filter((id) => !visited.has(id));
        stack.push({ ...frame, exit: true, children: descendants });
        for (const id of [...descendants].reverse())
          stack.push({ id, depth: frame.depth + 1, exit: false, children: [] });
      } else {
        const ys = frame.children.flatMap((id) => {
          const position = positions.get(id);
          return position === undefined ? [] : [position.y];
        });
        const y = ys.length === 0 ? leaf++ * ROW : ((ys[0] ?? 0) + (ys[ys.length - 1] ?? 0)) / 2;
        positions.set(frame.id, { x: frame.depth * COLUMN, y });
      }
    }
  }
  const nodes = visible.map((item) => ({ item, ...(positions.get(item.id) ?? { x: 0, y: 0 }) }));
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
  // Even a deep tree must be zoomable to a readable node size.
  const minimum = Math.min(0.02, 360 / fit.width);
  const ratio = Math.max(minimum, Math.min(4, (view.width * factor) / fit.width));
  const width = fit.width * ratio;
  const height = fit.height * ratio;
  return {
    x: view.x + (view.width - width) / 2,
    y: view.y + (view.height - height) / 2,
    width,
    height,
  };
}

export function zoomToMapNode(fit: Viewport, node: Pick<MapNode, 'x' | 'y'>): Viewport {
  const width = Math.min(fit.width * 4, 640);
  const height = width / ASPECT;
  return {
    x: node.x + NODE_WIDTH / 2 - width / 2,
    y: node.y + NODE_HEIGHT / 2 - height / 2,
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
