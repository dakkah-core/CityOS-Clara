import { useMemo } from 'preact/hooks';
import type { Program } from '../../../library/program/model.js';
import { Button, EmptyState } from '../../components/ui.js';
import css from './program.module.css';
import { datePosition, type ScheduleItem, scheduleOf } from './schedule-facts.js';

const LIMIT = 150;
const LEFT = 230;
const WIDTH = 540;
const ROW = 40;
const TOP = 45;

function Items({
  title,
  items,
  onSelect,
}: {
  title: string;
  items: ScheduleItem[];
  onSelect(id: string): void;
}) {
  return (
    <section>
      <h4>
        {title} ({items.length})
      </h4>
      {items.length === 0 ? (
        <p class={css.muted}>None recorded.</p>
      ) : (
        <ul>
          {items.slice(0, LIMIT).map((item) => (
            <li key={item.id}>
              <Button size="sm" kind="quiet" onClick={() => onSelect(item.id)}>
                {item.title} ({item.id})
              </Button>
            </li>
          ))}
        </ul>
      )}
      {items.length > LIMIT ? (
        <p class={css.muted}>
          Showing {LIMIT} of {items.length}; use the program table for the full loaded list.
        </p>
      ) : null}
    </section>
  );
}

export function ProgramSchedule({
  program,
  selected,
  onSelect,
  omittedRelationships = 0,
}: {
  program: Program;
  selected: string | undefined;
  onSelect(id: string): void;
  omittedRelationships?: number;
}) {
  const schedule = useMemo(() => scheduleOf(program), [program]);
  const dated = schedule.dated.slice(0, LIMIT);
  const earliest = schedule.earliest;
  const latest = schedule.latest;
  const byId = useMemo(() => new Map(program.items.map((item) => [item.id, item])), [program]);
  const dateLabel = (value: number) => new Date(value).toISOString().slice(0, 10);
  const xOf = (value: number) =>
    LEFT + datePosition(value, earliest ?? value, latest ?? value, WIDTH);
  return (
    <div>
      <p class={css.muted}>
        Dates come from recorded fields only. A circle marks a start and a diamond marks a due date;
        a line connects both when known. Relationships do not move dates.
      </p>
      {schedule.dated.length === 0 ? (
        <EmptyState title="No dated work recorded.">
          Unscheduled and unknown items are listed separately below.
        </EmptyState>
      ) : (
        <>
          <p class={css.muted}>
            Showing {dated.length} of {schedule.dated.length} dated items. Items with a known date
            and unknown scheduling state are labeled unknown. The axis spans all loaded dated items,
            including items beyond the visible limit.
          </p>
          <section
            class={css.scheduleScroll}
            aria-label="Scrollable recorded program timeline"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need to scroll this overflow container.
            tabIndex={0}
          >
            {/* biome-ignore lint/a11y/useSemanticElements: SVG groups expose individually keyboard-selectable schedule items. */}
            <svg
              class={css.scheduleCanvas}
              role="group"
              aria-label="Recorded program dates"
              width="800"
              height={TOP + ROW * dated.length}
              viewBox={`0 0 800 ${TOP + ROW * dated.length}`}
            >
              {earliest === undefined || latest === undefined ? null : (
                <>
                  <line class={css.mapParent} x1={LEFT} x2={LEFT + WIDTH} y1="26" y2="26" />
                  <text
                    class={css.mapNodeMeta}
                    x={xOf(earliest)}
                    y="18"
                    textAnchor={earliest === latest ? 'middle' : 'start'}
                  >
                    {dateLabel(earliest)}
                  </text>
                  {earliest === latest ? null : (
                    <text class={css.mapNodeMeta} x={xOf(latest)} y="18" textAnchor="end">
                      {dateLabel(latest)}
                    </text>
                  )}
                </>
              )}
              {dated.map(({ item, start, due, state }, index) => {
                const y = TOP + index * ROW;
                const from = start === undefined ? undefined : xOf(start);
                const to = due === undefined ? undefined : xOf(due);
                const title = item.title.length > 20 ? `${item.title.slice(0, 19)}…` : item.title;
                const visibleTitle = `${title}${state === 'unknown' ? ' (unknown)' : ''}`;
                const spoken = `${visibleTitle}; full title ${item.title}; schedule ${state}, start ${item.start_date ?? 'unknown'}, due ${item.due_date ?? 'unknown'}`;
                return (
                  // biome-ignore lint/a11y/useSemanticElements: SVG requires an interactive group for each drawn row.
                  <g
                    key={item.id}
                    class={css.mapButton}
                    role="button"
                    tabIndex={0}
                    aria-pressed={selected === item.id}
                    aria-label={spoken}
                    onClick={() => onSelect(item.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onSelect(item.id);
                      }
                    }}
                  >
                    <title>{spoken}</title>
                    <rect
                      class={`${css.scheduleRow} ${selected === item.id ? css.mapSelected : ''}`}
                      x="0"
                      y={y - 17}
                      width="795"
                      height="34"
                      rx="4"
                    />
                    <text class={css.mapNodeMeta} x="8" y={y + 4}>
                      {visibleTitle}
                    </text>
                    {from !== undefined && to !== undefined ? (
                      <line class={css.scheduleBar} x1={from} x2={to} y1={y} y2={y} />
                    ) : null}
                    {from === undefined ? null : (
                      <circle class={css.scheduleStart} cx={from} cy={y} r="5">
                        <title>Start: {item.start_date}</title>
                      </circle>
                    )}
                    {to === undefined ? null : (
                      <rect
                        class={css.scheduleDue}
                        x={to - 4}
                        y={y - 4}
                        width="8"
                        height="8"
                        transform={`rotate(45 ${to} ${y})`}
                      >
                        <title>Due: {item.due_date}</title>
                      </rect>
                    )}
                  </g>
                );
              })}
            </svg>
          </section>
          <table class={css.table}>
            <caption>Recorded dates for visible items</caption>
            <thead>
              <tr>
                <th scope="col">Work item</th>
                <th scope="col">Schedule state</th>
                <th scope="col">Start</th>
                <th scope="col">Due</th>
              </tr>
            </thead>
            <tbody>
              {dated.map(({ item, state }) => (
                <tr key={item.id}>
                  <td>
                    <Button
                      size="sm"
                      kind="quiet"
                      aria-pressed={selected === item.id}
                      onClick={() => onSelect(item.id)}
                    >
                      {item.title} ({item.id})
                    </Button>
                  </td>
                  <td>{state}</td>
                  <td>{item.start_date ?? 'Unknown'}</td>
                  <td>{item.due_date ?? 'Unknown'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <Items title="Unscheduled" items={schedule.unscheduled} onSelect={onSelect} />
      <Items title="Schedule unknown" items={schedule.unknown} onSelect={onSelect} />
      {schedule.invalid.length === 0 ? null : (
        <section>
          <h4>Invalid or conflicting dates ({schedule.invalid.length})</h4>
          <p>These records are not plotted.</p>
          <ul>
            {schedule.invalid.slice(0, LIMIT).map(({ item, reason }) => (
              <li key={item.id}>
                <Button size="sm" kind="quiet" onClick={() => onSelect(item.id)}>
                  {item.title} ({item.id})
                </Button>{' '}
                {reason}
              </li>
            ))}
          </ul>
          {schedule.invalid.length > LIMIT ? <p>Only the first {LIMIT} are shown.</p> : null}
        </section>
      )}
      <section>
        <h4>Recorded relationships ({program.relationships.length})</h4>
        <p class={css.muted}>
          These are recorded links whose endpoints match the current Program search; this view does
          not infer dates or automatically reschedule work.
        </p>
        {program.relationships.length === 0 ? (
          <p>No relationships recorded.</p>
        ) : (
          <ul>
            {program.relationships.slice(0, LIMIT).map((relation) => (
              <li key={relation.id}>
                <Button size="sm" kind="quiet" onClick={() => onSelect(relation.from_id)}>
                  {byId.get(relation.from_id)?.title ?? relation.from_id}
                </Button>{' '}
                → {relation.kind} →{' '}
                <Button size="sm" kind="quiet" onClick={() => onSelect(relation.to_id)}>
                  {byId.get(relation.to_id)?.title ?? relation.to_id}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {omittedRelationships > 0 ? (
          <p class={css.muted}>
            {omittedRelationships} recorded relationships were hidden because at least one endpoint
            is outside the current search.
          </p>
        ) : null}
        {program.relationships.length > LIMIT ? (
          <p>
            Showing {LIMIT} of {program.relationships.length} relationships.
          </p>
        ) : null}
      </section>
    </div>
  );
}
