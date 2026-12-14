/** Portable file format for an explicitly scoped program portfolio. */
import { z } from 'zod';
import { dateSchema } from '../model/schemas.js';

/** This path is relative to a board's .clara storage, not a filesystem path. */
export const PROGRAM_PATH = 'program/portfolio.json';

const id = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => value.trim().length > 0, 'must not be blank');
const text = z
  .string()
  .min(1)
  .max(500)
  .refine((value) => value.trim().length > 0, 'must not be blank');

/** Unknown fields are retained on a read and write; they are not interpreted as known facts. */
export const programItemSchema = z
  .object({
    id,
    title: text,
    kind: text,
    parent_id: id.nullable().optional(),
    status: text.optional(),
    health: text.optional(),
    owner: text.nullable().optional(),
    // Absence means unknown. Known partial dates do not imply a scheduled state.
    schedule_state: z.enum(['unknown', 'unscheduled', 'scheduled']).optional(),
    start_date: dateSchema.nullable().optional(),
    due_date: dateSchema.nullable().optional(),
    child_inventory: z.enum(['complete', 'incomplete', 'unknown']).default('unknown'),
    progress: z.number().finite().min(0).max(100).nullable().optional(),
    // An absent weight is unknown, not an implicit one. New siblings should be created with 1.
    weight: z.number().finite().positive().max(1_000_000_000).nullable().optional(),
    ticket_id: id.nullable().optional(),
    source_ids: z.array(id).optional(),
  })
  .passthrough()
  .superRefine((item, context) => {
    const start = item.start_date ?? undefined;
    const due = item.due_date ?? undefined;
    if (start !== undefined && due !== undefined && start > due) {
      context.addIssue({
        code: 'custom',
        path: ['due_date'],
        message: 'must not be before the start date',
      });
    }
    if (item.schedule_state === 'unscheduled' && (start !== undefined || due !== undefined)) {
      context.addIssue({
        code: 'custom',
        path: ['schedule_state'],
        message: 'unscheduled items cannot have dates',
      });
    }
    if (item.schedule_state === 'scheduled' && start === undefined && due === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['schedule_state'],
        message: 'scheduled items need a start or due date',
      });
    }
  });

export const programSourceSchema = z
  .object({
    id,
    title: text,
    owner: text.nullable().optional(),
    uri: z.string().max(4096).optional(),
    revision: z.string().max(512).nullable().optional(),
    observed_at: z.string().max(128).nullable().optional(),
    classification: text.optional(),
  })
  .passthrough();

export const programRelationshipSchema = z
  .object({
    id,
    from_id: id,
    to_id: id,
    kind: text,
    source_ids: z.array(id).optional(),
  })
  .passthrough();

export const programSchema = z
  .object({
    version: z.literal(1),
    items: z.array(programItemSchema),
    sources: z.array(programSourceSchema).default([]),
    relationships: z.array(programRelationshipSchema).default([]),
  })
  .passthrough();

export type ProgramItem = z.infer<typeof programItemSchema>;
export type ProgramSource = z.infer<typeof programSourceSchema>;
export type ProgramRelationship = z.infer<typeof programRelationshipSchema>;
export type Program = z.infer<typeof programSchema>;

/** Zod drops this key while copying objects, so accepting it would silently lose source data. */
export function refuseUnsafeKeys(input: unknown): void {
  const pending: unknown[] = [input];
  const seen = new WeakSet<object>();
  while (pending.length > 0) {
    const value = pending.pop();
    if (value === null || typeof value !== 'object' || seen.has(value)) continue;
    seen.add(value);
    if (Object.hasOwn(value, '__proto__')) {
      throw new Error('Program data contains a __proto__ field that cannot be preserved safely');
    }
    for (const nested of Object.values(value)) pending.push(nested);
  }
}

/** Check declared references and primary hierarchy. Associations do not become rollup parents. */
export function validateProgram(value: unknown): Program {
  refuseUnsafeKeys(value);
  const program = programSchema.parse(value);
  const items = new Map<string, ProgramItem>();
  const sources = new Set<string>();
  const relationships = new Set<string>();

  for (const item of program.items) {
    if (items.has(item.id)) throw new Error(`Duplicate program item id: ${item.id}`);
    items.set(item.id, item);
  }
  for (const source of program.sources) {
    if (sources.has(source.id)) throw new Error(`Duplicate program source id: ${source.id}`);
    sources.add(source.id);
  }
  function checkSources(refs: string[] | undefined, owner: string): void {
    const seen = new Set<string>();
    for (const ref of refs ?? []) {
      if (seen.has(ref)) throw new Error(`Duplicate source reference ${ref} on ${owner}`);
      if (!sources.has(ref)) throw new Error(`Missing source ${ref} referenced by ${owner}`);
      seen.add(ref);
    }
  }
  for (const item of program.items) {
    if (item.parent_id != null && !items.has(item.parent_id)) {
      throw new Error(`Missing parent ${item.parent_id} for item ${item.id}`);
    }
    checkSources(item.source_ids, `item ${item.id}`);
  }
  for (const relation of program.relationships) {
    if (relationships.has(relation.id))
      throw new Error(`Duplicate relationship id: ${relation.id}`);
    relationships.add(relation.id);
    if (!items.has(relation.from_id) || !items.has(relation.to_id)) {
      throw new Error(`Missing endpoint for relationship ${relation.id}`);
    }
    if (relation.from_id === relation.to_id)
      throw new Error(`Self-link in relationship ${relation.id}`);
    checkSources(relation.source_ids, `relationship ${relation.id}`);
  }

  // Iterative traversal avoids stack overflow on deep hierarchies.
  const finished = new Set<string>();
  for (const item of program.items) {
    const visiting = new Set<string>();
    let current: ProgramItem | undefined = item;
    while (current !== undefined && !finished.has(current.id)) {
      if (visiting.has(current.id))
        throw new Error(`Primary hierarchy cycle at item ${current.id}`);
      visiting.add(current.id);
      current = current.parent_id == null ? undefined : items.get(current.parent_id);
    }
    for (const visited of visiting) finished.add(visited);
  }
  return program;
}

/** Parse and validate an entire file before accepting any part of it. */
export function parseProgramText(contents: string): Program {
  return validateProgram(JSON.parse(contents) as unknown);
}

/** Serialization preserves fields not yet interpreted by this version. */
export function serializeProgram(program: Program): string {
  return `${JSON.stringify(validateProgram(program), null, 2)}\n`;
}
