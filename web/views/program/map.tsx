import { useEffect, useId, useMemo, useRef } from 'preact/hooks';
import type { Program } from '../../../library/program/model.js';
import type { calculateProgramProgress } from '../../../library/program/progress.js';
import { Button, EmptyState } from '../../components/ui.js';
import { progressText } from './facts.js';
import {
  layoutProgramMap,
  NODE_HEIGHT,
  NODE_WIDTH,
  panMap,
  revealMapNode,
  type Viewport,
  zoomMap,
  zoomToMapNode,
} from './map-facts.js';
import css from './program.module.css';

interface ProgramMapProps {
  program: Program;
  selected: string | undefined;
  onSelect(id: string): void;
  progress: ReturnType<typeof calculateProgramProgress>;
  matchedIds: ReadonlySet<string>;
  coverage: {
    matchingItems: number;
    renderedMatches: number;
    contextItems: number;
    omittedMatches: number;
    omittedAncestors: number;
  };
  viewport: Viewport | undefined;
  onViewport(next: Viewport): void;
  branches: {
    fullProgram: Program;
    collapsed: ReadonlySet<string>;
    focus: string | undefined;
    breadcrumb: readonly string[];
    children: ReadonlyMap<string, readonly string[]>;
    forced: ReadonlySet<string>;
    collapsedCount: number;
    outsideFocus: number;
    outsideSearch: number;
    omittedByLimit: number;
    matchesByLimit: number;
    focusedMatches: number;
    onFocus(id: string | undefined): void;
    onToggle(id: string): void;
    onExpandAll(): void;
    onCollapseAll(): void;
  };
}

/** Choose visible node boundaries so the arrow points to, not behind, its target. */
function endpoints(from: { x: number; y: number }, to: { x: number; y: number }) {
  if (from.x === to.x) {
    const down = to.y >= from.y;
    return {
      x1: from.x + NODE_WIDTH / 2,
      y1: from.y + (down ? NODE_HEIGHT : 0),
      x2: to.x + NODE_WIDTH / 2,
      y2: to.y + (down ? 0 : NODE_HEIGHT),
    };
  }
  const right = to.x > from.x;
  return {
    x1: from.x + (right ? NODE_WIDTH : 0),
    y1: from.y + NODE_HEIGHT / 2,
    x2: to.x + (right ? 0 : NODE_WIDTH),
    y2: to.y + NODE_HEIGHT / 2,
  };
}

export function ProgramMap({
  program,
  selected,
  onSelect,
  progress,
  matchedIds,
  coverage,
  viewport,
  onViewport,
  branches,
}: ProgramMapProps) {
  const layout = useMemo(() => layoutProgramMap(program), [program]);
  const byId = useMemo(() => new Map(layout.nodes.map((node) => [node.item.id, node])), [layout]);
  const arrow = `program-arrow-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const drag = useRef<{ id: number; x: number; y: number; view: Viewport } | undefined>(undefined);
  const view = viewport ?? layout.fit;
  const previousNode = useRef<{ id: string; x: number; y: number } | undefined>(undefined);
  useEffect(() => {
    const node = selected === undefined ? undefined : byId.get(selected);
    const previous = previousNode.current;
    previousNode.current =
      node === undefined ? undefined : { id: node.item.id, x: node.x, y: node.y };
    if (node === undefined || viewport === undefined) return;
    if (previous?.id === node.item.id && previous.x === node.x && previous.y === node.y) return;
    const next = revealMapNode(viewport, node);
    if (next.x !== viewport.x || next.y !== viewport.y) onViewport(next);
  }, [selected, byId, viewport, onViewport]);
  const move = (dx: number, dy: number) => onViewport(panMap(view, layout.fit, dx, dy));
  const fullById = new Map(branches.fullProgram.items.map((item) => [item.id, item]));
  const selectedChildren =
    selected === undefined ? 0 : (branches.children.get(selected)?.length ?? 0);
  const showCoverage =
    coverage.contextItems > 0 ||
    coverage.omittedMatches > 0 ||
    coverage.omittedAncestors > 0 ||
    layout.relationships.length < layout.totalRelationships;
  const coverageText = (
    <p class={css.muted}>
      Showing {coverage.renderedMatches} of {coverage.matchingItems} matching items and{' '}
      {coverage.contextItems} ancestor context items. {coverage.omittedMatches} matches are not
      shown ({branches.matchesByLimit} by the map limit); {coverage.omittedAncestors} required
      ancestor path nodes are omitted. The map draws recorded links only when both endpoints are
      visible; {layout.relationships.length} of {layout.totalRelationships} recorded relationships
      are shown, within the 400-link limit.
    </p>
  );
  return (
    <div>
      <nav class={css.mapControls} aria-label="Program map branches">
        <Button size="sm" onClick={branches.onExpandAll}>
          Expand all branches
        </Button>
        <Button size="sm" onClick={branches.onCollapseAll}>
          Collapse all branches
        </Button>
        {selected === undefined ? null : (
          <>
            {selectedChildren > 0 ? (
              <button
                type="button"
                aria-expanded={!branches.collapsed.has(selected) || branches.forced.has(selected)}
                disabled={branches.forced.has(selected)}
                onClick={() => branches.onToggle(selected)}
              >
                {branches.collapsed.has(selected) && !branches.forced.has(selected)
                  ? 'Expand'
                  : 'Collapse'}{' '}
                selected branch
              </button>
            ) : null}
            <Button size="sm" onClick={() => branches.onFocus(selected)}>
              Focus selected branch
            </Button>
          </>
        )}
      </nav>
      {branches.focus === undefined ? null : (
        <nav class={css.mapControls} aria-label="Program map focus path">
          <Button size="sm" onClick={() => branches.onFocus(undefined)}>
            All roots
          </Button>
          {branches.breadcrumb.map((id) => (
            <Button key={id} size="sm" onClick={() => branches.onFocus(id)}>
              {fullById.get(id)?.title ?? id}
            </Button>
          ))}
        </nav>
      )}
      {branches.focus !== undefined && branches.focusedMatches === 0 ? (
        <p role="status">
          No search matches in this branch. Choose All roots to see matches elsewhere.
        </p>
      ) : null}
      {branches.collapsedCount +
        branches.outsideFocus +
        branches.outsideSearch +
        branches.omittedByLimit >
      0 ? (
        <p class={css.muted}>
          {branches.collapsedCount} items hidden by collapsed branches; {branches.outsideFocus}{' '}
          outside the focused branch; {branches.outsideSearch} outside the search;{' '}
          {branches.omittedByLimit} omitted by the map limit. Search paths open temporarily. Select
          an item in Table or Hierarchy to focus a branch beyond the map limit.
        </p>
      ) : null}
      <nav class={css.mapControls} aria-label="Map navigation">
        <Button size="sm" onClick={() => onViewport(zoomMap(view, layout.fit, 0.8))}>
          Zoom in
        </Button>
        <Button size="sm" onClick={() => onViewport(zoomMap(view, layout.fit, 1.25))}>
          Zoom out
        </Button>
        <Button size="sm" onClick={() => onViewport(layout.fit)}>
          Fit map
        </Button>
        {selected !== undefined && byId.has(selected) ? (
          <Button
            size="sm"
            onClick={() => {
              const node = byId.get(selected);
              if (node !== undefined) onViewport(zoomToMapNode(layout.fit, node));
            }}
          >
            Zoom to selected item
          </Button>
        ) : null}
        <Button size="sm" onClick={() => move(-view.width / 5, 0)}>
          Pan left
        </Button>
        <Button size="sm" onClick={() => move(view.width / 5, 0)}>
          Pan right
        </Button>
        <Button size="sm" onClick={() => move(0, -view.height / 5)}>
          Pan up
        </Button>
        <Button size="sm" onClick={() => move(0, view.height / 5)}>
          Pan down
        </Button>
      </nav>
      <details class={css.muted}>
        <summary>Map coverage and relationships</summary>
        <p>
          Solid lines show primary parents; dashed arrows show recorded directed relationships.
          Select a node for accessible details and links. Drag the background or use the navigation
          buttons.
        </p>
        {!showCoverage && coverageText}
      </details>
      {showCoverage && coverageText}
      {layout.nodes.length === 0 ? (
        <EmptyState title="No items in this map scope.">
          Return to all roots or clear the search.
        </EmptyState>
      ) : (
        /* biome-ignore lint/a11y/useSemanticElements: An SVG group keeps its interactive nodes available to assistive technology. */
        <svg
          class={css.mapCanvas}
          role="group"
          aria-label="Program map. Nodes can be selected with Enter or Space."
          viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, view };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (start === undefined || start.id !== event.pointerId) return;
            const box = event.currentTarget.getBoundingClientRect();
            if (box.width <= 0 || box.height <= 0) return;
            const dx = -((event.clientX - start.x) * start.view.width) / box.width;
            const dy = -((event.clientY - start.y) * start.view.height) / box.height;
            onViewport(panMap(start.view, layout.fit, dx, dy));
          }}
          onPointerUp={(event) => {
            if (drag.current?.id === event.pointerId) drag.current = undefined;
          }}
          onPointerCancel={() => {
            drag.current = undefined;
          }}
        >
          <defs>
            <marker
              id={arrow}
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="4"
              orient="auto"
              markerUnits="strokeWidth"
            >
              <path class={css.mapArrow} d="M 0 0 L 8 4 L 0 8 z" />
            </marker>
          </defs>
          {layout.parents.map((edge) => {
            const from = byId.get(edge.from);
            const to = byId.get(edge.to);
            if (from === undefined || to === undefined) return null;
            const line = endpoints(from, to);
            return <line key={`parent:${edge.from}:${edge.to}`} class={css.mapParent} {...line} />;
          })}
          {layout.relationships.map((edge) => {
            const from = byId.get(edge.from_id);
            const to = byId.get(edge.to_id);
            if (from === undefined || to === undefined) return null;
            const line = endpoints(from, to);
            return (
              <g key={edge.id}>
                <line class={css.mapRelationship} {...line} markerEnd={`url(#${arrow})`} />
                <text
                  class={css.mapEdgeLabel}
                  x={(line.x1 + line.x2) / 2}
                  y={(line.y1 + line.y2) / 2}
                >
                  {edge.kind}
                </text>
              </g>
            );
          })}
          {layout.nodes.map(({ item, x, y }) => {
            const text = progressText(progress[item.id]);
            const title = item.title.length > 25 ? `${item.title.slice(0, 24)}…` : item.title;
            const progressLabel = text.length > 29 ? `${text.slice(0, 28)}…` : text;
            const itemId = item.id.length > 28 ? `${item.id.slice(0, 27)}…` : item.id;
            const contextOnly = !matchedIds.has(item.id);
            const metadata = `${contextOnly ? 'Context · ' : ''}${item.kind} · ${progressLabel}`;
            return (
              <g key={item.id}>
                <rect
                  class={`${css.mapNode} ${selected === item.id ? css.mapSelected : ''}`}
                  x={x}
                  y={y}
                  width={NODE_WIDTH}
                  height={NODE_HEIGHT}
                  rx="8"
                />
                <foreignObject x={x} y={y} width={NODE_WIDTH} height={NODE_HEIGHT}>
                  <button
                    type="button"
                    class={css.mapButton}
                    title={`${item.title} (${item.id}) · ${text}`}
                    aria-label={`${title} ${metadata} ${itemId}${contextOnly ? ' — ancestor context only, not a search match' : ''}. Full title: ${item.title}`}
                    aria-pressed={selected === item.id}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={() => onSelect(item.id)}
                  >
                    <span class={css.mapNodeTitle}>{title} </span>
                    <span class={css.mapNodeMeta}>{metadata} </span>
                    <span class={css.mapNodeMeta}>{itemId}</span>
                  </button>
                </foreignObject>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}
