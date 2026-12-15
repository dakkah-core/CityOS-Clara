import { describe, expect, it } from 'vitest';
import {
  applyGraphExchange,
  captureExchange,
  type GraphExchangeMapping,
  planGraphExchange,
  rollbackGraphExchange,
} from '../../../library/program/exchange-candidate.js';

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('Missing fixture value');
  return value;
}
const metadata = { namespace: 'fixture', revision: 'r1', observed_at: '2026-12-15T00:00:00Z' };
const target = bytes({
  version: 1,
  items: [
    {
      id: 'root',
      title: 'Existing ticket',
      kind: 'task',
      ticket_id: 'GEN-1',
      extra: { keep: true },
    },
  ],
  sources: [],
  relationships: [],
  extension: { keep: [1, null] },
});
const records = [
  {
    id: 'a-child',
    fields: { title: 'Child', kind: 'task', parent: 'z-root', sources: ['z-source'] },
  },
  {
    id: 'b-edge',
    fields: { kind: 'depends_on', from: 'a-child', to: 'z-root', sources: ['z-source'] },
  },
  { id: 'z-root', fields: {} },
  {
    id: 'z-source',
    fields: { title: 'Source', uri: 'private://example', classification: 'internal' },
  },
];
const mapping: GraphExchangeMapping = {
  version: 2,
  records: [
    {
      source_id: 'a-child',
      disposition: 'map',
      target_kind: 'item',
      target_id: 'child',
      create: true,
      fields: {
        title: { target: 'title' },
        kind: { target: 'kind' },
        parent: { target: 'parent_id' },
        sources: { target: 'source_ids' },
      },
    },
    {
      source_id: 'b-edge',
      disposition: 'map',
      target_kind: 'relationship',
      target_id: 'edge',
      create: true,
      fields: {
        kind: { target: 'kind' },
        from: { target: 'from_id' },
        to: { target: 'to_id' },
        sources: { target: 'source_ids' },
      },
    },
    {
      source_id: 'z-root',
      disposition: 'bind',
      target_kind: 'item',
      target_id: 'root',
      fields: {},
    },
    {
      source_id: 'z-source',
      disposition: 'map',
      target_kind: 'source',
      target_id: 'source',
      create: true,
      fields: {
        title: { target: 'title' },
        uri: { target: 'uri' },
        classification: { target: 'classification' },
      },
    },
  ],
};
const capture = (input = records) => captureExchange(bytes({ records: input }), metadata);

describe('isolated graph exchange', () => {
  it('keeps Program kind editable on linked items while protecting ticket-owned fields', () => {
    const envelope = captureExchange(
      bytes({ records: [{ id: 's', fields: { kind: 'milestone' } }] }),
      metadata,
    );
    const rules: GraphExchangeMapping = {
      version: 2,
      records: [
        {
          source_id: 's',
          disposition: 'map',
          target_kind: 'item',
          target_id: 'root',
          fields: { kind: { target: 'kind', replace: true } },
        },
      ],
    };
    expect(planGraphExchange(envelope, rules, target).applicable).toBe(true);
    for (const field of ['title', 'status', 'owner'] as const) {
      required(required(rules.records[0]).fields.kind).target = field;
      const plan = planGraphExchange(envelope, rules, target);
      expect(plan.applicable).toBe(false);
      expect(plan.rows[0]?.reasons).toContain('ticket_owned_field');
    }
  });
  it('resolves forward references across separate namespaces and rolls back exact bytes', () => {
    const envelope = capture();
    const plan = planGraphExchange(envelope, mapping, target);
    expect(plan.applicable).toBe(true);
    expect(JSON.stringify(plan.rows)).not.toContain('private://example');
    const applied = applyGraphExchange(plan, plan.digest, envelope, target);
    const result = JSON.parse(new TextDecoder().decode(applied.bytes));
    expect(result.items[0]).toEqual(JSON.parse(new TextDecoder().decode(target)).items[0]);
    expect(result.items[1]).toMatchObject({
      id: 'child',
      parent_id: 'root',
      source_ids: ['source'],
    });
    expect(result.relationships).toEqual([
      { id: 'edge', kind: 'depends_on', from_id: 'child', to_id: 'root', source_ids: ['source'] },
    ]);
    expect(result.sources[0]).toMatchObject({ id: 'source', uri: 'private://example' });
    expect(result.extension).toEqual({ keep: [1, null] });
    expect(applyGraphExchange(plan, plan.digest, envelope, applied.bytes).replay).toBe(true);
    if (!applied.receipt) throw new Error('Missing receipt');
    expect(
      Buffer.from(
        rollbackGraphExchange(applied.receipt, applied.bytes, plan, plan.digest, envelope),
      ),
    ).toEqual(Buffer.from(target));
    expect(() =>
      rollbackGraphExchange(
        required(applied.receipt),
        bytes({ changed: true }),
        plan,
        plan.digest,
        envelope,
      ),
    ).toThrow();
    expect(() => applyGraphExchange(plan, 'wrong', envelope, target)).toThrow();
    expect(() =>
      applyGraphExchange(plan, plan.digest, { ...envelope, revision: 'r2' }, target),
    ).toThrow();
  });

  it('rejects skipped endpoints, duplicate targets, cycles and self links', () => {
    const envelope = capture();
    const skipped = structuredClone(mapping);
    skipped.records[2] = {
      source_id: 'z-root',
      disposition: 'skip',
      reason: 'Excluded',
      fields: {},
    };
    const skippedPlan = planGraphExchange(envelope, skipped, target);
    expect(skippedPlan.applicable).toBe(false);
    expect(skippedPlan.rows[0]?.reasons).toContain('unresolved_reference');
    const duplicate = structuredClone(mapping);
    required(duplicate.records[0]).target_id = 'root';
    expect(planGraphExchange(envelope, duplicate, target).applicable).toBe(false);
    const cycle = structuredClone(records);
    required(cycle[0]).fields = {
      title: 'Child',
      kind: 'task',
      parent: 'a-child',
      sources: ['z-source'],
    } as (typeof cycle)[0]['fields'];
    const cyclePlan = planGraphExchange(capture(cycle), mapping, target);
    expect(cyclePlan.applicable).toBe(false);
    expect(cyclePlan.issues).toContainEqual({ code: 'invalid_target_references', path: [] });
    const self = structuredClone(records);
    required(self[1]).fields = {
      kind: 'depends_on',
      from: 'a-child',
      to: 'a-child',
      sources: ['z-source'],
    } as (typeof self)[1]['fields'];
    expect(planGraphExchange(capture(self), mapping, target).applicable).toBe(false);
  });

  it('requires explicit replacement and protects ticket fields and existing references', () => {
    const source = captureExchange(
      bytes({ records: [{ id: 'root-record', fields: { title: 'Changed', parent: null } }] }),
      metadata,
    );
    const rules: GraphExchangeMapping = {
      version: 2,
      records: [
        {
          source_id: 'root-record',
          disposition: 'map',
          target_kind: 'item',
          target_id: 'root',
          fields: { title: { target: 'title', replace: true }, parent: { target: 'parent_id' } },
        },
      ],
    };
    const plan = planGraphExchange(source, rules, target);
    expect(plan.applicable).toBe(false);
    expect(plan.rows[0]?.reasons).toContain('ticket_owned_field');
    const original = bytes({
      version: 1,
      items: [{ id: 'p', title: 'P', kind: 'task', parent_id: null }],
      sources: [],
      relationships: [],
    });
    const update = captureExchange(
      bytes({ records: [{ id: 's', fields: { parent: null, title: 'New' } }] }),
      metadata,
    );
    const updateRules: GraphExchangeMapping = {
      version: 2,
      records: [
        {
          source_id: 's',
          disposition: 'map',
          target_kind: 'item',
          target_id: 'p',
          fields: { parent: { target: 'parent_id' }, title: { target: 'title' } },
        },
      ],
    };
    expect(planGraphExchange(update, updateRules, original).rows[0]?.reasons).toContain(
      'replacement_requires_review',
    );
    required(required(updateRules.records[0]).fields.title).replace = true;
    expect(planGraphExchange(update, updateRules, original).applicable).toBe(true);
  });

  it('preserves existing links unless the reviewed mapping explicitly replaces them', () => {
    const original = bytes({
      version: 1,
      items: [
        { id: 'parent', title: 'Parent', kind: 'group' },
        {
          id: 'child',
          title: 'Child',
          kind: 'task',
          parent_id: 'parent',
          source_ids: ['note'],
          extra: { kept: true },
        },
      ],
      sources: [{ id: 'note', title: 'Note', extension: { kept: true } }],
      relationships: [
        { id: 'edge', kind: 'supports', from_id: 'child', to_id: 'parent', source_ids: ['note'] },
      ],
    });
    const envelope = captureExchange(
      bytes({ records: [{ id: 'c', fields: { parent: null, sources: [] } }] }),
      metadata,
    );
    const rules: GraphExchangeMapping = {
      version: 2,
      records: [
        {
          source_id: 'c',
          disposition: 'map',
          target_kind: 'item',
          target_id: 'child',
          fields: { parent: { target: 'parent_id' }, sources: { target: 'source_ids' } },
        },
      ],
    };
    const refused = planGraphExchange(envelope, rules, original);
    expect(refused.applicable).toBe(false);
    expect(refused.rows[0]?.reasons).toContain('replacement_requires_review');
    const fields = required(rules.records[0]).fields;
    required(fields.parent).replace = true;
    required(fields.sources).replace = true;
    const plan = planGraphExchange(envelope, rules, original);
    expect(plan.applicable).toBe(true);
    const result = applyGraphExchange(plan, plan.digest, envelope, original);
    const post = JSON.parse(new TextDecoder().decode(result.bytes));
    expect(post.items[1]).toMatchObject({ parent_id: null, source_ids: [], extra: { kept: true } });
    expect(post.sources).toEqual(JSON.parse(new TextDecoder().decode(original)).sources);
    expect(post.relationships).toEqual(
      JSON.parse(new TextDecoder().decode(original)).relationships,
    );
    const receipt = required(result.receipt);
    expect(
      Buffer.from(rollbackGraphExchange(receipt, result.bytes, plan, plan.digest, envelope)),
    ).toEqual(Buffer.from(original));
  });
});
