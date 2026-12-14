/** A pure, conservative preview of combining two file-backed portfolios. */
import { type Program, programSchema, refuseUnsafeKeys, validateProgram } from './model.js';

export type ProgramMergeSection = 'portfolio' | 'items' | 'sources' | 'relationships';
export type ProgramMergeIssueCode =
  | 'invalid_current'
  | 'invalid_incoming'
  | 'duplicate_incoming_id'
  | 'record_conflict'
  | 'field_conflict'
  | 'invalid_union';

export interface ProgramMergeIssue {
  code: ProgramMergeIssueCode;
  section: ProgramMergeSection;
  id?: string;
  message: string;
}

export interface ProgramMergeCounts {
  current: number;
  incoming: number;
  added: number;
  unchanged: number;
  conflicted: number;
}

export interface ProgramMergePreview {
  applicable: boolean;
  counts: {
    items: ProgramMergeCounts;
    sources: ProgramMergeCounts;
    relationships: ProgramMergeCounts;
    extensions: Omit<ProgramMergeCounts, 'current' | 'incoming'>;
  };
  issues: ProgramMergeIssue[];
  /** Present only when the whole union validates and no conflict exists. */
  merged?: Program;
}

const CORE_FIELDS = new Set(['version', 'items', 'sources', 'relationships']);
const sections = ['items', 'sources', 'relationships'] as const;

const emptyCounts = (): ProgramMergeCounts => ({
  current: 0,
  incoming: 0,
  added: 0,
  unchanged: 0,
  conflicted: 0,
});

function emptyPreview(): ProgramMergePreview {
  return {
    applicable: false,
    counts: {
      items: emptyCounts(),
      sources: emptyCounts(),
      relationships: emptyCounts(),
      extensions: { added: 0, unchanged: 0, conflicted: 0 },
    },
    issues: [],
  };
}

/**
 * Normalized file input must be ordinary JSON values. Silently converting an extension
 * field such as NaN, undefined, a getter or a cycle would lose data on a later file write.
 */
export function assertJsonValue(input: unknown): void {
  const active = new WeakSet<object>();
  const done = new WeakSet<object>();
  const pending: { value: unknown; leaving: boolean }[] = [{ value: input, leaving: false }];
  while (pending.length > 0) {
    const frame = pending.pop();
    if (frame === undefined) continue;
    const value = frame.value;
    if (value === null || typeof value === 'string' || typeof value === 'boolean') continue;
    if (typeof value === 'number' && Number.isFinite(value)) continue;
    if (typeof value !== 'object') throw new Error('Contains a value that JSON cannot preserve');
    if (frame.leaving) {
      active.delete(value);
      done.add(value);
      continue;
    }
    if (active.has(value)) throw new Error('Contains a cyclic value');
    if (done.has(value)) continue;
    const proto = Object.getPrototypeOf(value);
    if (
      Array.isArray(value)
        ? proto !== Array.prototype
        : proto !== Object.prototype && proto !== null
    ) {
      throw new Error('Contains a non-JSON object');
    }
    if (Object.getOwnPropertySymbols(value).length > 0) {
      throw new Error('Contains a symbol key that JSON cannot preserve');
    }
    const names = Object.getOwnPropertyNames(value);
    if (Array.isArray(value) && names.length !== value.length + 1) {
      throw new Error('Contains a sparse array or extra array fields');
    }
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index += 1) {
        if (!Object.hasOwn(value, index)) throw new Error('Contains a sparse array');
      }
    }
    active.add(value);
    pending.push({ value, leaving: true });
    for (const name of names) {
      if (Array.isArray(value) && name === 'length') continue;
      const descriptor = Object.getOwnPropertyDescriptor(value, name);
      if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor)) {
        throw new Error('Contains a non-JSON property');
      }
      pending.push({ value: descriptor.value as unknown, leaving: false });
    }
  }
}

/** JSON structural equality: object key order is irrelevant; array order remains significant. */
function sameJson(left: unknown, right: unknown): boolean {
  const pending: Array<[unknown, unknown]> = [[left, right]];
  while (pending.length > 0) {
    const pair = pending.pop();
    if (pair === undefined) continue;
    const [a, b] = pair;
    if (a === b) continue;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) return false;
    const aa = a as Record<string, unknown>;
    const bb = b as Record<string, unknown>;
    const keys = Object.keys(aa);
    if (keys.length !== Object.keys(bb).length) return false;
    for (const key of keys) {
      if (!Object.hasOwn(bb, key)) return false;
      pending.push([aa[key], bb[key]]);
    }
  }
  return true;
}

function issueMessage(error: unknown): string {
  if (!(error instanceof Error)) return 'Invalid program document';
  // Schema errors may include source values. Preserve a bounded, single-line diagnostic.
  return error.message.replace(/\s+/g, ' ').slice(0, 500);
}

/**
 * Preview a complete union. Existing values are never overwritten. Same-ID records must be
 * structurally identical, including all extensions; differing records are conflicts. A
 * caller may save `merged` only after an explicit decision and its storage-version check.
 * This function has no I/O and does not modify either input.
 */
export function previewProgramMerge(current: Program, incoming: Program): ProgramMergePreview {
  const preview = emptyPreview();
  let base: Program;
  let addition: Program;
  try {
    assertJsonValue(current);
    base = validateProgram(current);
  } catch (error) {
    preview.issues.push({
      code: 'invalid_current',
      section: 'portfolio',
      message: issueMessage(error),
    });
    return preview;
  }
  try {
    assertJsonValue(incoming);
    refuseUnsafeKeys(incoming);
    // References may point to existing records; validate their closure after making the union.
    addition = programSchema.parse(incoming);
  } catch (error) {
    preview.issues.push({
      code: 'invalid_incoming',
      section: 'portfolio',
      message: issueMessage(error),
    });
    return preview;
  }

  const result: Program = {
    ...base,
    items: [...base.items],
    sources: [...base.sources],
    relationships: [...base.relationships],
  };
  for (const section of sections) {
    const before = base[section];
    const proposed = addition[section];
    const counts = preview.counts[section];
    counts.current = before.length;
    counts.incoming = proposed.length;
    const byId = new Map(before.map((record) => [record.id, record]));
    const incomingIds = new Set<string>();
    const sorted = [...proposed].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const record of sorted) {
      if (incomingIds.has(record.id)) {
        preview.issues.push({
          code: 'duplicate_incoming_id',
          section,
          id: record.id,
          message: `Incoming ${section} contains a duplicate ID.`,
        });
        continue;
      }
      incomingIds.add(record.id);
      const existing = byId.get(record.id);
      if (existing === undefined) {
        // Each of these three arrays has the same identity contract, but distinct TS types.
        if (section === 'items') result.items.push(record as Program['items'][number]);
        else if (section === 'sources') result.sources.push(record as Program['sources'][number]);
        else result.relationships.push(record as Program['relationships'][number]);
        counts.added += 1;
      } else if (sameJson(existing, record)) {
        counts.unchanged += 1;
      } else {
        counts.conflicted += 1;
        preview.issues.push({
          code: 'record_conflict',
          section,
          id: record.id,
          message: `The ${section} ID has different fields.`,
        });
      }
    }
  }

  for (const key of Object.keys(addition).sort()) {
    if (CORE_FIELDS.has(key)) continue;
    if (!Object.hasOwn(base, key)) {
      result[key] = addition[key];
      preview.counts.extensions.added += 1;
    } else if (sameJson(base[key], addition[key])) {
      preview.counts.extensions.unchanged += 1;
    } else {
      preview.counts.extensions.conflicted += 1;
      preview.issues.push({
        code: 'field_conflict',
        section: 'portfolio',
        id: key,
        message: 'The portfolio extension field has a different value.',
      });
    }
  }

  // Even a conflicting preview reports whether the non-overwriting union has broken references.
  try {
    validateProgram(result);
  } catch (error) {
    preview.issues.push({
      code: 'invalid_union',
      section: 'portfolio',
      message: issueMessage(error),
    });
  }
  if (preview.issues.length === 0) {
    preview.applicable = true;
    // A detached result prevents edits to a preview from mutating either input object.
    preview.merged = structuredClone(result);
  }
  return preview;
}
