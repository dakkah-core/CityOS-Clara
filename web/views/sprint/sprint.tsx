/**
 * The sprint (SPEC D7; docs/DESIGN.md, "The sprint"): its name, goal and dates, edited where
 * they are shown; what was committed and how it stands; the burndown and burnup; its tickets;
 * and starting and closing it. `#/sprint` shows the active sprint, or the next planned, or the
 * last closed; `#/sprint/S2` shows that one.
 *
 * The counts come from the board the page holds, so they move with every change. The charts
 * are read from the log (`sprint.burndown`) again whenever the board changes, keeping the last
 * drawing until the new one arrives so nothing blinks.
 */
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Sprint } from '../../client/types.js';
import { Dialog } from '../../components/dialog.js';
import { Markdown } from '../../components/markdown.js';
import { Button, EmptyState, Hidden, Mark, Skeleton } from '../../components/ui.js';
import { ChevronDownIcon, PlusIcon, StatusIcon } from '../../icons.js';
import { actorName, dateSpan, plural, shortDate, statusLabel } from '../../lib/format.js';
import { type Clara, canChange, useClara } from '../../state/context.js';
import { formatRoute } from '../../state/router.js';
import { isRefusal } from '../../state/store.js';
import {
  MembershipBadge,
  MembershipControls,
  MembershipScope,
  useProgramMembership,
} from '../program/membership.js';
import { useReading } from '../reading.js';
import { InlineInput } from '../ticket/inline.js';
import {
  amount,
  type Charts,
  chartsOf,
  dateTicks,
  dayLabel,
  indexAt,
  linePath,
  plotOf,
  type Series,
  type SprintDay,
  type Unit,
  unitOf,
} from './chart.js';
import { shownSprint, sizeText, sprintCards, sprintsInOrder, tallyOf, timeText } from './facts.js';

const STATE_LABEL = { active: 'Active', planned: 'Planned', closed: 'Closed' } as const;

/** Plans a new sprint and shows it. */
async function planSprint(clara: Clara): Promise<void> {
  const answer = await clara.store.act<{ sprint: Sprint }>('sprint.create', {});
  if (isRefusal(answer)) return;
  const { sprint } = answer.value;
  clara.store.notify({ tone: 'info', message: `Planned ${sprint.id}, ${sprint.name}.` });
  clara.router.go({ view: 'sprint', sprint: sprint.id, params: {} });
}

function chooseSprint(clara: Clara, sprints: readonly Sprint[], current: string): void {
  clara.ui.picker.value = {
    title: 'Show a sprint',
    placeholder: 'Find a sprint',
    choices: sprintsInOrder(sprints).map((sprint) => ({
      id: sprint.id,
      label: `${sprint.id} ${sprint.name}`,
      group: STATE_LABEL[sprint.status],
      hint: dateSpan(sprint.start, sprint.end),
      current: sprint.id === current,
      run: () => clara.router.go({ view: 'sprint', sprint: sprint.id, params: {} }),
    })),
  };
}

export function SprintView() {
  const clara = useClara();
  const { store, router } = clara;
  const board = store.board.value;
  if (board === undefined) return null;
  const wanted = router.route.value.sprint;
  const sprint = shownSprint(board.sprints, wanted);

  if (sprint === undefined) {
    return (
      <div class="sprint">
        {wanted === undefined && !canChange(clara) ? (
          <EmptyState title="No sprints yet.">
            A sprint is a few weeks of work with a goal. The board’s people plan sprints with{' '}
            <code>clara</code> in its repository, and the next export shows them here.
          </EmptyState>
        ) : wanted === undefined ? (
          <EmptyState
            title="No sprints yet."
            action={
              <Button kind="primary" icon={<PlusIcon />} onClick={() => void planSprint(clara)}>
                Plan a sprint
              </Button>
            }
          >
            A sprint is a few weeks of work with a goal. Plan one, add tickets from the backlog, and
            start it.
          </EmptyState>
        ) : (
          <EmptyState
            title={`There is no sprint ${wanted}.`}
            action={
              <a class="button button-secondary" href={formatRoute({ view: 'sprint', params: {} })}>
                Show the current sprint
              </a>
            }
          />
        )}
      </div>
    );
  }
  // Keyed by sprint, so fields being typed in and the chart's place belong to one sprint.
  return <SprintPage key={sprint.id} sprint={sprint} sprints={board.sprints} />;
}

function SprintPage({ sprint, sprints }: { sprint: Sprint; sprints: readonly Sprint[] }) {
  const clara = useClara();
  const { store } = clara;
  const changes = canChange(clara);
  const [closing, setClosing] = useState(false);
  const version = store.board.value?.version ?? '';
  const today = new Date(store.clock.value).toISOString().slice(0, 10);
  const cards = sprintCards(store.cards.value, sprint.id);
  const membership = useProgramMembership(
    clara,
    cards.map((card) => card.id),
  );
  const visibleCards = cards.filter((card) => membership.includes(card.id));
  const tally = tallyOf(cards);
  const active = sprints.find((other) => other.status === 'active');
  const reading = useReading<{ days: SprintDay[] }>(
    clara,
    sprint.id,
    'sprint.burndown',
    { id: sprint.id },
    `${sprint.id}@${version}`,
  );
  const days = reading === undefined || isRefusal(reading) ? undefined : reading.days;

  const update = async (input: Record<string, unknown>) =>
    !isRefusal(await store.act('sprint.update', { id: sprint.id, ...input }));
  const start = () =>
    void store.act(
      'sprint.start',
      { id: sprint.id },
      { done: `Started ${sprint.id}, ${sprint.name}.`, undo: true },
    );

  return (
    <div class="sprint">
      <div class="sprint-bar">
        <Button
          kind="quiet"
          size="sm"
          class="sprint-switch"
          aria-haspopup="dialog"
          aria-label={`${sprint.id}: show another sprint`}
          onClick={() => chooseSprint(clara, sprints, sprint.id)}
        >
          {sprint.id}
          <ChevronDownIcon size={14} />
        </Button>
        <span class={`sprint-state sprint-state-${sprint.status}`}>
          {STATE_LABEL[sprint.status]}
        </span>
        <span class="sprint-when">{timeText(sprint, today)}</span>
        {changes ? (
          <span class="sprint-actions">
            <Button size="sm" icon={<PlusIcon />} onClick={() => void planSprint(clara)}>
              Plan a sprint
            </Button>
            {sprint.status === 'planned' && active === undefined ? (
              <Button size="sm" kind="primary" onClick={start}>
                Start sprint
              </Button>
            ) : null}
            {sprint.status === 'active' ? (
              <Button size="sm" kind="primary" onClick={() => setClosing(true)}>
                Close sprint
              </Button>
            ) : null}
          </span>
        ) : null}
      </div>

      {changes ? null : (
        // On a board that cannot be changed, the name, goal and dates are text, not fields.
        <section class="sprint-about" aria-label="About this sprint">
          <h2 class="sprint-name-text">
            <Hidden>{sprint.id}, </Hidden>
            {sprint.name}
          </h2>
          {sprint.goal === undefined ? null : <p class="sprint-goal-text">{sprint.goal}</p>}
          <div class="sprint-dates">
            <span class="sprint-date">
              <span class="sprint-date-label">Starts</span>
              <span class="sprint-date-text">
                {sprint.start === undefined ? 'Not set' : shortDate(sprint.start)}
              </span>
            </span>
            <span class="sprint-date">
              <span class="sprint-date-label">Ends</span>
              <span class="sprint-date-text">
                {sprint.end === undefined ? 'Not set' : shortDate(sprint.end)}
              </span>
            </span>
          </div>
          {sprint.status === 'planned' && active !== undefined ? (
            <p class="sprint-note">
              <a href={formatRoute({ view: 'sprint', sprint: active.id, params: {} })}>
                {active.id}
              </a>{' '}
              is running, so this one starts after it closes.
            </p>
          ) : null}
        </section>
      )}
      {changes ? (
        <section class="sprint-about" aria-label="About this sprint">
          {/* The header holds the page's h1; the name is edited in place, and named here for reading. */}
          <h2 class="visually-hidden">
            {sprint.id}, {sprint.name}
          </h2>
          <InlineInput
            id="sprint-name"
            class="input-lg sprint-name-field"
            label="Sprint name"
            value={sprint.name}
            onSave={async (value) => value !== '' && (await update({ name: value }))}
          />
          <InlineInput
            id="sprint-goal"
            class="sprint-goal-field"
            label="Goal"
            placeholder="Add a goal: what will be true when the sprint ends"
            value={sprint.goal ?? ''}
            onSave={(value) => update({ goal: value === '' ? null : value })}
          />
          <div class="sprint-dates">
            <span class="sprint-date">
              <label class="sprint-date-label" for="sprint-start">
                Starts
              </label>
              <InlineInput
                id="sprint-start"
                type="date"
                value={sprint.start ?? ''}
                onSave={(value) => update({ start: value === '' ? null : value })}
              />
            </span>
            <span class="sprint-date">
              <label class="sprint-date-label" for="sprint-end">
                Ends
              </label>
              <InlineInput
                id="sprint-end"
                type="date"
                value={sprint.end ?? ''}
                onSave={(value) => update({ end: value === '' ? null : value })}
              />
            </span>
          </div>
          {sprint.status === 'planned' && active !== undefined ? (
            <p class="sprint-note">
              <a href={formatRoute({ view: 'sprint', sprint: active.id, params: {} })}>
                {active.id}
              </a>{' '}
              is running. Close it before starting this one.
            </p>
          ) : null}
        </section>
      ) : null}

      <dl class="report-stats">
        <Stat label="Committed">
          {sprint.commitment === undefined
            ? 'When it starts'
            : sizeText(sprint.commitment.tickets.length, sprint.commitment.points)}
        </Stat>
        <Stat label="In the sprint">{sizeText(tally.tickets, tally.points)}</Stat>
        <Stat label="Done">
          {tally.points > 0
            ? `${tally.done} of ${tally.tickets}, ${plural(tally.pointsDone, 'point')}`
            : `${tally.done} of ${tally.tickets}`}
        </Stat>
        {sprint.result === undefined ? null : (
          <Stat label="Not finished">{plural(sprint.result.returned.length, 'ticket')}</Stat>
        )}
      </dl>

      <Progress sprint={sprint} days={days} />

      <section class="report-section" aria-labelledby="sprint-tickets">
        <h3 class="report-heading" id="sprint-tickets">
          Tickets <span class="report-count">{cards.length}</span>
        </h3>
        <MembershipControls value={membership} />
        <MembershipScope value={membership}>
          {cards.length === 0 ? (
            <p class="report-empty">
              {sprint.status === 'closed'
                ? 'No finished work stayed in this sprint. '
                : 'No tickets in this sprint yet. '}
              {sprint.status === 'closed' || !changes ? null : (
                <a href={formatRoute({ view: 'backlog', params: {} })}>Plan it in the backlog</a>
              )}
            </p>
          ) : (
            <ul class="sprint-list">
              {visibleCards.map((card) => (
                <li key={card.id}>
                  <button
                    type="button"
                    class="sprint-ticket"
                    onClick={() => clara.router.openTicket(card.id)}
                  >
                    <StatusIcon status={card.status} size={14} />
                    <Hidden>{statusLabel(card.status)}: </Hidden>
                    <span class="sprint-ticket-id">{card.id}</span>
                    <span class="sprint-ticket-title">{card.title}</span>
                    <MembershipBadge id={card.id} />
                    <span class="sprint-ticket-points">
                      {card.points === undefined ? null : (
                        <>
                          {card.points}
                          <Hidden> points</Hidden>
                        </>
                      )}
                    </span>
                    <span class="sprint-ticket-holder">
                      {card.assignee === undefined ? null : (
                        <>
                          <Mark actor={card.assignee} size="sm" />
                          <Hidden>, held by {actorName(card.assignee)}</Hidden>
                        </>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </MembershipScope>
      </section>

      {sprint.body.trim() === '' ? null : (
        <section class="report-section" aria-labelledby="sprint-notes">
          <h3 class="report-heading" id="sprint-notes">
            {sprint.status === 'closed' ? 'Notes and report' : 'Notes'}
          </h3>
          <Markdown class="sprint-body" text={sprint.body} />
        </section>
      )}

      {sprint.status === 'active' && changes ? (
        <CloseSprint
          open={closing}
          sprint={sprint}
          sprints={sprints}
          unfinished={tally.tickets - tally.done}
          onClose={() => setClosing(false)}
        />
      ) : null}
    </div>
  );
}

function Stat({ label, children }: { label: string; children: preact.ComponentChildren }) {
  return (
    <div class="report-stat">
      <dt class="report-stat-label">{label}</dt>
      <dd class="report-stat-value">{children}</dd>
    </div>
  );
}

/** The two charts, in points or tickets, and the numbers they are drawn from. */
function Progress({ sprint, days }: { sprint: Sprint; days: SprintDay[] | undefined }) {
  const [chosen, setChosen] = useState<Unit | undefined>(undefined);
  if (sprint.status === 'planned') {
    return (
      <section class="report-section" aria-labelledby="sprint-progress">
        <h3 class="report-heading" id="sprint-progress">
          Progress
        </h3>
        <p class="report-empty">The burndown and burnup start when the sprint does.</p>
      </section>
    );
  }
  // Until the first reading arrives the section keeps its place, so nothing below jumps.
  if (days === undefined) {
    return (
      <section class="report-section sprint-progress-waiting" aria-busy="true">
        <Skeleton />
      </section>
    );
  }
  const hasPoints = unitOf(days) === 'points';
  const unit: Unit = hasPoints ? (chosen ?? 'points') : 'tickets';
  const charts = chartsOf(sprint, days, unit);
  return (
    <section class="report-section" aria-labelledby="sprint-progress">
      <div class="report-heading report-heading-row">
        <h3 id="sprint-progress">Progress</h3>
        {hasPoints ? (
          <fieldset class="segmented">
            <legend class="visually-hidden">Count in</legend>
            {(['points', 'tickets'] as const).map((value) => (
              <label key={value} class="segmented-option">
                <input
                  type="radio"
                  name="sprint-unit"
                  value={value}
                  checked={unit === value}
                  onChange={() => setChosen(value)}
                />
                <span>{value === 'points' ? 'Points' : 'Tickets'}</span>
              </label>
            ))}
          </fieldset>
        ) : null}
      </div>
      {days.length === 0 ? (
        <p class="report-empty">Nothing to chart yet.</p>
      ) : (
        <>
          <div class="report-charts">
            <LineChart
              id="burndown"
              title="Burndown"
              charts={charts}
              series={charts.burndown}
              unit={unit}
            />
            <LineChart
              id="burnup"
              title="Burnup"
              charts={charts}
              series={charts.burnup}
              unit={unit}
            />
          </div>
          {charts.last === 0 ? (
            <p class="insights-chart-note">
              The sprint’s first day. The lines take shape after a few days.
            </p>
          ) : null}
          <details class="report-numbers">
            <summary>Show the numbers</summary>
            <table class="report-table">
              <caption class="visually-hidden">The sprint day by day, in {unit}</caption>
              <thead>
                <tr>
                  <th scope="col">Day</th>
                  <th scope="col">In scope</th>
                  <th scope="col">Done</th>
                  <th scope="col">Left</th>
                </tr>
              </thead>
              <tbody>
                {days.map((day, index) => (
                  <tr key={day.date}>
                    <th scope="row">{dayLabel(day.date)}</th>
                    <td>{amount(charts.burnup[1]?.values[index] ?? 0)}</td>
                    <td>{amount(charts.burnup[0]?.values[index] ?? 0)}</td>
                    <td>{amount(charts.burndown[0]?.values[index] ?? 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </section>
  );
}

/**
 * A line chart drawn by hand in SVG at the size it is shown, so lines and text are never
 * stretched. Moving the pointer, or the arrow keys once it has focus, picks a day; the line
 * above the chart says every series' value on that day, and the latest when none is picked.
 */
function LineChart({
  id,
  title,
  charts,
  series,
  unit,
}: {
  id: string;
  title: string;
  charts: Charts;
  series: Series[];
  unit: Unit;
}) {
  const box = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [picked, setPicked] = useState<number | undefined>(undefined);

  useLayoutEffect(() => {
    const svg = box.current;
    if (svg === null) return;
    const measure = () => {
      const { width, height } = svg.getBoundingClientRect();
      setSize((was) => (was.width === width && was.height === height ? was : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);

  const plot = plotOf(charts.dates, charts.max, size.width, size.height);
  const last = Math.max(0, charts.last);
  const at = picked === undefined ? last : Math.min(picked, charts.dates.length - 1);
  const date = charts.dates[at] ?? '';
  const valueAt = (line: Series) => line.values[at];
  const latest = series.map((line) => `${amount(line.values[last] ?? 0)} ${line.label}`).join(', ');
  const summary = `${title} in ${unit}, ${dayLabel(charts.dates[0] ?? '')} to ${dayLabel(charts.dates.at(-1) ?? '')}. Latest: ${latest}.`;

  const onKey = (event: KeyboardEvent) => {
    const count = charts.dates.length;
    const step: Record<string, number | undefined> = {
      ArrowLeft: Math.max(0, at - 1),
      ArrowRight: Math.min(count - 1, at + 1),
      Home: 0,
      End: last,
    };
    if (event.key === 'Escape' && picked !== undefined) {
      event.stopPropagation();
      setPicked(undefined);
      return;
    }
    const next = step[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setPicked(next);
  };

  const onPointer = (event: PointerEvent) => {
    const svg = box.current;
    if (svg === null) return;
    setPicked(indexAt(plot, event.clientX - svg.getBoundingClientRect().left));
  };

  const primary = series.find((line) => !line.reference);

  return (
    <figure class="chart" aria-labelledby={`${id}-title`}>
      <figcaption class="chart-head">
        <h4 class="chart-title" id={`${id}-title`}>
          {title}
        </h4>
        <p
          class="chart-readout"
          id={`${id}-readout`}
          aria-live={picked === undefined ? 'off' : 'polite'}
        >
          <span class="chart-day">{dayLabel(date)}</span>
          {series.map((line) => {
            const value = valueAt(line);
            return (
              <span key={line.key} class="chart-key">
                {/* Spaces the flex layout leaves out, so the words read apart when announced. */}{' '}
                <svg class="chart-swatch" viewBox="0 0 16 8" aria-hidden="true">
                  <line
                    class={line.reference ? 'chart-line chart-line-reference' : 'chart-line'}
                    x1="1"
                    y1="4"
                    x2="15"
                    y2="4"
                  />
                </svg>
                <strong class="chart-value">{value === undefined ? '–' : amount(value)}</strong>{' '}
                <span>{line.label}</span>
              </span>
            );
          })}
        </p>
      </figcaption>
      <svg
        ref={box}
        class="chart-plot"
        role="img"
        aria-label={summary}
        aria-describedby={`${id}-readout`}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys pick a day, as the pointer does.
        tabIndex={0}
        onKeyDown={onKey}
        onPointerMove={onPointer}
        onPointerDown={onPointer}
        onPointerLeave={() => setPicked(undefined)}
        onBlur={() => setPicked(undefined)}
      >
        {size.width === 0 ? null : (
          <>
            {plot.ticks.map((tick) => (
              <g key={tick}>
                <line
                  class="chart-grid"
                  x1={plot.left}
                  x2={plot.right}
                  y1={plot.y(tick)}
                  y2={plot.y(tick)}
                />
                <text
                  class="chart-tick"
                  x={plot.left - 8}
                  y={plot.y(tick)}
                  text-anchor="end"
                  dominant-baseline="middle"
                >
                  {tick}
                </text>
              </g>
            ))}
            {dateTicks(charts.dates.length, size.width).map((index, place, all) => (
              <text
                key={index}
                class="chart-tick"
                x={plot.x(index)}
                y={plot.bottom + 18}
                text-anchor={
                  all.length === 1
                    ? 'middle'
                    : place === 0
                      ? 'start'
                      : place === all.length - 1
                        ? 'end'
                        : 'middle'
                }
              >
                {dayLabel(charts.dates[index] ?? '')}
              </text>
            ))}
            {picked === undefined ? null : (
              <line
                class="chart-cross"
                x1={plot.x(at)}
                x2={plot.x(at)}
                y1={plot.top}
                y2={plot.bottom}
              />
            )}
            {/* The quiet line first, so the work is drawn over it. */}
            {[...series].reverse().map((line) => (
              <path
                key={line.key}
                class={line.reference ? 'chart-line chart-line-reference' : 'chart-line'}
                d={linePath(line.values, plot)}
              />
            ))}
            {series.map((line) => {
              const value = valueAt(line);
              const shown = picked !== undefined || (line === primary && charts.last >= 0);
              if (!shown || value === undefined) return null;
              return (
                <circle
                  key={line.key}
                  class={line.reference ? 'chart-dot chart-dot-reference' : 'chart-dot'}
                  cx={plot.x(at)}
                  cy={plot.y(value)}
                  r={4}
                />
              );
            })}
          </>
        )}
      </svg>
    </figure>
  );
}

/**
 * Closing asks where the unfinished work goes: back to the backlog, or on into a planned
 * sprint. The change can be undone from the toast while nothing has touched it since.
 */
function CloseSprint({
  open,
  sprint,
  sprints,
  unfinished,
  onClose,
}: {
  open: boolean;
  sprint: Sprint;
  sprints: readonly Sprint[];
  unfinished: number;
  onClose(): void;
}) {
  const { store, router } = useClara();
  const planned = sprintsInOrder(sprints).filter((other) => other.status === 'planned');
  const [into, setInto] = useState('');
  const [sending, setSending] = useState(false);
  const close = async () => {
    setSending(true);
    const target = planned.find((other) => other.id === into);
    const answer = await store.act(
      'sprint.close',
      { id: sprint.id, ...(target === undefined ? {} : { into: target.id }) },
      {
        done:
          unfinished === 0 || target === undefined
            ? `Closed ${sprint.id}.`
            : `Closed ${sprint.id}; ${plural(unfinished, 'ticket')} moved to ${target.id}.`,
        undo: true,
      },
    );
    setSending(false);
    if (isRefusal(answer)) return;
    onClose();
    // Stay on the sprint just closed, to read its report, rather than move on to the next.
    router.go({ view: 'sprint', sprint: sprint.id, params: {} });
  };
  return (
    <Dialog
      open={open}
      title={`Close ${sprint.id}, ${sprint.name}`}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <Button kind="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button
            kind="primary"
            type="submit"
            form="sprint-close-form"
            disabled={sending}
            autoFocus={unfinished === 0}
          >
            Close sprint
          </Button>
        </>
      }
    >
      <form
        id="sprint-close-form"
        class="form"
        onSubmit={(event) => {
          event.preventDefault();
          void close();
        }}
      >
        {unfinished === 0 ? (
          <p>Every ticket in it is done. Clara records the result and writes a short report.</p>
        ) : (
          <fieldset class="sprint-into">
            <legend>
              {plural(unfinished, 'ticket')} {unfinished === 1 ? 'is' : 'are'} not done. Where
              should {unfinished === 1 ? 'it' : 'they'} go?
            </legend>
            <label class="sprint-into-option">
              <input
                type="radio"
                name="sprint-into"
                value=""
                checked={into === ''}
                // The dialog opens on the choice it asks for, not on its close button.
                autoFocus={into === ''}
                onChange={() => setInto('')}
              />
              <span>Back to the backlog</span>
            </label>
            {planned.map((other) => (
              <label key={other.id} class="sprint-into-option">
                <input
                  type="radio"
                  name="sprint-into"
                  value={other.id}
                  checked={into === other.id}
                  autoFocus={into === other.id}
                  onChange={() => setInto(other.id)}
                />
                <span>
                  Into {other.id}, {other.name}
                </span>
              </label>
            ))}
          </fieldset>
        )}
      </form>
    </Dialog>
  );
}
