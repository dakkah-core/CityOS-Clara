/** Isolated, source-neutral exchange planning. This module never opens or writes a file. */
import { z } from 'zod';
import { byteHash, parseExchangeJson } from './exchange-json.js';
import { programSchema, validateProgram } from './model.js';

const name = z
  .string()
  .min(1)
  .max(200)
  .refine((s) => s === s.trim() && !/[\r\n\0]/.test(s));
const sourceSchema = z.strictObject({
  records: z.array(z.strictObject({ id: name, fields: z.record(name, z.unknown()) })).max(10000),
});
const envelopeSchema = z.strictObject({
  version: z.literal(1),
  namespace: name,
  revision: name,
  observed_at: z.iso.datetime({ offset: true }),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  original_base64: z.string(),
});
export type ExchangeEnvelope = z.infer<typeof envelopeSchema>;
const targetField = z.enum([
  'title',
  'kind',
  'status',
  'health',
  'owner',
  'progress',
  'weight',
  'child_inventory',
  'schedule_state',
  'start_date',
  'due_date',
]);
const mappingSchema = z.strictObject({
  version: z.literal(1),
  records: z
    .array(
      z.strictObject({
        source_id: name,
        disposition: z.enum(['map', 'skip']),
        reason: name.optional(),
        target_id: name.optional(),
        create: z.boolean().optional(),
        fields: z.record(
          name,
          z.strictObject({
            target: targetField.nullable(),
            replace: z.boolean().optional(),
            reason: name.optional(),
          }),
        ),
      }),
    )
    .max(10000),
});
export type ExchangeMapping = z.infer<typeof mappingSchema>;

const encode = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
function decode(text: string): Uint8Array {
  if (text.length > 2_666_668) throw new Error('Exchange exceeds byte limit');
  const bytes = Buffer.from(text, 'base64');
  if (bytes.toString('base64') !== text) throw new Error('Invalid original encoding');
  return bytes;
}
// Deterministic encoding v1: sorted object keys, ordered arrays, JSON primitives.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`)
      .join(',')}}`;
  const text = JSON.stringify(value);
  if (text === undefined) throw new Error('Unsupported plan value');
  return text;
}
const digest = (value: unknown) => byteHash(new TextEncoder().encode(canonical(value)));
const ticketOwnedField = (field: string) => ['title', 'status', 'owner'].includes(field);
function summary(value: unknown) {
  if (value === undefined) return { state: 'absent' as const };
  return {
    state: 'present' as const,
    type: value === null ? 'null' : typeof value,
    sha256: digest(value),
  };
}

export function captureExchange(
  bytes: Uint8Array,
  metadata: { namespace: string; revision: string; observed_at: string },
): ExchangeEnvelope {
  if (bytes.byteLength > 2_000_000) throw new Error('Exchange exceeds byte limit');
  return envelopeSchema.parse({
    version: 1,
    ...metadata,
    sha256: byteHash(bytes),
    original_base64: encode(bytes),
  });
}

export function originalExchangeBytes(value: ExchangeEnvelope): Uint8Array {
  const envelope = envelopeSchema.parse(value);
  if (envelope.original_base64.length > 2_666_668) throw new Error('Exchange exceeds byte limit');
  const bytes = decode(envelope.original_base64);
  if (byteHash(bytes) !== envelope.sha256) throw new Error('Source hash changed');
  return bytes;
}

/** Explicit record and field mapping only. No title matching, deletion or ticket writes. */
export function planExchange(
  envelope: ExchangeEnvelope,
  mappingInput: ExchangeMapping,
  targetBytes: Uint8Array,
) {
  const source = sourceSchema.parse(parseExchangeJson(originalExchangeBytes(envelope)));
  const mapping = mappingSchema.parse(mappingInput);
  const raw = parseExchangeJson(targetBytes);
  validateProgram(raw);
  const target = structuredClone(raw) as { items: Array<Record<string, unknown>> };
  const records = new Map(source.records.map((r) => [r.id, r]));
  const mappings = new Map(mapping.records.map((r) => [r.source_id, r]));
  if (records.size !== source.records.length || mappings.size !== mapping.records.length)
    throw new Error('Duplicate source or mapping ID');
  const items = new Map(target.items.map((item) => [String(item.id), item]));
  const usedTargets = new Set<string>();
  const rows: Array<{
    id: string;
    action: 'create' | 'update' | 'noop' | 'skip' | 'conflict';
    reasons: string[];
    changes: string[];
    fields: Array<{
      source: string;
      target: string | null;
      disposition: 'skip' | 'change' | 'unchanged' | 'blocked';
      reason?: string;
      before?: ReturnType<typeof summary>;
      after?: ReturnType<typeof summary>;
    }>;
  }> = [];
  for (const id of [...new Set([...records.keys(), ...mappings.keys()])].sort()) {
    const record = records.get(id);
    const rule = mappings.get(id);
    const row: (typeof rows)[number] = {
      id,
      action: 'conflict',
      reasons: [],
      changes: [],
      fields: [],
    };
    rows.push(row);
    if (record === undefined || rule === undefined) {
      row.reasons.push('unmapped_or_missing_record');
      continue;
    }
    if (rule.disposition === 'skip') {
      if (
        rule.target_id !== undefined ||
        rule.create !== undefined ||
        Object.keys(rule.fields).length > 0
      ) {
        row.reasons.push('contradictory_skip_mapping');
        continue;
      }
      if (rule.reason === undefined) {
        row.reasons.push('skip_reason_required');
        continue;
      }
      row.action = 'skip';
      row.reasons.push(rule.reason);
      row.fields = Object.keys(record.fields)
        .sort()
        .map((source) => ({ source, target: null, disposition: 'skip', reason: rule.reason }));
      continue;
    }
    if (rule.target_id === undefined || usedTargets.has(rule.target_id)) {
      row.reasons.push('missing_or_duplicate_target');
      continue;
    }
    usedTargets.add(rule.target_id);
    const existing = items.get(rule.target_id);
    if ((existing === undefined) !== (rule.create === true)) {
      row.reasons.push('target_existence_mismatch');
      continue;
    }
    const next: Record<string, unknown> =
      existing === undefined ? { id: rule.target_id } : { ...existing };
    const mappedFields = new Set<string>();
    for (const field of Object.keys(record.fields).sort()) {
      const decision = Object.hasOwn(rule.fields, field) ? rule.fields[field] : undefined;
      if (decision === undefined) {
        row.reasons.push('unreviewed_field');
        continue;
      }
      if (decision.target === null) {
        if (decision.reason === undefined) {
          row.reasons.push('skip_reason_required');
          continue;
        }
        row.fields.push({
          source: field,
          target: null,
          disposition: 'skip',
          reason: decision.reason,
        });
        continue;
      }
      const key = decision.target;
      const detail: (typeof row.fields)[number] = {
        source: field,
        target: key,
        disposition: 'blocked',
        before: summary(next[key]),
        after: summary(record.fields[field]),
      };
      row.fields.push(detail);
      if (mappedFields.has(key)) {
        row.reasons.push('duplicate_target_field');
        continue;
      }
      mappedFields.add(key);
      if (Object.hasOwn(next, 'ticket_id') && next.ticket_id != null && ticketOwnedField(key)) {
        row.reasons.push('ticket_owned_field');
        continue;
      }
      const value = record.fields[field];
      if (Object.hasOwn(next, key) && canonical(next[key]) === canonical(value)) {
        detail.disposition = 'unchanged';
        continue;
      }
      if (Object.hasOwn(next, key) && decision.replace !== true) {
        row.reasons.push('replacement_requires_review');
        continue;
      }
      next[key] = value;
      detail.disposition = 'change';
      row.changes.push(key);
    }
    for (const field of Object.keys(rule.fields))
      if (!Object.hasOwn(record.fields, field)) row.reasons.push('missing_source_field');
    if (row.reasons.length > 0) continue;
    row.action = existing === undefined ? 'create' : row.changes.length > 0 ? 'update' : 'noop';
    if (existing === undefined) target.items.push(next);
    else target.items[target.items.indexOf(existing)] = next;
    items.set(rule.target_id, next);
  }
  const issues: Array<{ code: string; path: Array<string | number> }> = [];
  let applicable = rows.every((row) => row.action !== 'conflict');
  const shape = programSchema.safeParse(target);
  if (!shape.success) {
    applicable = false;
    for (const issue of shape.error.issues.slice(0, 100)) {
      const path = issue.path.map((part) => (typeof part === 'number' ? part : String(part)));
      issues.push({ code: 'invalid_target_field', path });
    }
  } else {
    try {
      validateProgram(target);
    } catch {
      applicable = false;
      issues.push({ code: 'invalid_target_references', path: [] });
    }
  }
  const post = rows.some((row) => row.action === 'create' || row.action === 'update')
    ? new TextEncoder().encode(`${JSON.stringify(target, null, 2)}\n`)
    : targetBytes.slice();
  if (post.byteLength > 2_000_000) {
    applicable = false;
    issues.push({ code: 'target_exceeds_limit', path: [] });
  }
  const plan = {
    version: 1 as const,
    mapper_version: 1 as const,
    source_namespace: envelope.namespace,
    source_revision: envelope.revision,
    source_observed_at: envelope.observed_at,
    source_sha256: envelope.sha256,
    target_sha256: byteHash(targetBytes),
    mapping,
    rows,
    issues,
    applicable,
    pre_base64: encode(targetBytes),
    post_sha256: byteHash(post),
    post_base64: encode(post),
  };
  return { ...plan, digest: digest(plan) };
}
export type ExchangePlan = ReturnType<typeof planExchange>;

/** Pure conditional application to caller-owned bytes; approval must name the exact plan digest. */
export function applyExchange(
  plan: ExchangePlan,
  approval: string,
  envelope: ExchangeEnvelope,
  target: Uint8Array,
) {
  const { digest: claimed, ...body } = plan;
  if (claimed !== approval || digest(body) !== claimed || !plan.applicable)
    throw new Error('Plan not approved');
  const pre = decode(plan.pre_base64);
  if (
    byteHash(pre) !== plan.target_sha256 ||
    planExchange(envelope, plan.mapping, pre).digest !== claimed
  )
    throw new Error('Plan does not match the reviewed inputs');
  if (
    envelope.namespace !== plan.source_namespace ||
    envelope.revision !== plan.source_revision ||
    envelope.observed_at !== plan.source_observed_at ||
    byteHash(originalExchangeBytes(envelope)) !== plan.source_sha256
  )
    throw new Error('Source changed');
  const current = byteHash(target);
  const post = decode(plan.post_base64);
  if (byteHash(post) !== plan.post_sha256) throw new Error('Invalid postimage');
  if (current === plan.post_sha256)
    return { bytes: target.slice(), receipt: null, replay: true as const };
  if (current !== plan.target_sha256) throw new Error('Target changed');
  return {
    bytes: post,
    replay: false as const,
    receipt: {
      plan_digest: claimed,
      before_sha256: current,
      after_sha256: plan.post_sha256,
      before_base64: encode(target),
    },
  };
}
export function rollbackExchange(
  receipt: NonNullable<ReturnType<typeof applyExchange>['receipt']>,
  current: Uint8Array,
  plan: ExchangePlan,
  approval: string,
  envelope: ExchangeEnvelope,
) {
  const pre = decode(plan.pre_base64);
  const verified = applyExchange(plan, approval, envelope, pre);
  if (
    verified.receipt === null ||
    receipt.plan_digest !== approval ||
    receipt.before_sha256 !== verified.receipt.before_sha256 ||
    receipt.after_sha256 !== verified.receipt.after_sha256 ||
    receipt.before_base64 !== verified.receipt.before_base64
  )
    throw new Error('Unverified rollback receipt');
  const before = decode(receipt.before_base64);
  if (byteHash(before) !== receipt.before_sha256 || byteHash(current) !== receipt.after_sha256)
    throw new Error('Rollback preimage or current target changed');
  return before;
}

const graphKind = z.enum(['item', 'source', 'relationship']);
const graphField = z.enum([
  'title',
  'kind',
  'status',
  'health',
  'owner',
  'progress',
  'weight',
  'child_inventory',
  'schedule_state',
  'start_date',
  'due_date',
  'parent_id',
  'source_ids',
  'uri',
  'revision',
  'observed_at',
  'classification',
  'from_id',
  'to_id',
]);
const graphMappingSchema = z.strictObject({
  version: z.literal(2),
  records: z
    .array(
      z.strictObject({
        source_id: name,
        disposition: z.enum(['map', 'bind', 'skip']),
        target_kind: graphKind.optional(),
        target_id: name.optional(),
        create: z.boolean().optional(),
        reason: name.optional(),
        fields: z.record(
          name,
          z.strictObject({
            target: graphField.nullable(),
            replace: z.boolean().optional(),
            reason: name.optional(),
          }),
        ),
      }),
    )
    .max(10000),
});
export type GraphExchangeMapping = z.infer<typeof graphMappingSchema>;

const graphFields = {
  item: new Set([
    'title',
    'kind',
    'status',
    'health',
    'owner',
    'progress',
    'weight',
    'child_inventory',
    'schedule_state',
    'start_date',
    'due_date',
    'parent_id',
    'source_ids',
  ]),
  source: new Set(['title', 'owner', 'uri', 'revision', 'observed_at', 'classification']),
  relationship: new Set(['kind', 'from_id', 'to_id', 'source_ids']),
};

/** Plan graph records using explicit source-to-target identities. References name source records. */
export function planGraphExchange(
  envelope: ExchangeEnvelope,
  mappingInput: GraphExchangeMapping,
  targetBytes: Uint8Array,
) {
  const source = sourceSchema.parse(parseExchangeJson(originalExchangeBytes(envelope)));
  const mapping = graphMappingSchema.parse(mappingInput);
  const raw = parseExchangeJson(targetBytes);
  validateProgram(raw);
  const target = structuredClone(raw) as {
    items: Array<Record<string, unknown>>;
    sources?: Array<Record<string, unknown>>;
    relationships?: Array<Record<string, unknown>>;
  };
  const collections = {
    item: target.items,
    source: target.sources ?? [],
    relationship: target.relationships ?? [],
  };
  const records = new Map(source.records.map((record) => [record.id, record]));
  const rules = new Map(mapping.records.map((rule) => [rule.source_id, rule]));
  if (records.size !== source.records.length || rules.size !== mapping.records.length)
    throw new Error('Duplicate source or mapping ID');
  const targets = {
    item: new Map(collections.item.map((entry) => [String(entry.id), entry])),
    source: new Map(collections.source.map((entry) => [String(entry.id), entry])),
    relationship: new Map(collections.relationship.map((entry) => [String(entry.id), entry])),
  };
  const claimed = new Set<string>();
  const references = new Map<string, { kind: keyof typeof targets; id: string }>();
  const rows: Array<{
    id: string;
    action: 'create' | 'update' | 'noop' | 'bind' | 'skip' | 'conflict';
    reasons: string[];
    fields: Array<{
      source: string;
      target: string | null;
      disposition: 'change' | 'unchanged' | 'skip' | 'blocked';
      reason?: string;
      before?: ReturnType<typeof summary>;
      after?: ReturnType<typeof summary>;
    }>;
  }> = [];

  // Resolve every identity before interpreting references, regardless of file order.
  const valid = new Set<string>();
  const rowById = new Map<string, (typeof rows)[number]>();
  for (const id of [...new Set([...records.keys(), ...rules.keys()])].sort()) {
    const row: (typeof rows)[number] = { id, action: 'conflict', reasons: [], fields: [] };
    rows.push(row);
    rowById.set(id, row);
    const record = records.get(id);
    const rule = rules.get(id);
    if (!record || !rule) {
      row.reasons.push('unmapped_or_missing_record');
      continue;
    }
    if (rule.disposition === 'skip') {
      if (
        !rule.reason ||
        rule.target_id !== undefined ||
        rule.target_kind !== undefined ||
        rule.create !== undefined ||
        Object.keys(rule.fields).length !== 0
      ) {
        row.reasons.push('invalid_skip_mapping');
        continue;
      }
      row.action = 'skip';
      row.reasons.push(rule.reason);
      row.fields = Object.keys(record.fields)
        .sort()
        .map((field) => ({
          source: field,
          target: null,
          disposition: 'skip',
          reason: rule.reason,
        }));
      continue;
    }
    const kind = rule.target_kind;
    const targetId = rule.target_id;
    if (!kind || !targetId || claimed.has(`${kind}:${targetId}`)) {
      row.reasons.push('missing_or_duplicate_target');
      continue;
    }
    const exists = targets[kind].has(targetId);
    if (
      (rule.disposition === 'bind' && (!exists || rule.create !== undefined)) ||
      (rule.disposition === 'map' && exists === (rule.create === true))
    ) {
      row.reasons.push('target_existence_mismatch');
      continue;
    }
    claimed.add(`${kind}:${targetId}`);
    references.set(id, { kind, id: targetId });
    valid.add(id);
  }

  let changed = false;
  for (const id of [...valid].sort()) {
    const row = rowById.get(id);
    const record = records.get(id);
    const rule = rules.get(id);
    if (!row || !record || !rule?.target_kind || !rule.target_id) continue;
    const kind = rule.target_kind;
    const existing = targets[kind].get(rule.target_id);
    const next: Record<string, unknown> = existing ? { ...existing } : { id: rule.target_id };
    const usedFields = new Set<string>();
    for (const field of Object.keys(record.fields).sort()) {
      const decision = Object.hasOwn(rule.fields, field) ? rule.fields[field] : undefined;
      if (!decision) {
        row.reasons.push('unreviewed_field');
        continue;
      }
      if (decision.target === null) {
        if (!decision.reason) {
          row.reasons.push('skip_reason_required');
          continue;
        }
        row.fields.push({
          source: field,
          target: null,
          disposition: 'skip',
          reason: decision.reason,
        });
        continue;
      }
      const key = decision.target;
      const detail: (typeof row.fields)[number] = {
        source: field,
        target: key,
        disposition: 'blocked',
      };
      row.fields.push(detail);
      if (rule.disposition === 'bind' || !graphFields[kind].has(key) || usedFields.has(key)) {
        row.reasons.push('forbidden_or_duplicate_field');
        continue;
      }
      usedFields.add(key);
      if (kind === 'item' && next.ticket_id != null && ticketOwnedField(key)) {
        row.reasons.push('ticket_owned_field');
        continue;
      }
      let value = record.fields[field];
      const refKind =
        key === 'parent_id' || key === 'from_id' || key === 'to_id'
          ? 'item'
          : key === 'source_ids'
            ? 'source'
            : null;
      if (refKind) {
        const refs = key === 'source_ids' ? value : value === null ? [] : [value];
        if (
          !Array.isArray(refs) ||
          refs.some((ref) => typeof ref !== 'string' || references.get(ref)?.kind !== refKind)
        ) {
          row.reasons.push('unresolved_reference');
          continue;
        }
        const resolved = refs.map((ref: string) => references.get(ref)?.id);
        value = key === 'source_ids' ? resolved : value === null ? null : resolved[0];
      }
      detail.before = summary(Object.hasOwn(next, key) ? next[key] : undefined);
      detail.after = summary(value);
      if (Object.hasOwn(next, key) && canonical(next[key]) === canonical(value)) {
        detail.disposition = 'unchanged';
        continue;
      }
      if (Object.hasOwn(next, key) && decision.replace !== true) {
        row.reasons.push('replacement_requires_review');
        continue;
      }
      next[key] = value;
      detail.disposition = 'change';
    }
    for (const field of Object.keys(rule.fields))
      if (!Object.hasOwn(record.fields, field)) row.reasons.push('missing_source_field');
    if (row.reasons.length) continue;
    if (rule.disposition === 'bind') {
      row.action = 'bind';
      continue;
    }
    const hasChanges = row.fields.some((field) => field.disposition === 'change');
    row.action = !existing ? 'create' : hasChanges ? 'update' : 'noop';
    if (!existing || hasChanges) {
      changed = true;
      const collection = collections[kind];
      if (existing) collection[collection.indexOf(existing)] = next;
      else collection.push(next);
      if (kind === 'source') target.sources = collection;
      if (kind === 'relationship') target.relationships = collection;
      targets[kind].set(rule.target_id, next);
    }
  }
  const issues: Array<{ code: string; path: Array<string | number> }> = [];
  const shape = programSchema.safeParse(target);
  if (!shape.success) {
    for (const issue of shape.error.issues.slice(0, 100))
      issues.push({
        code: 'invalid_target_field',
        path: issue.path.map((part) => (typeof part === 'number' ? part : String(part))),
      });
  } else {
    try {
      validateProgram(target);
    } catch {
      issues.push({ code: 'invalid_target_references', path: [] });
    }
  }
  const post = changed
    ? new TextEncoder().encode(`${JSON.stringify(target, null, 2)}\n`)
    : targetBytes.slice();
  if (post.byteLength > 2_000_000) issues.push({ code: 'target_exceeds_limit', path: [] });
  const plan = {
    version: 2 as const,
    mapper_version: 2 as const,
    source_namespace: envelope.namespace,
    source_revision: envelope.revision,
    source_observed_at: envelope.observed_at,
    source_sha256: envelope.sha256,
    target_sha256: byteHash(targetBytes),
    mapping,
    rows,
    issues,
    applicable: rows.every((row) => row.action !== 'conflict') && issues.length === 0,
    pre_base64: encode(targetBytes),
    post_sha256: byteHash(post),
    post_base64: encode(post),
  };
  return { ...plan, digest: digest(plan) };
}
export type GraphExchangePlan = ReturnType<typeof planGraphExchange>;

/** Apply only the recomputed graph plan to caller-owned bytes. */
export function applyGraphExchange(
  plan: GraphExchangePlan,
  approval: string,
  envelope: ExchangeEnvelope,
  target: Uint8Array,
) {
  const { digest: claimed, ...body } = plan;
  if (claimed !== approval || digest(body) !== claimed || !plan.applicable)
    throw new Error('Plan not approved');
  const pre = decode(plan.pre_base64);
  if (
    byteHash(pre) !== plan.target_sha256 ||
    planGraphExchange(envelope, plan.mapping, pre).digest !== claimed
  )
    throw new Error('Plan does not match the reviewed inputs');
  const current = byteHash(target);
  const post = decode(plan.post_base64);
  if (byteHash(post) !== plan.post_sha256) throw new Error('Invalid postimage');
  if (current === plan.post_sha256)
    return { bytes: target.slice(), receipt: null, replay: true as const };
  if (current !== plan.target_sha256) throw new Error('Target changed');
  return {
    bytes: post,
    replay: false as const,
    receipt: {
      plan_digest: claimed,
      before_sha256: current,
      after_sha256: plan.post_sha256,
      before_base64: encode(target),
    },
  };
}

export function rollbackGraphExchange(
  receipt: NonNullable<ReturnType<typeof applyGraphExchange>['receipt']>,
  current: Uint8Array,
  plan: GraphExchangePlan,
  approval: string,
  envelope: ExchangeEnvelope,
) {
  const pre = decode(plan.pre_base64);
  const verified = applyGraphExchange(plan, approval, envelope, pre);
  if (
    verified.receipt === null ||
    receipt.plan_digest !== approval ||
    receipt.before_sha256 !== verified.receipt.before_sha256 ||
    receipt.after_sha256 !== verified.receipt.after_sha256 ||
    receipt.before_base64 !== verified.receipt.before_base64 ||
    byteHash(current) !== receipt.after_sha256
  )
    throw new Error('Unverified receipt or changed target');
  return decode(receipt.before_base64);
}
