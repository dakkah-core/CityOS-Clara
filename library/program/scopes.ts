/**
 * Isolated candidate for scoped Program membership. This format is not read or written by the
 * portfolio operations. A board key is a selected-board hint, not an immutable board identity.
 */
import { z } from 'zod';
import { assertKey, normalizeTicketId } from '../model/ids.js';

const id = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => value.trim() === value && value !== '');
const label = z
  .string()
  .min(1)
  .max(500)
  .refine((value) => value.trim().length > 0);
const instant = z.iso.datetime({ offset: true });
const observation = z.strictObject({
  value: z.number().finite().min(0).max(100).nullable(),
  observed_at: instant,
  source: label,
});
const member = z.strictObject({
  node_id: id,
  label,
  parent_id: id.nullable(),
  weight: z.number().finite().positive().max(1_000_000_000).nullable(),
  measure: z.enum(['leaf', 'group']),
  child_inventory: z.enum(['complete', 'incomplete', 'unknown']),
  disposition: z.enum(['included', 'excluded', 'unknown']),
  observation: observation.nullable(),
});
const relationship = z.strictObject({
  id,
  from_id: id,
  to_id: id,
  kind: z.enum(['depends_on', 'supports', 'relates_to']),
  source: label,
});
const scopeFields = {
  id,
  program_id: id,
  calculation_version: z.literal(1),
  members: z.array(member),
  relationships: z.array(relationship),
};
const scope = z.discriminatedUnion('kind', [
  z.strictObject({ ...scopeFields, kind: z.literal('current') }),
  z.strictObject({
    ...scopeFields,
    kind: z.literal('baseline'),
    source_scope_id: id,
    captured_at: instant,
    captured_by: label,
  }),
]);

export const scopedProgramSchema = z.strictObject({
  version: z.literal(2),
  board_key: z.string(),
  nodes: z.array(z.strictObject({ id, ticket_ref: id.nullable() })),
  scopes: z.array(scope),
});
export type ScopedProgram = z.infer<typeof scopedProgramSchema>;
export type ProgramScope = ScopedProgram['scopes'][number];
export type ScopedMember = ProgramScope['members'][number];

export interface ScopeChangeReview {
  scope_id: string;
  before: string;
  after: string;
  denominators: Array<{
    parent_id: string | null;
    before: { included: number; unknown: number; weight: number | null };
    after: { included: number; unknown: number; weight: number | null };
  }>;
}

function scopeShape(scope: ProgramScope): string {
  return JSON.stringify(
    scope.members
      .map((item) => [
        item.node_id,
        item.parent_id,
        item.weight,
        item.measure,
        item.child_inventory,
        item.disposition,
      ])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0)),
  );
}

function denominators(scope: ProgramScope) {
  const counts = new Map<
    string | null,
    { included: number; unknown: number; weight: number | null }
  >();
  for (const item of scope.members) {
    const count = counts.get(item.parent_id) ?? { included: 0, unknown: 0, weight: 0 };
    if (item.disposition === 'included') {
      count.included += 1;
      count.weight =
        count.weight === null || item.weight === null ? null : count.weight + item.weight;
    } else if (item.disposition === 'unknown') {
      count.unknown += 1;
      count.weight = null;
    }
    counts.set(item.parent_id, count);
  }
  for (const item of scope.members) {
    if (item.measure !== 'group') continue;
    const count = counts.get(item.node_id) ?? { included: 0, unknown: 0, weight: 0 };
    if (item.child_inventory !== 'complete') count.weight = null;
    counts.set(item.node_id, count);
  }
  return counts;
}

/** A review description for an exact proposed scope change; it grants no write authority. */
export function reviewScopedChange(
  before: unknown,
  after: unknown,
  boardKey: string,
  scopeId: string,
): ScopeChangeReview {
  const prior = validateScopedProgram(before, boardKey).scopes.find(
    (entry) => entry.id === scopeId,
  );
  const next = validateScopedProgram(after, boardKey).scopes.find((entry) => entry.id === scopeId);
  if (prior?.kind !== 'current' || next?.kind !== 'current' || prior.program_id !== next.program_id)
    throw new Error('A scope review requires the same current scope');
  const first = denominators(prior);
  const last = denominators(next);
  const empty = () => ({ included: 0, unknown: 0, weight: 0 });
  const parents = [...new Set([...first.keys(), ...last.keys()])].sort((a, b) =>
    String(a ?? '') < String(b ?? '') ? -1 : String(a ?? '') > String(b ?? '') ? 1 : 0,
  );
  return {
    scope_id: scopeId,
    before: scopeShape(prior),
    after: scopeShape(next),
    denominators: parents.map((parent_id) => ({
      parent_id,
      before: first.get(parent_id) ?? empty(),
      after: last.get(parent_id) ?? empty(),
    })),
  };
}

function unique<T>(values: readonly T[], key: (value: T) => string, what: string): Map<string, T> {
  const result = new Map<string, T>();
  for (const value of values) {
    const name = key(value);
    if (result.has(name)) throw new Error(`Duplicate ${what}: ${name}`);
    result.set(name, value);
  }
  return result;
}

/** Validate references only within the explicitly selected board; no files are opened. */
export function validateScopedProgram(value: unknown, selectedBoardKey: string): ScopedProgram {
  assertKey(selectedBoardKey);
  const program = scopedProgramSchema.parse(value);
  if (program.board_key !== selectedBoardKey) throw new Error('Selected board key does not match');
  const nodes = unique(program.nodes, (node) => node.id, 'node');
  const ticketOwners = new Map<string, string>();
  for (const node of program.nodes) {
    if (node.ticket_ref === null) continue;
    const canonical = normalizeTicketId(node.ticket_ref, selectedBoardKey);
    if (ticketOwners.has(canonical))
      throw new Error(`Duplicate selected-board ticket: ${canonical}`);
    ticketOwners.set(canonical, node.id);
  }
  const scopes = unique(program.scopes, (entry) => entry.id, 'scope');
  const current = new Set<string>();
  for (const entry of program.scopes) {
    if (entry.kind === 'current') {
      if (current.has(entry.program_id))
        throw new Error(`Duplicate current scope for ${entry.program_id}`);
      current.add(entry.program_id);
    } else {
      const source = scopes.get(entry.source_scope_id);
      if (source?.kind !== 'current' || source.program_id !== entry.program_id)
        throw new Error(`Invalid baseline source for ${entry.id}`);
    }
    const members = unique(entry.members, (item) => item.node_id, `member in ${entry.id}`);
    for (const item of entry.members) {
      if (!nodes.has(item.node_id)) throw new Error(`Missing node ${item.node_id}`);
      if (item.measure === 'group' && item.observation !== null)
        throw new Error(`Group ${item.node_id} cannot carry a leaf observation`);
      if (
        entry.kind === 'baseline' &&
        item.observation !== null &&
        Date.parse(item.observation.observed_at) > Date.parse(entry.captured_at)
      )
        throw new Error(`Observation after baseline capture in ${entry.id}: ${item.node_id}`);
      if (item.parent_id === null) continue;
      const parent = members.get(item.parent_id);
      if (parent === undefined) throw new Error(`Missing scoped parent ${item.parent_id}`);
      if (parent.measure === 'leaf') throw new Error(`Leaf ${parent.node_id} cannot have children`);
      if (parent.disposition === 'excluded' && item.disposition !== 'excluded')
        throw new Error(`Excluded parent ${parent.node_id} has a nonexcluded child`);
    }
    // Iterative parent traversal also handles deeply nested candidate scopes.
    const finished = new Set<string>();
    for (const item of entry.members) {
      const visiting = new Set<string>();
      let cursor: ScopedMember | undefined = item;
      while (cursor !== undefined && !finished.has(cursor.node_id)) {
        if (visiting.has(cursor.node_id))
          throw new Error(`Primary parent cycle at ${cursor.node_id}`);
        visiting.add(cursor.node_id);
        cursor = cursor.parent_id === null ? undefined : members.get(cursor.parent_id);
      }
      for (const seen of visiting) finished.add(seen);
    }
    unique(entry.relationships, (edge) => edge.id, `relationship in ${entry.id}`);
    const edges = new Set<string>();
    for (const edge of entry.relationships) {
      if (!members.has(edge.from_id) || !members.has(edge.to_id) || edge.from_id === edge.to_id)
        throw new Error(`Invalid relationship endpoints for ${edge.id}`);
      const ends =
        edge.kind === 'relates_to' ? [edge.from_id, edge.to_id].sort() : [edge.from_id, edge.to_id];
      const key = JSON.stringify([edge.kind, ...ends]);
      if (edges.has(key)) throw new Error(`Duplicate relationship in ${entry.id}: ${edge.id}`);
      edges.add(key);
    }
  }
  return program;
}

/**
 * Validate an edit against the prior candidate. Baselines can only be added as copies of the
 * named current scope in the next document. Existing baselines and node references cannot change.
 * This checks a proposed transition, not a concurrent storage write.
 */
export function validateScopedProgramTransition(
  before: unknown,
  after: unknown,
  selectedBoardKey: string,
  reviews: readonly ScopeChangeReview[] = [],
): ScopedProgram {
  const prior = validateScopedProgram(before, selectedBoardKey);
  const next = validateScopedProgram(after, selectedBoardKey);
  const nextNodes = new Map(next.nodes.map((node) => [node.id, node]));
  for (const node of prior.nodes) {
    const replacement = nextNodes.get(node.id);
    if (replacement === undefined) throw new Error(`Cannot delete node ${node.id}`);
    if (replacement.ticket_ref !== node.ticket_ref)
      throw new Error(`Cannot retarget node ${node.id}`);
  }
  const oldScopes = new Map(prior.scopes.map((entry) => [entry.id, entry]));
  const newScopes = new Map(next.scopes.map((entry) => [entry.id, entry]));
  for (const entry of prior.scopes) {
    const replacement = newScopes.get(entry.id);
    if (replacement === undefined && entry.kind === 'current')
      throw new Error(`Cannot delete scope ${entry.id}`);
    if (
      replacement !== undefined &&
      (replacement.kind !== entry.kind || replacement.program_id !== entry.program_id)
    )
      throw new Error(`Cannot repurpose scope ${entry.id}`);
    if (
      entry.kind === 'baseline' &&
      (replacement === undefined || JSON.stringify(replacement) !== JSON.stringify(entry))
    )
      throw new Error(`Baseline ${entry.id} is immutable`);
    if (
      entry.kind === 'current' &&
      replacement?.kind === 'current' &&
      scopeShape(entry) !== scopeShape(replacement)
    ) {
      const expected = reviewScopedChange(prior, next, selectedBoardKey, entry.id);
      const review = reviews.find((candidate) => candidate.scope_id === entry.id);
      if (review === undefined || JSON.stringify(review) !== JSON.stringify(expected))
        throw new Error(`Scope ${entry.id} requires a review of its changed denominator`);
    }
  }
  for (const entry of next.scopes) {
    if (
      entry.kind === 'current' &&
      !oldScopes.has(entry.id) &&
      entry.members.some((item) => item.disposition === 'included' && item.weight !== 1)
    )
      throw new Error(`New scope ${entry.id} requires explicit equal initial units`);
    if (entry.kind !== 'baseline' || oldScopes.has(entry.id)) continue;
    const source = newScopes.get(entry.source_scope_id);
    if (
      source?.kind !== 'current' ||
      JSON.stringify(source.members) !== JSON.stringify(entry.members) ||
      JSON.stringify(source.relationships) !== JSON.stringify(entry.relationships)
    )
      throw new Error(`Baseline ${entry.id} must capture its current source scope`);
  }
  return next;
}

export type ScopedProgress = {
  value: number | null;
  reason:
    | 'known'
    | 'excluded'
    | 'unknown_disposition'
    | 'incomplete_children'
    | 'unknown_children'
    | 'missing_progress'
    | 'missing_weight'
    | 'unknown_descendant'
    | 'empty_group';
  child_count: number;
  total_weight: number | null;
};

/** Compute a validated scope over its entire membership, independently of view filters. */
export function scopedProgress(scope: ProgramScope): Map<string, ScopedProgress> {
  const children = new Map<string, ScopedMember[]>();
  for (const item of scope.members) {
    if (item.parent_id === null) continue;
    const siblings = children.get(item.parent_id) ?? [];
    siblings.push(item);
    children.set(item.parent_id, siblings);
  }
  const results = new Map<string, ScopedProgress>();
  const visiting = new Set<string>();
  for (const item of scope.members) {
    const stack = [{ item, ready: false }];
    while (stack.length > 0) {
      const current = stack.pop();
      if (current === undefined || results.has(current.item.node_id)) continue;
      const entry = current.item;
      const all = children.get(entry.node_id) ?? [];
      if (!current.ready) {
        if (visiting.has(entry.node_id))
          throw new Error(`Primary parent cycle at ${entry.node_id}`);
        visiting.add(entry.node_id);
        stack.push({ item: entry, ready: true });
        for (const child of all)
          if (!results.has(child.node_id)) stack.push({ item: child, ready: false });
        continue;
      }
      visiting.delete(entry.node_id);
      const counted = all.filter((child) => child.disposition !== 'excluded');
      const base = { value: null, child_count: counted.length, total_weight: null };
      if (entry.disposition === 'excluded')
        results.set(entry.node_id, { ...base, reason: 'excluded' });
      else if (entry.disposition === 'unknown')
        results.set(entry.node_id, { ...base, reason: 'unknown_disposition' });
      else if (entry.child_inventory !== 'complete')
        results.set(entry.node_id, {
          ...base,
          reason:
            entry.child_inventory === 'incomplete' ? 'incomplete_children' : 'unknown_children',
        });
      else if (entry.measure === 'leaf') {
        const value = entry.observation?.value ?? null;
        results.set(entry.node_id, {
          ...base,
          value,
          reason: value === null ? 'missing_progress' : 'known',
        });
      } else if (counted.length === 0)
        results.set(entry.node_id, { ...base, reason: 'empty_group' });
      else if (counted.some((child) => child.weight === null))
        results.set(entry.node_id, { ...base, reason: 'missing_weight' });
      else {
        let max = 0;
        for (const child of counted) max = Math.max(max, child.weight as number);
        let total = 0;
        let scaledTotal = 0;
        let weighted = 0;
        let unknown = false;
        for (const child of counted) {
          const weight = child.weight as number;
          total += weight;
          const scaled = weight / max;
          scaledTotal += scaled;
          const value = results.get(child.node_id)?.value;
          if (value == null) unknown = true;
          else weighted += scaled * value;
        }
        results.set(entry.node_id, {
          value: unknown ? null : weighted / scaledTotal,
          reason: unknown ? 'unknown_descendant' : 'known',
          child_count: counted.length,
          total_weight: total,
        });
      }
    }
  }
  return results;
}

/** Report DFS back edges in dependency links; these are not primary hierarchy cycles. */
export function dependencyCycleEdges(scope: ProgramScope): string[] {
  const outgoing = new Map<string, typeof scope.relationships>();
  for (const edge of scope.relationships) {
    if (edge.kind !== 'depends_on') continue;
    const edges = outgoing.get(edge.from_id) ?? [];
    edges.push(edge);
    outgoing.set(edge.from_id, edges);
  }
  const color = new Map<string, 'visiting' | 'done'>();
  const back: string[] = [];
  for (const member of scope.members) {
    if (color.has(member.node_id)) continue;
    const stack = [{ id: member.node_id, index: 0 }];
    color.set(member.node_id, 'visiting');
    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      if (frame === undefined) break;
      const edge = outgoing.get(frame.id)?.[frame.index++];
      if (edge === undefined) {
        color.set(frame.id, 'done');
        stack.pop();
      } else if (color.get(edge.to_id) === 'visiting') back.push(edge.id);
      else if (!color.has(edge.to_id)) {
        color.set(edge.to_id, 'visiting');
        stack.push({ id: edge.to_id, index: 0 });
      }
    }
  }
  return back;
}
