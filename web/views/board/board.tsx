/**
 * The board (docs/DESIGN.md, "Board"): a column for every status, cards in rank order, lanes by
 * epic, holder or priority, and the header's query as a filter. A card moves by mouse, finger
 * or keyboard; every move shows at once and is taken back if the board refuses it. When an
 * agent moves a card, it travels there on screen.
 */
import type { TargetedKeyboardEvent, TargetedPointerEvent } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Card, Config } from '../../client/types.js';
import { Button, EmptyState } from '../../components/ui.js';
import { PlusIcon, StatusIcon } from '../../icons.js';
import {
  actorName,
  plural,
  priorityLabel,
  STATUSES,
  type Status,
  statusLabel,
} from '../../lib/format.js';
import { isTyping } from '../../shell/keys.js';
import { moveChange } from '../../state/actions.js';
import { type Clara, canChange, useClara } from '../../state/context.js';
import { useFilter } from '../filter.js';
import {
  MembershipControls,
  MembershipScope,
  useProgramMembership,
} from '../program/membership.js';
import { BoardCard } from './card.js';
import { type DragTarget, pressCard } from './drag.js';
import { followEdges } from './edges.js';
import { type Spot as FlipSpot, measure, play, reducedMotion } from './flip.js';
import { BoardLook } from './look.js';
import {
  carry,
  type Direction,
  dropSteps,
  type Grouping,
  groupingOf,
  groupingsFor,
  type Lane,
  lanesOf,
  neighbour,
  placeCarried,
  type Spot,
  spotOf,
} from './plan.js';

/** Cards a column shows before it offers the rest. */
export const COLUMN_LIMIT = 100;

const GROUPING_LABELS: Record<Grouping, string> = {
  none: 'No lanes',
  epic: 'Epic',
  assignee: 'Assignee',
  priority: 'Priority',
};

const DIRECTIONS: Readonly<Record<string, Direction>> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  h: 'left',
  l: 'right',
  k: 'up',
  j: 'down',
};

interface Carried {
  id: string;
  from: Spot;
  spot: Spot;
}

/** The lanes with each column cut to its first hundred cards, unless it was opened. */
function cut(lanes: readonly Lane[], opened: ReadonlySet<string>): Lane[] {
  return lanes.map((lane) => {
    let cutAny = false;
    const columns = { ...lane.columns };
    for (const status of STATUSES) {
      if (columns[status].length > COLUMN_LIMIT && !opened.has(`${lane.key}/${status}`)) {
        columns[status] = columns[status].slice(0, COLUMN_LIMIT);
        cutAny = true;
      }
    }
    return cutAny ? { ...lane, columns } : lane;
  });
}

function sameSpot(a: Spot, b: Spot): boolean {
  return a.status === b.status && a.lane === b.lane && a.index === b.index;
}

/** What a drop did, for its toast. */
function dropMessage(card: Card, spot: Spot, grouping: Grouping, change: Partial<Card>): string {
  if (change.status !== undefined && change.status !== card.status) {
    return `Moved ${card.id} to ${statusLabel(spot.status)}.`;
  }
  if (grouping === 'assignee' && spot.lane !== (card.assignee ?? null)) {
    return spot.lane === null
      ? `${card.id} is unassigned.`
      : `Assigned ${card.id} to ${actorName(spot.lane)}.`;
  }
  if (grouping === 'priority' && spot.lane !== card.priority && spot.lane !== null) {
    return `Set ${card.id} to ${priorityLabel(spot.lane)}.`;
  }
  if (grouping === 'epic' && spot.lane !== (card.epic ?? null)) {
    return spot.lane === null
      ? `Took ${card.id} out of its epic.`
      : `Moved ${card.id} to ${spot.lane}.`;
  }
  return `Moved ${card.id} to place ${spot.index + 1} in ${statusLabel(spot.status)}.`;
}

/** Sends what a drop asks for, showing the card in its new place until the board has it. */
function dropCard(
  clara: Clara,
  card: Card,
  spot: Spot,
  grouping: Grouping,
  column: readonly Card[],
) {
  const steps = dropSteps(card, spot, grouping, column);
  if (steps.length === 0) return;
  const change: Partial<Card> = Object.assign({}, ...steps.map((step) => step.change));
  if (steps.some((step) => step.name === 'ticket.move')) {
    const held = moveChange(clara, card, spot.status);
    if (held.assignee !== undefined && !('assignee' in change)) change.assignee = held.assignee;
  }
  void clara.store.actAll(
    steps.map(({ name, input }) => ({ name, input })),
    {
      optimistic: [{ id: card.id, change }],
      done: dropMessage(card, spot, grouping, change),
      undo: true,
    },
  );
}

export function BoardView() {
  const clara = useClara();
  const { store, router, ui } = clara;
  const changes = canChange(clara);
  const params = router.route.value.params;
  const query = (params.q ?? '').trim();
  const grouping = groupingOf(params.group);
  const all = store.cards.value;
  const groupings = useMemo(() => groupingsFor(all, grouping), [all, grouping]);
  const board = store.board.value;
  const membership = useProgramMembership(
    clara,
    all.map((card) => card.id),
  );
  const filter = useFilter(clara, query, board?.version);
  const [carried, setCarried] = useState<Carried>();
  const [dragging, setDragging] = useState<string>();
  const [over, setOver] = useState<DragTarget>();
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const [heard, setHeard] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const refocus = useRef<string | undefined>(undefined);
  // The scroller is drawn once the board has loaded, so it is followed from its own ref.
  const unfollow = useRef<(() => void) | undefined>(undefined);
  const scroller = useCallback((element: HTMLDivElement | null) => {
    unfollow.current?.();
    unfollow.current = element === null ? undefined : followEdges(element);
  }, []);

  const shown = useMemo(
    () =>
      all.filter(
        (card) =>
          (filter.ids === undefined || filter.ids.has(card.id)) && membership.includes(card.id),
      ),
    [all, filter.ids, membership],
  );
  const uncut = useMemo(() => lanesOf(shown, grouping, all), [shown, grouping, all]);
  const lanes = useMemo(() => cut(uncut, opened), [uncut, opened]);
  const laid = useMemo(
    () => (carried === undefined ? lanes : placeCarried(lanes, carried.id, carried.spot)),
    [lanes, carried],
  );

  // Kept for the pointer, whose drop lands after this render's values have gone stale.
  const latest = useRef({ lanes, grouping });
  latest.current = { lanes, grouping };

  // Card travel: where every card was, read before this render reaches the page.
  const before = useRef<Map<string, FlipSpot> | undefined>(undefined);
  const lastLaid = useRef<readonly Lane[] | undefined>(undefined);
  const scope = `${query}\n${grouping}`;
  const lastScope = useRef(scope);
  if (root.current !== null && lastLaid.current !== laid) before.current = measure(root.current);
  lastLaid.current = laid;
  useLayoutEffect(() => {
    const was = before.current;
    before.current = undefined;
    const element = root.current;
    if (element === null || was === undefined) return;
    if (lastScope.current !== scope) {
      lastScope.current = scope;
      return;
    }
    play(element, was, {
      reduced: reducedMotion(element.ownerDocument.defaultView ?? undefined),
      ...(dragging === undefined ? {} : { skip: dragging }),
    });
  });

  // A card the keyboard moved may be drawn afresh in another column; give it the focus back.
  useLayoutEffect(() => {
    const id = refocus.current;
    if (id === undefined || root.current === null) return;
    refocus.current = undefined;
    const face = root.current.querySelector<HTMLElement>(`[data-card-face="${id}"]`);
    face?.focus();
    face?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  });

  // A carried card that leaves the board, or the filter, is let go.
  useEffect(() => {
    if (carried !== undefined && spotOf(lanes, carried.id) === undefined) setCarried(undefined);
  }, [lanes, carried]);

  // With nothing focused, the first arrow or j puts the keyboard on the board.
  useEffect(() => {
    const doc = root.current?.ownerDocument;
    if (doc === undefined) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (!['j', 'k', 'ArrowDown', 'ArrowUp'].includes(event.key) || isTyping(event.target)) return;
      const target = event.target as Element | null;
      if (target !== doc.body && target?.id !== 'clara-main') return;
      const id = ui.focused.value;
      const face =
        (id === undefined
          ? null
          : root.current?.querySelector<HTMLElement>(`[data-card-face="${id}"]`)) ??
        root.current?.querySelector<HTMLElement>('[data-card-face]');
      if (face === null || face === undefined) return;
      event.preventDefault();
      face.focus();
    };
    doc.addEventListener('keydown', onKey);
    return () => doc.removeEventListener('keydown', onKey);
  }, [ui]);

  const say = (text: string) => setHeard((was) => (was === text ? `${text} ` : text));

  const firstId = laid.flatMap((lane) => STATUSES.flatMap((status) => lane.columns[status]))[0]?.id;
  const focusedShown =
    ui.focused.value !== undefined && spotOf(laid, ui.focused.value) !== undefined
      ? ui.focused.value
      : firstId;

  const laneOf = (spot: Spot, from: readonly Lane[]) =>
    from.find((lane) => lane.value === spot.lane) ?? from[0];

  const place = (spot: Spot) => {
    const length = laneOf(spot, laid)?.columns[spot.status].length ?? 0;
    return `${statusLabel(spot.status)}, position ${spot.index + 1} of ${Math.max(length, spot.index + 1)}`;
  };

  const onCardKey = (event: TargetedKeyboardEvent<HTMLDivElement>, card: Card) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const direction = DIRECTIONS[event.key];
    if (carried !== undefined) {
      if (carried.id !== card.id) return;
      if (direction !== undefined) {
        event.preventDefault();
        const lane = laneOf(carried.spot, laid);
        if (lane === undefined) return;
        const spot = carry(carried.spot, direction, lane, card.id);
        setCarried({ ...carried, spot });
        refocus.current = card.id;
        const length = lane.columns[spot.status].filter((other) => other.id !== card.id).length + 1;
        say(`${card.id}, ${statusLabel(spot.status)}, position ${spot.index + 1} of ${length}`);
      } else if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        setCarried(undefined);
        refocus.current = card.id;
        if (sameSpot(carried.from, carried.spot)) {
          say(`${card.id} dropped where it was.`);
          return;
        }
        const lane = laneOf(carried.spot, lanes);
        if (lane === undefined) return;
        say(`Dropped ${card.id} in ${place(carried.spot)}.`);
        dropCard(clara, card, carried.spot, grouping, lane.columns[carried.spot.status]);
      } else if (event.key === 'Escape' || event.key === 'Tab') {
        if (event.key === 'Escape') event.preventDefault();
        setCarried(undefined);
        refocus.current = event.key === 'Escape' ? card.id : undefined;
        say(`${card.id} put back in ${place(carried.from)}.`);
      }
      return;
    }
    // On a board that cannot be changed nothing is picked up, and Space opens the card as
    // Enter does, as it would any button.
    if (event.key === ' ' && changes) {
      event.preventDefault();
      const spot = spotOf(laid, card.id);
      if (spot === undefined) return;
      setCarried({ id: card.id, from: spot, spot });
      say(
        `Picked up ${card.id}, in ${place(spot)}. Arrow keys move it, Space drops it, Escape puts it back.`,
      );
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      router.openTicket(card.id);
    } else if (direction !== undefined) {
      const next = neighbour(laid, card.id, direction);
      event.preventDefault();
      if (next === undefined) return;
      ui.focused.value = next;
      refocus.current = next;
    }
  };

  const onCardPointer = (event: TargetedPointerEvent<HTMLDivElement>, card: Card) => {
    // A card on a board that cannot be changed is only clicked open, never dragged.
    if (!changes || carried !== undefined || root.current === null) return;
    pressCard(event, card.id, event.currentTarget, root.current, {
      start: (id) => setDragging(id),
      over: (target) => setOver(target),
      drop: (id, target) => {
        setDragging(undefined);
        setOver(undefined);
        const now = latest.current;
        const moving = clara.store.byId.value.get(id);
        if (moving === undefined) return;
        const spot: Spot = {
          status: target.status as Status,
          lane: now.grouping === 'none' ? null : target.lane,
          index: target.index,
        };
        const lane = laneOf(spot, now.lanes);
        if (lane === undefined) return;
        dropCard(clara, moving, spot, now.grouping, lane.columns[spot.status]);
      },
      cancel: () => {
        setDragging(undefined);
        setOver(undefined);
      },
    });
  };

  if (board === undefined) return null;
  if (all.length === 0) {
    return (
      <div class="board board-empty">
        {changes ? (
          <EmptyState
            title="No tickets yet"
            action={
              <Button kind="primary" icon={<PlusIcon />} onClick={() => (ui.creating.value = {})}>
                Add a ticket
              </Button>
            }
          >
            Add the first one here, or from a terminal with <code>clara add</code>.
          </EmptyState>
        ) : (
          <EmptyState title="No tickets yet">
            The board’s people add tickets with <code>clara add</code> in its repository, and the
            next export shows them here.
          </EmptyState>
        )}
      </div>
    );
  }

  const totals = Object.fromEntries(
    STATUSES.map((status) => [
      status,
      laid.reduce((sum, lane) => sum + lane.columns[status].length, 0),
    ]),
  ) as Record<Status, number>;
  const fullTotals = Object.fromEntries(
    STATUSES.map((status) => [
      status,
      uncut.reduce((sum, lane) => sum + lane.columns[status].length, 0),
    ]),
  ) as Record<Status, number>;

  return (
    <MembershipScope value={membership}>
      <div
        ref={root}
        class={`board ${grouping === 'none' ? 'board-flat' : 'board-laned'}${dragging === undefined ? '' : ' board-dragging'}`}
      >
        <div class="board-bar">
          <BoardLook here="board" />
          <MembershipControls value={membership} />
          <p class="board-count">
            {filter.ids === undefined
              ? plural(all.length, 'ticket')
              : `${plural(shown.length, 'ticket')} of ${all.length} match`}
          </p>
          {filter.refusal === undefined ? null : (
            <p class="board-notice" role="alert">
              The filter cannot be read: {filter.refusal.message} {filter.refusal.hint} Every ticket
              is shown.
            </p>
          )}
          {filter.ids !== undefined && shown.length === 0 ? (
            <p class="board-notice" role="status">
              No tickets match “{query}”.{' '}
              <Button size="sm" kind="quiet" onClick={() => router.setParams({ q: '' })}>
                Clear the filter
              </Button>
            </p>
          ) : null}
          {groupings.length < 2 ? null : (
            <label class="board-group">
              <span class="board-group-label">Lanes</span>
              <select
                class="select select-sm"
                value={grouping}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  router.setParams({ group: value === 'none' ? '' : value });
                }}
              >
                {groupings.map((value) => (
                  <option key={value} value={value}>
                    {GROUPING_LABELS[value]}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div class="board-scroll" ref={scroller}>
          <div class="board-heads">
            {STATUSES.map((status) => (
              <ColumnHead
                key={status}
                status={status}
                count={fullTotals[status]}
                config={board.config}
                onAdd={
                  changes
                    ? () => (ui.creating.value = { status: status as 'backlog' | 'todo' })
                    : undefined
                }
              />
            ))}
          </div>
          {laid.map((lane) => (
            <section
              key={lane.key}
              class="lane"
              aria-label={
                grouping === 'none' ? 'Board' : `${lane.title}, ${plural(lane.count, 'ticket')}`
              }
            >
              {grouping === 'none' ? null : (
                <h2 class="lane-head">
                  <span class="lane-title">{lane.title}</span>
                  <span class="lane-count">{lane.count}</span>
                </h2>
              )}
              <div class="lane-columns">
                {STATUSES.map((status) => {
                  const cards = lane.columns[status];
                  const key = `${lane.key}/${status}`;
                  const hidden =
                    (uncut.find((other) => other.key === lane.key)?.columns[status].length ?? 0) -
                    (lanes.find((other) => other.key === lane.key)?.columns[status].length ?? 0);
                  const target =
                    over !== undefined &&
                    over.status === status &&
                    (grouping === 'none' || over.lane === lane.value);
                  const others = cards.filter((card) => card.id !== dragging);
                  const before = target ? others[over.index]?.id : undefined;
                  const after = target && before === undefined ? others.at(-1)?.id : undefined;
                  return (
                    <div key={status} class={target ? 'column column-target' : 'column'}>
                      <ul
                        class="column-cards"
                        data-column={status}
                        {...(lane.value === null ? {} : { 'data-lane': lane.value })}
                        aria-label={`${statusLabel(status)}${grouping === 'none' ? '' : `, ${lane.title}`}, ${plural(cards.length, 'ticket')}`}
                      >
                        {cards.map((card) => (
                          <BoardCard
                            key={card.id}
                            card={card}
                            tabbable={card.id === focusedShown}
                            lifted={card.id === dragging || card.id === carried?.id}
                            {...(card.id === before ? { drop: 'before' as const } : {})}
                            {...(card.id === after ? { drop: 'after' as const } : {})}
                            onKeyDown={onCardKey}
                            onPointerDown={onCardPointer}
                          />
                        ))}
                      </ul>
                      {hidden > 0 ? (
                        <Button
                          size="sm"
                          kind="quiet"
                          class="column-more"
                          onClick={() => setOpened(new Set([...opened, key]))}
                        >
                          Show {hidden} more
                        </Button>
                      ) : null}
                      {cards.length === 0 && totals[status] === 0 && grouping === 'none' ? (
                        <p class="column-empty">No tickets</p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
        <div class="visually-hidden" aria-live="assertive" aria-atomic="true">
          {heard}
        </div>
      </div>
    </MembershipScope>
  );
}

function ColumnHead({
  status,
  count,
  config,
  onAdd,
}: {
  status: Status;
  count: number;
  config: Config;
  /** Adds a ticket to the column; none on a board that cannot be changed. */
  onAdd: (() => void) | undefined;
}) {
  const limit = (config.wip_limits as Partial<Record<Status, number>> | undefined)?.[status];
  const overLimit = limit !== undefined && count > limit;
  return (
    <div class={overLimit ? 'column-head column-head-over' : 'column-head'}>
      <StatusIcon status={status} size={14} />
      <span class="column-title">{statusLabel(status)}</span>
      <span class="column-count">
        {limit === undefined ? count : `${count} of ${limit}`}
        {overLimit ? <span class="column-over">, over the limit</span> : null}
      </span>
      {onAdd !== undefined && (status === 'backlog' || status === 'todo') ? (
        <Button
          size="sm"
          kind="quiet"
          class="column-add"
          icon={<PlusIcon size={14} />}
          aria-label={`Add a ticket to ${statusLabel(status)}`}
          title={`Add a ticket to ${statusLabel(status)}`}
          onClick={onAdd}
        />
      ) : null}
    </div>
  );
}
