import { useId, useMemo, useRef } from 'preact/hooks';
import type { Program } from '../../../library/program/model.js';
import type { calculateProgramProgress } from '../../../library/program/progress.js';
import { Button, EmptyState } from '../../components/ui.js';
import { progressText } from './facts.js';
import {
  layoutProgramMap,
  NODE_HEIGHT,
  NODE_WIDTH,
  panMap,
  type Viewport,
  zoomMap,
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
    omittedContext: number;
  };
  viewport: Viewport | undefined;
  onViewport(next: Viewport): void;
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
}: ProgramMapProps) {
  const layout = useMemo(() => layoutProgramMap(program), [program]);
  const byId = useMemo(() => new Map(layout.nodes.map((node) => [node.item.id, node])), [layout]);
  const arrow = `program-arrow-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const drag = useRef<{ id: number; x: number; y: number; view: Viewport } | undefined>(undefined);
  const view = viewport ?? layout.fit;
  const move = (dx: number, dy: number) => onViewport(panMap(view, layout.fit, dx, dy));
  if (layout.nodes.length === 0)
    return (
      <EmptyState title="Nothing to map yet.">
        Add a work item to show it here. An empty map does not establish a complete inventory.
      </EmptyState>
    );

  return (
    <div>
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
      <p class={css.muted}>
        Solid lines show primary parents; dashed arrows show recorded directed relationships. Select
        a node for accessible details and links. Drag the background or use the navigation buttons.
      </p>
      <p class={css.muted}>
        Showing {coverage.renderedMatches} of {coverage.matchingItems} matching items and{' '}
        {coverage.contextItems} ancestor context items. {coverage.omittedMatches} matches and{' '}
        {coverage.omittedContext} required ancestors are omitted by the 200-node map limit. The map
        draws recorded links only when both endpoints are visible; {layout.relationships.length} of{' '}
        {layout.totalRelationships} recorded relationships are shown, within the 400-link limit.
      </p>
      {/* biome-ignore lint/a11y/useSemanticElements: An SVG group keeps its interactive nodes available to assistive technology. */}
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
          const contextOnly = !matchedIds.has(item.id);
          return (
            // biome-ignore lint/a11y/useSemanticElements: HTML buttons cannot be nested in an SVG coordinate space.
            <g
              key={item.id}
              role="button"
              tabIndex={0}
              aria-label={`${item.title}, ${item.kind}, ${text}${contextOnly ? ', ancestor context only, not a search match' : ''}`}
              aria-pressed={selected === item.id}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => onSelect(item.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSelect(item.id);
                }
              }}
              class={css.mapButton}
            >
              <title>
                {item.title} ({item.id}) · {text}
              </title>
              <rect
                class={`${css.mapNode} ${selected === item.id ? css.mapSelected : ''}`}
                x={x}
                y={y}
                width={NODE_WIDTH}
                height={NODE_HEIGHT}
                rx="8"
              />
              <text class={css.mapNodeTitle} x={x + 10} y={y + 24}>
                {title}
              </text>
              <text class={css.mapNodeMeta} x={x + 10} y={y + 45}>
                {contextOnly ? 'Context · ' : ''}{item.kind} ·{' '}
                {text.length > 29 ? `${text.slice(0, 28)}…` : text}
              </text>
              <text class={css.mapNodeMeta} x={x + 10} y={y + 62}>
                {item.id.length > 28 ? `${item.id.slice(0, 27)}…` : item.id}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
