import { describe, expect, it } from 'vitest';
import { assertJsonValue, previewProgramMerge } from '../../../library/program/merge.js';
import type { Program } from '../../../library/program/model.js';

const empty = (): Program => ({ version: 1, items: [], sources: [], relationships: [] });

describe('JSON value assertion', () => {
  it('accepts ordinary JSON values including shared non-cyclic objects', () => {
    const shared = { source: 'observed' };
    expect(() =>
      assertJsonValue({ records: [null, true, 0, 'text', shared], same: shared }),
    ).not.toThrow();
  });

  it('rejects values and structures that JSON serialization would silently alter or discard', () => {
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    const withSymbol = { [Symbol('hidden')]: 'source' };
    const sparse = new Array(1);
    const withExtra = Object.assign([1], { extra: 'lost' });
    for (const value of [
      undefined,
      Number.NaN,
      Infinity,
      BigInt(1),
      Symbol('value'),
      () => {},
      cycle,
      withSymbol,
      sparse,
      withExtra,
      new Date(),
    ]) {
      expect(() => assertJsonValue({ value })).toThrow();
    }
  });

  it('rejects accessors without invoking them', () => {
    let invoked = false;
    const input = Object.defineProperty({}, 'field', {
      enumerable: true,
      get() {
        invoked = true;
        return 'x';
      },
    });
    expect(() => assertJsonValue(input)).toThrow();
    expect(invoked).toBe(false);
  });
});

function current(): Program {
  return {
    version: 1,
    items: [
      { id: 'a', title: 'Alpha', kind: 'task', child_inventory: 'complete', extra: { x: 1 } },
    ],
    sources: [{ id: 's1', title: 'Current source', classification: 'observed', extra: [1, 2] }],
    relationships: [],
    custom: { source: 'current' },
  };
}

describe('program snapshot merge preview', () => {
  it('adds disjoint records and resolves incoming references against the current portfolio', () => {
    const before = current();
    const incoming: Program = {
      version: 1,
      items: [
        {
          id: 'b',
          title: 'Beta',
          kind: 'task',
          parent_id: 'a',
          child_inventory: 'unknown',
          source_ids: ['s1'],
          extra: 'keep',
        },
      ],
      sources: [{ id: 's2', title: 'New source', classification: 'historical' }],
      relationships: [{ id: 'r1', from_id: 'a', to_id: 'b', kind: 'related', source_ids: ['s2'] }],
      imported: { observed_at: '2026-12-14' },
    };
    const preview = previewProgramMerge(before, incoming);
    expect(preview.applicable).toBe(true);
    expect(preview.issues).toEqual([]);
    expect(preview.counts.items).toEqual({
      current: 1,
      incoming: 1,
      added: 1,
      unchanged: 0,
      conflicted: 0,
    });
    expect(preview.merged).toMatchObject({
      custom: { source: 'current' },
      imported: { observed_at: '2026-12-14' },
    });
    expect(preview.merged?.items.map((item) => item.id)).toEqual(['a', 'b']);
    expect(preview.merged?.sources.map((source) => source.id)).toEqual(['s1', 's2']);
    expect(preview.merged?.relationships[0]).toMatchObject({ from_id: 'a', to_id: 'b' });
    expect(before.items).toHaveLength(1);
    expect(incoming.items).toHaveLength(1);
    if (preview.merged === undefined) throw new Error('Missing merged preview');
    preview.merged.items[1] = {
      ...preview.merged.items[1],
      id: 'changed',
      title: 'Changed',
      kind: 'task',
      child_inventory: 'unknown',
    };
    expect(incoming.items[0]?.id).toBe('b');
  });

  it('identifies equal IDs by all JSON fields, independent of object key order', () => {
    const before = current();
    const incoming: Program = {
      version: 1,
      items: [
        { extra: { x: 1 }, child_inventory: 'complete', kind: 'task', title: 'Alpha', id: 'a' },
      ],
      sources: [{ extra: [1, 2], classification: 'observed', title: 'Current source', id: 's1' }],
      relationships: [],
      custom: { source: 'current' },
    };
    const preview = previewProgramMerge(before, incoming);
    expect(preview.applicable).toBe(true);
    expect(preview.counts.items.unchanged).toBe(1);
    expect(preview.counts.sources.unchanged).toBe(1);
    expect(preview.counts.extensions.unchanged).toBe(1);
    expect(preview.merged).toEqual(before);
  });

  it('reports differing same-ID records and top-level fields without returning a partial candidate', () => {
    const before = current();
    const incoming: Program = {
      version: 1,
      items: [
        { id: 'a', title: 'Changed', kind: 'task', child_inventory: 'complete', extra: { x: 1 } },
        { id: 'b', title: 'New', kind: 'task', child_inventory: 'unknown' },
      ],
      sources: [{ id: 's1', title: 'Current source', classification: 'different' }],
      relationships: [],
      custom: { source: 'different' },
    };
    const preview = previewProgramMerge(before, incoming);
    expect(preview.applicable).toBe(false);
    expect(preview.merged).toBeUndefined();
    expect(preview.counts.items).toMatchObject({ added: 1, conflicted: 1 });
    expect(preview.counts.sources.conflicted).toBe(1);
    expect(preview.counts.extensions.conflicted).toBe(1);
    expect(preview.issues.map((issue) => [issue.code, issue.section, issue.id])).toEqual([
      ['record_conflict', 'items', 'a'],
      ['record_conflict', 'sources', 's1'],
      ['field_conflict', 'portfolio', 'custom'],
    ]);
    expect(before.items[0]?.title).toBe('Alpha');
  });

  it('does not infer that equal titles with different IDs are the same record', () => {
    const before = current();
    const incoming = empty();
    incoming.items.push({ id: 'other', title: 'Alpha', kind: 'task', child_inventory: 'complete' });
    const preview = previewProgramMerge(before, incoming);
    expect(preview.applicable).toBe(true);
    expect(preview.counts.items.added).toBe(1);
    expect(preview.merged?.items.map((item) => item.id)).toEqual(['a', 'other']);
  });

  it.each([
    [
      'missing parent',
      [{ id: 'b', title: 'B', kind: 'task', parent_id: 'absent', child_inventory: 'unknown' }],
    ],
    [
      'hierarchy cycle',
      [
        { id: 'b', title: 'B', kind: 'task', parent_id: 'c', child_inventory: 'unknown' },
        { id: 'c', title: 'C', kind: 'task', parent_id: 'b', child_inventory: 'unknown' },
      ],
    ],
    [
      'missing source',
      [{ id: 'b', title: 'B', kind: 'task', source_ids: ['absent'], child_inventory: 'unknown' }],
    ],
  ])('reports %s in the proposed union without producing a candidate', (_name, items) => {
    const preview = previewProgramMerge(current(), { ...empty(), items } as Program);
    expect(preview.applicable).toBe(false);
    expect(preview.merged).toBeUndefined();
    expect(preview.issues).toEqual([expect.objectContaining({ code: 'invalid_union' })]);
  });

  it('reports duplicate incoming IDs and missing relationship endpoints', () => {
    const duplicate = { id: 'b', title: 'B', kind: 'task', child_inventory: 'unknown' as const };
    const incoming = {
      ...empty(),
      items: [duplicate, duplicate],
      relationships: [{ id: 'r', from_id: 'b', to_id: 'missing', kind: 'depends' }],
    };
    const preview = previewProgramMerge(current(), incoming);
    expect(preview.applicable).toBe(false);
    expect(preview.merged).toBeUndefined();
    expect(preview.issues.map((issue) => issue.code)).toEqual([
      'duplicate_incoming_id',
      'invalid_union',
    ]);
  });

  it('rejects invalid current data and non-JSON extension values without changing either document', () => {
    const bad = { ...current(), items: [current().items[0], current().items[0]] } as Program;
    expect(previewProgramMerge(bad, empty()).issues[0]?.code).toBe('invalid_current');
    const incoming = { ...empty(), unsupported: undefined };
    expect(previewProgramMerge(current(), incoming).issues[0]?.code).toBe('invalid_incoming');
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(previewProgramMerge(current(), { ...empty(), extra: cyclic }).issues[0]?.code).toBe(
      'invalid_incoming',
    );
  });

  it('makes the same output regardless of incoming record order', () => {
    const first = { id: 'z', title: 'Z', kind: 'task', child_inventory: 'unknown' as const };
    const second = { id: 'b', title: 'B', kind: 'task', child_inventory: 'unknown' as const };
    const a = previewProgramMerge(current(), { ...empty(), items: [first, second] });
    const b = previewProgramMerge(current(), { ...empty(), items: [second, first] });
    expect(a).toEqual(b);
    expect(a.merged?.items.map((item) => item.id)).toEqual(['a', 'b', 'z']);
  });
});
