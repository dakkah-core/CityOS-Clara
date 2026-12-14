import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  parseProgramText,
  programItemSchema,
  serializeProgram,
} from '../../../library/program/model.js';

const item = { id: 'a', title: 'Work', kind: 'task', child_inventory: 'unknown' };

describe('program schedule dates', () => {
  it('leaves absent scheduling unknown and preserves unrelated extension fields', () => {
    const program = parseProgramText(
      JSON.stringify({
        version: 1,
        items: [{ ...item, custom: { retained: true } }],
        sources: [],
        relationships: [],
      }),
    );
    expect(program.items[0]?.schedule_state).toBeUndefined();
    expect(program.items[0]?.start_date).toBeUndefined();
    expect(program.items[0]?.due_date).toBeUndefined();
    expect(parseProgramText(serializeProgram(program)).items[0]?.custom).toEqual({
      retained: true,
    });
  });

  it('distinguishes explicitly unscheduled from an unknown state', () => {
    expect(programItemSchema.parse({ ...item, schedule_state: 'unscheduled' }).schedule_state).toBe(
      'unscheduled',
    );
    expect(programItemSchema.parse({ ...item, schedule_state: 'unknown' }).schedule_state).toBe(
      'unknown',
    );
    expect(
      programItemSchema.parse({
        ...item,
        schedule_state: 'unscheduled',
        start_date: null,
        due_date: null,
      }).schedule_state,
    ).toBe('unscheduled');
  });

  it('keeps a partial known date without inferring the schedule state', () => {
    const parsed = programItemSchema.parse({ ...item, due_date: '2028-02-29' });
    expect(parsed.due_date).toBe('2028-02-29');
    expect(parsed.schedule_state).toBeUndefined();
    expect(
      programItemSchema.safeParse({ ...item, schedule_state: 'unknown', start_date: '2028-02-29' })
        .success,
    ).toBe(true);
  });

  it('accepts scheduled work with one or two real dates, including the same day', () => {
    expect(
      programItemSchema.safeParse({
        ...item,
        schedule_state: 'scheduled',
        start_date: '2028-02-29',
      }).success,
    ).toBe(true);
    expect(
      programItemSchema.safeParse({ ...item, schedule_state: 'scheduled', due_date: '2028-03-01' })
        .success,
    ).toBe(true);
    expect(
      programItemSchema.safeParse({
        ...item,
        schedule_state: 'scheduled',
        start_date: '2028-02-29',
        due_date: '2028-02-29',
      }).success,
    ).toBe(true);
  });

  it('rejects nonexistent or malformed dates, reversed dates, and contradictory states', () => {
    for (const value of ['2027-02-29', '2026-04-31', '2026-2-01', 'tomorrow']) {
      expect(programItemSchema.safeParse({ ...item, due_date: value }).success).toBe(false);
    }
    expect(
      programItemSchema.safeParse({ ...item, start_date: '2026-02-02', due_date: '2026-02-01' })
        .success,
    ).toBe(false);
    expect(
      programItemSchema.safeParse({
        ...item,
        schedule_state: 'unscheduled',
        due_date: '2026-02-01',
      }).success,
    ).toBe(false);
    expect(
      programItemSchema.safeParse({
        ...item,
        schedule_state: 'scheduled',
        start_date: null,
        due_date: null,
      }).success,
    ).toBe(false);
  });

  it('retains object shape metadata and exports a typed input schema', () => {
    expect(programItemSchema.shape).toHaveProperty('schedule_state');
    const schema = z.toJSONSchema(programItemSchema, { io: 'input', unrepresentable: 'any' });
    expect(schema).toMatchObject({
      type: 'object',
      properties: { schedule_state: {}, start_date: {}, due_date: {} },
    });
  });
});
