import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Event } from '../../../web/client/types.js';
import { newest } from '../../../web/views/activity/facts.js';
import {
  changedAt,
  columnsOf,
  momentOf,
  type PastTicket,
  position,
  type Stop,
  stopAt,
  stopsOf,
} from '../../../web/views/activity/moments.js';

let count = 0;
function event(ts: string, ticket?: string, kind = 'moved'): Event {
  count++;
  return { v: 1, id: `E${count}`, ts, actor: 'ada', kind, ...(ticket && { ticket }) };
}

describe('the moments the board changed', () => {
  it('are the feed’s moments oldest first, one stop for what was written at one moment', () => {
    // The feed is newest first; a command that wrote three events wrote them in one second.
    const created = event('2026-11-12T09:00:00Z', 'PAY-1', 'created');
    const assigned = event('2026-11-12T09:00:00Z', 'PAY-1', 'assigned');
    const sprint = event('2026-11-12T09:00:00Z', 'PAY-1', 'sprint_set');
    const moved = event('2026-11-12T15:04:09Z', 'PAY-1');
    const later = event('2026-11-13T08:30:00Z', 'PAY-2');
    const stops = stopsOf([later, moved, sprint, assigned, created]);
    expect(stops.map((stop) => stop.ts)).toEqual([
      '2026-11-12T09:00:00Z',
      '2026-11-12T15:04:09Z',
      '2026-11-13T08:30:00Z',
    ]);
    // At one moment, in the order the log wrote them.
    expect(stops[0]?.events).toEqual([created, assigned, sprint]);
    expect(stops[1]?.events).toEqual([moved]);
  });

  it('take time order over the order the feed came in, as branches merge out of order', () => {
    const early = event('2026-11-10T10:00:00Z');
    const late = event('2026-11-11T10:00:00Z');
    // A branch merged later brought an older event after a newer one.
    expect(stopsOf([early, late]).map((stop) => stop.ts)).toEqual([early.ts, late.ts]);
  });

  it('count one moment written two ways once, and leave out a time that is not one', () => {
    const utc = event('2026-11-12T15:00:00Z');
    const zoned = event('2026-11-12T16:00:00+01:00');
    const broken = event('yesterday');
    const stops = stopsOf([zoned, broken, utc]);
    expect(stops).toHaveLength(1);
    expect(stops[0]?.events).toEqual([utc, zoned]);
    expect(stopsOf([])).toEqual([]);
  });

  it('keep every event once, at strictly later moments', () => {
    const moments = fc
      .integer({ min: 0, max: 50 })
      .map((second) =>
        new Date(Date.UTC(2026, 10, 12, 9, 0, second)).toISOString().replace('.000', ''),
      );
    fc.assert(
      fc.property(fc.array(moments, { maxLength: 40 }), (times) => {
        const events = times.map((ts) => event(ts));
        const stops = stopsOf(events);
        expect(stops.flatMap((stop) => stop.events).length).toBe(events.length);
        for (let i = 1; i < stops.length; i++) {
          expect((stops[i] as Stop).time).toBeGreaterThan((stops[i - 1] as Stop).time);
        }
        for (const stop of stops) {
          for (const each of stop.events) expect(Date.parse(each.ts)).toBe(stop.time);
        }
      }),
    );
  });
});

describe('a moment', () => {
  it('reads a day as its last millisecond in UTC, as `board.at` does', () => {
    expect(momentOf('2026-11-12')).toBe(Date.parse('2026-11-12T23:59:59.999Z'));
  });

  it('reads a time with its zone, to the millisecond', () => {
    expect(momentOf('2026-11-12T15:04:09Z')).toBe(Date.parse('2026-11-12T15:04:09Z'));
    expect(momentOf('2026-11-12T16:04:09+01:00')).toBe(Date.parse('2026-11-12T15:04:09Z'));
    expect(momentOf('2026-11-12T15:04:09.250Z')).toBe(Date.parse('2026-11-12T15:04:09.250Z'));
  });

  it('is not a time without a zone, a day not on the calendar, or words', () => {
    for (const text of [
      '2026-11-12T15:04:09',
      '2026-02-30',
      'yesterday',
      '',
      '2026-11-12 15:04Z',
    ]) {
      expect(momentOf(text), text).toBeUndefined();
    }
  });

  it('shows the last stop at or before it, or none before the first', () => {
    const stops = stopsOf([
      event('2026-11-12T12:00:00Z'),
      event('2026-11-12T11:00:00Z'),
      event('2026-11-12T10:00:00Z'),
    ]);
    expect(stopAt(stops, Date.parse('2026-11-12T09:59:59Z'))).toBe(-1);
    expect(stopAt(stops, Date.parse('2026-11-12T10:00:00Z'))).toBe(0);
    expect(stopAt(stops, Date.parse('2026-11-12T11:30:00Z'))).toBe(1);
    expect(stopAt(stops, Date.parse('2026-11-12T12:00:00Z'))).toBe(2);
    expect(stopAt(stops, Date.parse('2027-01-01T00:00:00Z'))).toBe(2);
    expect(stopAt([], 0)).toBe(-1);
  });

  it('finds the same stop as reading them one by one', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 0, max: 1000 }), { maxLength: 30 }),
        fc.integer({ min: -10, max: 1010 }),
        (times, time) => {
          const stops: Stop[] = [...times]
            .sort((a, b) => a - b)
            .map((each) => ({ ts: String(each), time: each, events: [] }));
          const expected = stops.findLastIndex((stop) => stop.time <= time);
          expect(stopAt(stops, time)).toBe(expected);
        },
      ),
    );
  });
});

describe('the board at a moment', () => {
  const ticket = (id: string, status: PastTicket['status']): PastTicket => ({
    id,
    title: `Ticket ${id}`,
    status,
  });

  it('has every column, in the board’s order, each ticket in the order it came', () => {
    const columns = columnsOf([
      ticket('PAY-1', 'done'),
      ticket('PAY-2', 'todo'),
      ticket('PAY-3', 'done'),
    ]);
    expect(columns.map((column) => column.status)).toEqual([
      'backlog',
      'todo',
      'in_progress',
      'blocked',
      'in_review',
      'done',
    ]);
    expect(columns[1]?.tickets.map((each) => each.id)).toEqual(['PAY-2']);
    expect(columns[5]?.tickets.map((each) => each.id)).toEqual(['PAY-1', 'PAY-3']);
    expect(columns[0]?.tickets).toEqual([]);
  });

  it('marks the tickets the moment’s events name', () => {
    const [stop] = stopsOf([
      event('2026-11-12T09:00:00Z', 'PAY-1'),
      event('2026-11-12T09:00:00Z', 'PAY-4'),
      event('2026-11-12T09:00:00Z'),
    ]);
    expect([...changedAt(stop)].sort()).toEqual(['PAY-1', 'PAY-4']);
    expect(changedAt(undefined).size).toBe(0);
  });
});

describe('where the scrubber stands', () => {
  it('counts changes, and says when older ones are not here', () => {
    expect(position(0, 12, false)).toBe('Change 1 of 12.');
    expect(position(11, 12, false)).toBe('Change 12 of 12.');
    expect(position(3, 1000, true)).toBe('Change 4 of the newest 1000.');
    expect(position(-1, 12, false)).toBe('Before the first change.');
    expect(position(-1, 1, true)).toBe('Before the newest 1 change.');
  });

  it('opens on the newest moment, whatever order the feed came in', () => {
    expect(
      newest([
        event('2026-11-12T09:00:00Z'),
        event('2026-11-13T09:00:00Z'),
        event('not a time'),
        event('2026-11-11T09:00:00Z'),
      ]),
    ).toBe('2026-11-13T09:00:00Z');
    expect(newest([])).toBeUndefined();
  });
});
