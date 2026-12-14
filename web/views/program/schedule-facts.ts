import type { Program, ProgramItem } from '../../../library/program/model.js';

/** Explicit dates are display inputs; the view never infers dates or a schedule state. */
export type ScheduleItem = ProgramItem & {
  schedule_state?: 'unknown' | 'unscheduled' | 'scheduled';
  start_date?: string | null;
  due_date?: string | null;
};

export interface DatedItem {
  item: ScheduleItem;
  start?: number;
  due?: number;
  state: 'scheduled' | 'unknown';
}

export interface ScheduleReading {
  dated: DatedItem[];
  unscheduled: ScheduleItem[];
  unknown: ScheduleItem[];
  invalid: { item: ScheduleItem; reason: string }[];
  earliest?: number;
  latest?: number;
}

/** Validate calendar dates without using the user's timezone or normalizing bad dates. */
export function dateMillis(value: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const millis = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(millis) || new Date(millis).toISOString().slice(0, 10) !== value)
    return undefined;
  return millis;
}

export function scheduleOf(program: Program): ScheduleReading {
  const result: ScheduleReading = { dated: [], unscheduled: [], unknown: [], invalid: [] };
  const dates: number[] = [];
  for (const raw of program.items) {
    const item = raw as ScheduleItem;
    const start = item.start_date == null ? undefined : dateMillis(item.start_date);
    const due = item.due_date == null ? undefined : dateMillis(item.due_date);
    const state = item.schedule_state ?? 'unknown';
    if (
      (item.start_date != null && start === undefined) ||
      (item.due_date != null && due === undefined)
    ) {
      result.invalid.push({ item, reason: 'A recorded date is invalid.' });
    } else if (start !== undefined && due !== undefined && start > due) {
      result.invalid.push({ item, reason: 'The start is after the due date.' });
    } else if (state === 'unscheduled' && (start !== undefined || due !== undefined)) {
      result.invalid.push({ item, reason: 'The item is marked unscheduled but has a date.' });
    } else if (state === 'scheduled' && start === undefined && due === undefined) {
      result.invalid.push({ item, reason: 'The item is marked scheduled but has no date.' });
    } else if (start !== undefined || due !== undefined) {
      result.dated.push({
        item,
        start,
        due,
        state: state === 'scheduled' ? 'scheduled' : 'unknown',
      });
      if (start !== undefined) dates.push(start);
      if (due !== undefined) dates.push(due);
    } else if (state === 'unscheduled') result.unscheduled.push(item);
    else result.unknown.push(item);
  }
  // Avoid spreading a large portfolio into a function call.
  for (const value of dates) {
    result.earliest = result.earliest === undefined ? value : Math.min(result.earliest, value);
    result.latest = result.latest === undefined ? value : Math.max(result.latest, value);
  }
  return result;
}

/** Position known dates only; a single date is centred and never assigned a made-up range. */
export function datePosition(
  value: number,
  earliest: number,
  latest: number,
  width: number,
): number {
  return latest === earliest ? width / 2 : ((value - earliest) / (latest - earliest)) * width;
}
