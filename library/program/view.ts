/** Versioned, board-owned Program view presets. */
import { z } from 'zod';
import { fail } from '../errors.js';
import { slugSchema } from '../model/schemas.js';
import { refuseUnsafeKeys } from './model.js';
import { PROGRAM_QUERY_LIMIT, programQueryError } from './query.js';
import type { ProgramTableSortDirection, ProgramTableSortKey } from './view-fields.js';
import { PROGRAM_TABLE_SORT_KEYS } from './view-fields.js';

export type { ProgramTableSortDirection, ProgramTableSortKey } from './view-fields.js';
export { PROGRAM_TABLE_SORT_KEYS } from './view-fields.js';

export const PROGRAM_VIEW_LIMIT = 100;
export const PROGRAM_VIEW_FILE_LIMIT = 32_768;

export const programTableSortSchema = z.object({
  key: z.enum(PROGRAM_TABLE_SORT_KEYS),
  direction: z.enum(['asc', 'desc']),
});

export interface ProgramTableSort {
  key: ProgramTableSortKey;
  direction: ProgramTableSortDirection;
}

export const programViewSchema = z
  .object({
    v: z.literal(1),
    name: slugSchema,
    /** Empty means all recorded Program items and supports sort-only presets. */
    query: z.string().max(PROGRAM_QUERY_LIMIT),
    sort: programTableSortSchema.optional(),
  })
  .strict();

export interface ProgramSavedView extends z.infer<typeof programViewSchema> {
  /** Unknown extension fields are kept on read and when a view is updated. */
  extra?: Record<string, unknown>;
}

const knownKeys = ['v', 'name', 'query', 'sort'] as const;

function objectFromJson(text: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw fail(
      'PARSE_ERROR',
      'The Program view is not valid JSON.',
      'Repair the file before using it.',
    );
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw fail(
      'PARSE_ERROR',
      'The Program view must be a JSON object.',
      'Repair the file before using it.',
    );
  }
  refuseUnsafeKeys(value);
  return value as Record<string, unknown>;
}

/** Parse one bounded Program preset; never interpret an unknown version as an empty view. */
export function parseProgramView(text: string, expectedName?: string): ProgramSavedView {
  if (new TextEncoder().encode(text).byteLength > PROGRAM_VIEW_FILE_LIMIT) {
    throw fail(
      'LIMIT_EXCEEDED',
      'The Program view file is too large to read.',
      'Keep it under 32 KiB.',
    );
  }
  const raw = objectFromJson(text);
  if (typeof raw.v === 'number' && raw.v > 1) {
    throw fail(
      'UNSUPPORTED_VERSION',
      `This Program view uses format version ${raw.v}; this Clara reads version 1.`,
      'Upgrade Clara before using or editing this view.',
    );
  }
  const known: Record<string, unknown> = {};
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if ((knownKeys as readonly string[]).includes(key)) known[key] = value;
    else extra[key] = value;
  }
  const parsed = programViewSchema.safeParse(known);
  if (!parsed.success) {
    throw fail(
      'PARSE_ERROR',
      'The Program view has invalid fields.',
      'Repair the file before using it.',
    );
  }
  if (expectedName !== undefined && parsed.data.name !== expectedName) {
    throw fail(
      'PARSE_ERROR',
      'The Program view name does not match its file name.',
      'Rename the file or correct its name field.',
    );
  }
  const queryError = programQueryError(parsed.data.query);
  if (queryError !== undefined) throw fail('INVALID_QUERY', queryError, 'Repair the saved query.');
  return Object.keys(extra).length > 0 ? { ...parsed.data, extra } : parsed.data;
}

/** Stable JSON; extension keys are retained after the known v1 fields. */
export function serializeProgramView(view: ProgramSavedView): string {
  const { extra, ...known } = view;
  const ordered: Record<string, unknown> = {
    v: known.v,
    name: known.name,
    query: known.query,
    ...(known.sort === undefined ? {} : { sort: known.sort }),
  };
  for (const [key, value] of Object.entries(extra ?? {})) {
    if (!(key in ordered)) ordered[key] = value;
  }
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

export function programViewByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

export function sameProgramView(left: ProgramSavedView, right: ProgramSavedView): boolean {
  return (
    left.name === right.name &&
    left.query === right.query &&
    JSON.stringify(left.sort ?? null) === JSON.stringify(right.sort ?? null) &&
    JSON.stringify(left.extra ?? {}) === JSON.stringify(right.extra ?? {})
  );
}
