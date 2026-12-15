/**
 * Insights (SPEC D7, D11; docs/DESIGN.md, "Insights"): how the work flows over a window of
 * days, when what is left is likely done, and how each agent did. Every number is arithmetic
 * the library does over the log (`insights.flow`, `insights.forecast`, `insights.work`,
 * `insights.scorecard`);
 * the page asks again whenever the board changes and keeps the last drawing until the new one
 * arrives, so nothing blinks.
 *
 * The window lives in the address (`#/insights?days=90`), so a view of the last quarter can be
 * linked. It sets the flow's days, the history the forecast draws its pace from, and the time
 * the scorecard counts.
 */
import { useRef, useState } from 'preact/hooks';
import type { CallError } from '../../client/types.js';
import { EmptyState, Hidden, Mark, Skeleton } from '../../components/ui.js';
import { plural } from '../../lib/format.js';
import { canChange, useClara } from '../../state/context.js';
import { formatRoute } from '../../state/router.js';
import { isRefusal } from '../../state/store.js';
import { useReading } from '../reading.js';
import { dayLabel } from '../sprint/chart.js';
import { barPath, segmentsOf, slotsOf } from './chart.js';
import {
  agentWords,
  BANDS,
  type Bar,
  barsOf,
  barWord,
  basisOf,
  byWord,
  type Column,
  columnsOf,
  DEFAULT_WINDOW,
  daysWithWork,
  FEW_DAYS,
  type FlowReport,
  type ForecastReading,
  figuresOf,
  firstPassWord,
  forecastHint,
  hoursWord,
  oddsOf,
  roughWord,
  type ScorecardReading,
  spanWord,
  spentWord,
  type Unit,
  unitOf,
  WINDOWS,
  type WorkReport,
  windowOf,
} from './facts.js';
import { DateAxis, usePick, useSize, ValueAxis } from './plot.js';
import { WorkPart } from './work.js';

/** The band drawn at the top of a column first in the key, as the eye meets the stack. */
const KEY_ORDER = [...BANDS].reverse();

export function InsightsView() {
  const clara = useClara();
  const { store, router } = clara;
  const version = store.board.value?.version ?? '';
  const today = new Date(store.clock.value).toISOString().slice(0, 10);
  const days = windowOf(router.route.value.params.days);
  const key = `${days}@${version}`;

  // One subject each, so a new window keeps the last drawing until its own numbers arrive.
  const flow = useReading<FlowReport>(clara, 'flow', 'insights.flow', { days }, key);
  const forecast = useReading<ForecastReading>(
    clara,
    'forecast',
    'insights.forecast',
    { history_days: days },
    key,
  );
  const scorecard = useReading<ScorecardReading>(
    clara,
    'scorecard',
    'insights.scorecard',
    { since: `${days}d` },
    key,
  );

  const work = useReading<WorkReport>(clara, 'work', 'insights.work', { days }, key);

  const choose = (value: number) =>
    router.setParams({ days: value === DEFAULT_WINDOW ? '' : String(value) });

  return (
    <div class="insights">
      <div class="insights-bar">
        <fieldset class="segmented">
          <legend class="visually-hidden">Look back over</legend>
          {WINDOWS.map((value) => (
            <label key={value} class="segmented-option">
              <input
                type="radio"
                name="insights-window"
                value={value}
                checked={days === value}
                onChange={() => choose(value)}
              />
              <span>{value} days</span>
            </label>
          ))}
        </fieldset>
        {flow === undefined || isRefusal(flow) ? null : (
          <span class="insights-span">{spanWord(flow, today)}</span>
        )}
      </div>
      <p class="report-empty">
        These reports use Clara ticket history. Current Program links do not establish membership
        during the reporting window.
        {store.connection.value === 'snapshot' ? null : (
          <>
            {' '}
            <a href={formatRoute({ view: 'program', params: {} })}>Open the current Program view</a>
            .
          </>
        )}
      </p>
      <FlowPart flow={flow} />
      <ForecastPart reading={forecast} today={today} days={days} />
      <WorkPart reading={work} days={days} />
      <AgentsPart reading={scorecard} days={days} />
    </div>
  );
}

/** A reading Clara refused, said where its numbers would be. */
function Refused({ error }: { error: CallError }) {
  return <EmptyState title={error.message}>{error.hint}</EmptyState>;
}

// -----------------------------------------------------------------------------------------
// Flow
// -----------------------------------------------------------------------------------------

function FlowPart({ flow }: { flow: FlowReport | CallError | undefined }) {
  // Until the first reading arrives the place is kept, so nothing below jumps.
  if (flow === undefined) {
    return (
      <section class="report-section insights-waiting" aria-busy="true">
        <Skeleton />
      </section>
    );
  }
  if (isRefusal(flow)) {
    return (
      <section class="report-section" aria-labelledby="insights-flow">
        <h2 class="report-heading" id="insights-flow">
          Flow
        </h2>
        <Refused error={flow} />
      </section>
    );
  }
  return (
    <>
      <div class="insights-figures">
        <dl class="report-stats">
          {figuresOf(flow).map((figure) => (
            <div key={figure.key} class="report-stat">
              <dt class="report-stat-label">{figure.label}</dt>
              <dd class="report-stat-value">{figure.value}</dd>
              <dd class="insights-note">{figure.note}</dd>
            </div>
          ))}
        </dl>
        <p class="insights-about">
          Cycle time runs from the first move to in progress until done, lead time from created
          until done. 85% of the tickets took no longer than the time under each median.
        </p>
      </div>
      <section class="report-section" aria-labelledby="insights-flow">
        <h2 class="report-heading" id="insights-flow">
          Flow
        </h2>
        <div class="report-charts">
          <Throughput flow={flow} />
          <CumulativeFlow flow={flow} />
        </div>
      </section>
      <Velocity flow={flow} />
    </>
  );
}

/** The tickets, or points, done each week of the window, as bars in the chart blue. */
function Throughput({ flow }: { flow: FlowReport }) {
  const [chosen, setChosen] = useState<Unit | undefined>(undefined);
  const hasPoints = unitOf(flow) === 'points';
  const unit: Unit = hasPoints ? (chosen ?? 'points') : 'tickets';
  const bars = barsOf(flow, unit);
  const box = useRef<SVGSVGElement>(null);
  const size = useSize(box);
  const max = Math.max(0, ...bars.map((bar) => bar.value));
  const slots = slotsOf(bars.length, max, size.width, size.height, 'bars');
  const { at, picked, handlers } = usePick(bars.length, box, slots);
  const shown: Bar | undefined = bars[at];
  const total = bars.reduce((sum, bar) => sum + bar.value, 0);
  const summary = `Done each week, in ${unit}: ${plural(total, unit === 'points' ? 'point' : 'ticket')} over ${plural(bars.length, 'week')}.`;

  return (
    <figure class="chart" aria-labelledby="throughput-title">
      <figcaption class="chart-head">
        <div class="chart-title-row">
          <h3 class="chart-title" id="throughput-title">
            Done each week
          </h3>
          {hasPoints ? (
            <fieldset class="segmented">
              <legend class="visually-hidden">Count in</legend>
              {(['points', 'tickets'] as const).map((value) => (
                <label key={value} class="segmented-option">
                  <input
                    type="radio"
                    name="throughput-unit"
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
        <p
          class="chart-readout"
          id="throughput-readout"
          aria-live={picked === undefined ? 'off' : 'polite'}
        >
          {shown === undefined ? null : (
            <>
              <span class="chart-day">{shown.label}</span>
              <span class="chart-key">
                {/* Spaces the flex layout leaves out, so the words read apart when announced. */}{' '}
                <svg class="chart-swatch" viewBox="0 0 8 8" aria-hidden="true">
                  <rect class="insights-bar-mark" x="0" y="0" width="8" height="8" rx="2" />
                </svg>
                <strong class="chart-value">{shown.value}</strong>{' '}
                <span>{barWord(shown, unit)}</span>
              </span>
            </>
          )}
        </p>
      </figcaption>
      <svg
        ref={box}
        class="chart-plot"
        role="img"
        aria-label={summary}
        aria-describedby="throughput-readout"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys pick a week, as the pointer does.
        tabIndex={0}
        {...handlers}
      >
        {size.width === 0 ? null : (
          <>
            <ValueAxis slots={slots} />
            <DateAxis slots={slots} dates={bars.map((bar) => bar.week)} width={size.width} />
            {picked === undefined ? null : (
              <rect
                class="insights-hover"
                x={slots.left + slots.slot * at}
                y={slots.top}
                width={slots.slot}
                height={slots.bottom - slots.top}
              />
            )}
            {bars.map((bar, index) => (
              <path
                key={bar.week}
                class={bar.partial ? 'insights-bar-mark insights-bar-partial' : 'insights-bar-mark'}
                d={barPath(slots.x(index), slots.y(bar.value), slots.width, slots.bottom, true)}
              />
            ))}
          </>
        )}
      </svg>
      <details class="report-numbers">
        <summary>Show the numbers</summary>
        <table class="report-table">
          <caption class="visually-hidden">Done each week, in {unit}</caption>
          <thead>
            <tr>
              <th scope="col">Week</th>
              <th scope="col">Done, in {unit}</th>
            </tr>
          </thead>
          <tbody>
            {bars.map((bar) => (
              <tr key={bar.week}>
                <th scope="row">{bar.label}</th>
                <td>{bar.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

/**
 * How many tickets stood in each state at the end of each day, stacked with the work done at
 * the bottom: a band that widens is work piling up there. A column a day, or a week once the
 * window is long.
 */
function CumulativeFlow({ flow }: { flow: FlowReport }) {
  const columns = columnsOf(flow.flow);
  const box = useRef<SVGSVGElement>(null);
  const size = useSize(box);
  const max = Math.max(0, ...columns.map((column) => column.total));
  const slots = slotsOf(columns.length, max, size.width, size.height, 'columns');
  const { at, picked, handlers } = usePick(columns.length, box, slots);
  const shown: Column | undefined = columns[at];
  const weekly = columns.length < flow.flow.length;
  const latest = columns.at(-1);
  const summary =
    latest === undefined
      ? 'Tickets by state: nothing to chart.'
      : `Tickets by state at the end of each ${weekly ? 'week' : 'day'}. Latest: ${KEY_ORDER.map((band) => `${latest.counts[band.key]} ${band.label.toLowerCase()}`).join(', ')}.`;

  return (
    <figure class="chart" aria-labelledby="flow-title">
      <figcaption class="chart-head">
        <div class="chart-title-row">
          <h3 class="chart-title" id="flow-title">
            Tickets by state
          </h3>
        </div>
        <p
          class="chart-readout"
          id="flow-readout"
          aria-live={picked === undefined ? 'off' : 'polite'}
        >
          {shown === undefined ? null : (
            <>
              <span class="chart-day">{dayLabel(shown.date)}</span>
              {KEY_ORDER.map((band) => (
                <span key={band.key} class="chart-key">
                  {' '}
                  <svg class="chart-swatch" viewBox="0 0 8 8" aria-hidden="true">
                    <rect
                      class={`insights-flow-${band.key}`}
                      x="0"
                      y="0"
                      width="8"
                      height="8"
                      rx="2"
                    />
                  </svg>
                  <strong class="chart-value">{shown.counts[band.key]}</strong>{' '}
                  <span>{band.label.toLowerCase()}</span>
                </span>
              ))}
            </>
          )}
        </p>
      </figcaption>
      <svg
        ref={box}
        class="chart-plot"
        role="img"
        aria-label={summary}
        aria-describedby="flow-readout"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys pick a day, as the pointer does.
        tabIndex={0}
        {...handlers}
      >
        {size.width === 0 ? null : (
          <>
            <ValueAxis slots={slots} />
            <DateAxis
              slots={slots}
              dates={columns.map((column) => column.date)}
              width={size.width}
            />
            {columns.map((column, index) => (
              <g
                key={column.date}
                class={picked !== undefined && index !== at ? 'insights-column-quiet' : undefined}
              >
                {segmentsOf(column, slots, index).map((segment) => (
                  <path key={segment.key} class={`insights-flow-${segment.key}`} d={segment.path} />
                ))}
              </g>
            ))}
          </>
        )}
      </svg>
      <p class="insights-chart-note">
        The backlog is left out: work joins the chart once it is ready to be done.
        {weekly ? ' Each column is the end of a week.' : null}
        {daysWithWork(columns) === 1 ? ` ${FEW_DAYS}` : null}
      </p>
      <details class="report-numbers">
        <summary>Show the numbers</summary>
        <table class="report-table">
          <caption class="visually-hidden">Tickets by state at the end of each day</caption>
          <thead>
            <tr>
              <th scope="col">{weekly ? 'Week to' : 'Day'}</th>
              {KEY_ORDER.map((band) => (
                <th key={band.key} scope="col">
                  {band.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {columns.map((column) => (
              <tr key={column.date}>
                <th scope="row">{dayLabel(column.date)}</th>
                {KEY_ORDER.map((band) => (
                  <td key={band.key}>{column.counts[band.key]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

/** Points committed and done in the sprints closed most recently. */
function Velocity({ flow }: { flow: FlowReport }) {
  const changes = canChange(useClara());
  return (
    <section class="report-section" aria-labelledby="insights-velocity">
      <h2 class="report-heading" id="insights-velocity">
        Velocity
      </h2>
      {flow.velocity.length === 0 ? (
        <p class="report-empty">
          No sprint has closed yet. Velocity starts when one does
          {changes ? (
            <>
              : <a href={formatRoute({ view: 'sprint', params: {} })}>close a sprint</a>
            </>
          ) : null}
          .
        </p>
      ) : (
        <table class="report-table">
          <caption class="visually-hidden">The last closed sprints</caption>
          <thead>
            <tr>
              <th scope="col">Sprint</th>
              <th scope="col">Points done</th>
              <th scope="col">Tickets done</th>
            </tr>
          </thead>
          <tbody>
            {flow.velocity.map((sprint) => (
              <tr key={sprint.sprint}>
                <th scope="row">
                  <a href={formatRoute({ view: 'sprint', sprint: sprint.sprint, params: {} })}>
                    {sprint.sprint}
                  </a>{' '}
                  {sprint.name}
                </th>
                <td>
                  {sprint.done} of {plural(sprint.committed, 'point')}
                </td>
                <td>
                  {sprint.tickets_done} of {plural(sprint.tickets, 'ticket')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

// -----------------------------------------------------------------------------------------
// Forecast
// -----------------------------------------------------------------------------------------

function ForecastPart({
  reading,
  today,
  days,
}: {
  reading: ForecastReading | CallError | undefined;
  today: string;
  days: number;
}) {
  if (reading === undefined) {
    return (
      <section class="report-section insights-waiting-short" aria-busy="true">
        <Skeleton />
      </section>
    );
  }
  return (
    <section class="report-section" aria-labelledby="insights-forecast">
      <h2 class="report-heading" id="insights-forecast">
        Forecast
      </h2>
      {isRefusal(reading) ? (
        <Refused error={reading} />
      ) : (
        <ForecastBody reading={reading} today={today} days={days} />
      )}
    </section>
  );
}

function ForecastBody({
  reading,
  today,
  days,
}: {
  reading: ForecastReading;
  today: string;
  days: number;
}) {
  const changes = canChange(useClara());
  const { forecast } = reading;
  const left = plural(forecast.remaining, 'ticket');
  const scope = (
    <p class="insights-scope">
      For {reading.scope}: {left} left.
    </p>
  );
  if ('cannot' in forecast) {
    return (
      <>
        {scope}
        <p class="report-empty">
          {forecast.cannot} {forecastHint(forecast, days, changes)}
        </p>
        <p class="insights-about">{basisOf(forecast)}</p>
      </>
    );
  }
  const by = byWord(forecast, today);
  const rough = roughWord(forecast);
  return (
    <>
      {scope}
      <dl class="report-stats insights-odds">
        {oddsOf(forecast, today).map((odds) => (
          <div key={odds.chance} class="report-stat">
            <dt class="report-stat-label">{odds.chance}% likely by</dt>
            <dd class="report-stat-value">{odds.when}</dd>
            <dd class="insights-note">{odds.note}</dd>
          </div>
        ))}
      </dl>
      {by === undefined ? null : <p class="insights-by">{by}</p>}
      <p class="insights-about">
        {basisOf(forecast)}
        {rough === undefined ? null : ` ${rough}`}
      </p>
    </>
  );
}

// -----------------------------------------------------------------------------------------
// Agents
// -----------------------------------------------------------------------------------------

function AgentsPart({
  reading,
  days,
}: {
  reading: ScorecardReading | CallError | undefined;
  days: number;
}) {
  const changes = canChange(useClara());
  if (reading === undefined) {
    return (
      <section class="report-section insights-waiting-short" aria-busy="true">
        <Skeleton />
      </section>
    );
  }
  return (
    <section class="report-section" aria-labelledby="insights-agents">
      <h2 class="report-heading" id="insights-agents">
        Agents <span class="report-count">the last {days} days</span>
      </h2>
      {isRefusal(reading) ? (
        <Refused error={reading} />
      ) : reading.rows.length === 0 ? (
        <p class="report-empty">
          No agent has handed in work or finished a run in this time.
          {changes ? (
            <>
              {' '}
              Start one with <code>clara start &lt;id&gt;</code>, or connect one with{' '}
              <code>clara mcp</code>.
            </>
          ) : null}
        </p>
      ) : (
        <section
          class="insights-table-scroll"
          aria-labelledby="insights-agents-caption"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a phone scrolls the table sideways, and a keyboard must reach it to.
          tabIndex={0}
        >
          <table class="report-table insights-agents">
            <caption class="visually-hidden" id="insights-agents-caption">
              Each agent and model over the last {days} days
            </caption>
            <thead>
              <tr>
                <th scope="col">Agent and model</th>
                <th scope="col">Finished</th>
                <th scope="col">First pass</th>
                <th scope="col">Average time</th>
                <th scope="col">Runs</th>
                <th scope="col">Spend</th>
                <th scope="col">A ticket</th>
                <th scope="col">A point</th>
              </tr>
            </thead>
            <tbody>
              {reading.rows.map((row) => {
                const { agent, model } = agentWords(row);
                return (
                  <tr key={`${row.agent} ${row.model ?? ''}`}>
                    <th scope="row">
                      <span class="insights-agent">
                        <Mark actor={row.agent} size="sm" />
                        <span class="insights-agent-words">
                          <span>{agent}</span>
                          <Hidden> (agent), </Hidden>
                          <span class="insights-model">{model}</span>
                        </span>
                      </span>
                    </th>
                    <td>
                      {row.finished} of {row.handed_in}
                    </td>
                    <td>{firstPassWord(row)}</td>
                    <td>{hoursWord(row.avg_hours)}</td>
                    <td>{row.runs}</td>
                    <td>{spentWord(row, row.spend_usd)}</td>
                    <td>{spentWord(row, row.avg_spend_usd)}</td>
                    <td>{spentWord(row, row.spend_per_point)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
    </section>
  );
}
