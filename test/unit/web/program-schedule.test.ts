import { describe, expect, it } from 'vitest';
import type { Program } from '../../../library/program/model.js';
import { dateMillis, datePosition, scheduleOf } from '../../../web/views/program/schedule-facts.js';

describe('program schedule', () => {
  const program: Program = {
    version: 1,
    items: [
      {
        id: 'range',
        title: 'Range',
        kind: 'task',
        child_inventory: 'complete',
        schedule_state: 'scheduled',
        start_date: '2026-12-01',
        due_date: '2026-12-04',
      },
      {
        id: 'partial',
        title: 'Partial',
        kind: 'task',
        child_inventory: 'unknown',
        due_date: '2026-12-03',
      },
      {
        id: 'no-date',
        title: 'Unscheduled',
        kind: 'task',
        child_inventory: 'unknown',
        schedule_state: 'unscheduled',
      },
      { id: 'unknown', title: 'Unknown', kind: 'task', child_inventory: 'unknown' },
    ],
    sources: [],
    relationships: [{ id: 'dependency', from_id: 'range', to_id: 'unknown', kind: 'blocks' }],
  };

  it('uses only recorded dates and leaves a missing state unknown even when a date exists', () => {
    const schedule = scheduleOf(program);
    expect(schedule.dated.map((entry) => [entry.item.id, entry.state])).toEqual([
      ['range', 'scheduled'],
      ['partial', 'unknown'],
    ]);
    expect(schedule.unscheduled.map((item) => item.id)).toEqual(['no-date']);
    expect(schedule.unknown.map((item) => item.id)).toEqual(['unknown']);
    expect(schedule.dated[1]?.start).toBeUndefined();
    expect(schedule.earliest).toBe(dateMillis('2026-12-01'));
    expect(schedule.latest).toBe(dateMillis('2026-12-04'));
  });

  it('does not turn a relationship into an inferred date or schedule state', () => {
    const without = scheduleOf({ ...program, relationships: [] });
    expect(scheduleOf(program)).toEqual(without);
    expect(program.items[3]?.start_date).toBeUndefined();
  });

  it('keeps invalid or conflicting dates out of the plotted data', () => {
    const bad = {
      ...program,
      items: [
        {
          id: 'bad-day',
          title: 'Bad',
          kind: 'task',
          child_inventory: 'unknown' as const,
          due_date: '2026-02-29',
        },
        {
          id: 'reversed',
          title: 'Reversed',
          kind: 'task',
          child_inventory: 'unknown' as const,
          start_date: '2026-12-10',
          due_date: '2026-12-01',
        },
        {
          id: 'contradiction',
          title: 'Conflict',
          kind: 'task',
          child_inventory: 'unknown' as const,
          schedule_state: 'unscheduled' as const,
          start_date: '2026-12-01',
        },
      ],
    };
    const result = scheduleOf(bad);
    expect(result.dated).toHaveLength(0);
    expect(result.invalid.map((entry) => entry.item.id)).toEqual([
      'bad-day',
      'reversed',
      'contradiction',
    ]);
    expect(dateMillis('2024-02-29')).toBeDefined();
    expect(dateMillis('2026-02-29')).toBeUndefined();
  });

  it('centres a single recorded date without inventing another date', () => {
    const only = dateMillis('2026-12-01');
    expect(only).toBeDefined();
    if (only === undefined) throw new Error('fixture date invalid');
    expect(datePosition(only, only, only, 540)).toBe(270);
  });
});
