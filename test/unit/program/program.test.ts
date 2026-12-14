import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  PROGRAM_PATH,
  type Program,
  parseProgramText,
  programSchema,
  serializeProgram,
  validateProgram,
} from '../../../library/program/model.js';
import { calculateProgramProgress } from '../../../library/program/progress.js';

function example(): Program {
  return {
    version: 1,
    items: [
      { id: 'root', title: 'Program', kind: 'program', child_inventory: 'complete' },
      {
        id: 'a',
        title: 'A',
        kind: 'task',
        parent_id: 'root',
        child_inventory: 'complete',
        progress: 100,
        weight: 1,
      },
      {
        id: 'b',
        title: 'B',
        kind: 'task',
        parent_id: 'root',
        child_inventory: 'complete',
        progress: 50,
        weight: 1,
      },
      {
        id: 'c',
        title: 'C',
        kind: 'task',
        parent_id: 'root',
        child_inventory: 'complete',
        progress: 0,
        weight: 1,
      },
    ],
    sources: [],
    relationships: [],
  };
}

describe('program file validation', () => {
  it('uses a board-relative path and round-trips uninterpreted fields', () => {
    const original = {
      ...example(),
      extension: { vendor: 'test', nested: [1, 2] },
      items: [{ ...example().items[0], local_extension: { owner: 'source' } }],
    };
    expect(PROGRAM_PATH).toBe('program/portfolio.json');
    expect(parseProgramText(serializeProgram(original as Program))).toEqual(original);
  });

  it('retains zero and treats omitted child inventory as unknown', () => {
    const program = validateProgram({
      version: 1,
      items: [{ id: 'x', title: 'X', kind: 'task', progress: 0 }],
    });
    expect(program.items[0]?.child_inventory).toBe('unknown');
    expect(calculateProgramProgress(program).x).toMatchObject({
      value: null,
      reason: 'unknown_children',
    });
  });

  it('rejects malformed files and unknown format versions rather than creating an empty portfolio', () => {
    expect(() => parseProgramText('{')).toThrow();
    expect(() => parseProgramText('{"version":2,"items":[]}')).toThrow();
    expect(() => parseProgramText('{"version":1}')).toThrow();
  });

  it('refuses unsafe extension keys instead of silently dropping source data', () => {
    const file =
      '{"version":1,"items":[],"sources":[],"relationships":[],"__proto__":{"retained":true}}';
    expect(() => parseProgramText(file)).toThrow(/cannot be preserved safely/);
    const nested =
      '{"version":1,"items":[],"sources":[],"relationships":[],"extra":{"__proto__":{"retained":true}}}';
    expect(() => parseProgramText(nested)).toThrow(/cannot be preserved safely/);
  });

  it('keeps the typed program schema representable as an input JSON schema', () => {
    const json = z.toJSONSchema(programSchema, { io: 'input', unrepresentable: 'any' });
    expect(json).toMatchObject({ type: 'object', properties: { version: {}, items: {} } });
  });

  it('rejects duplicate identities, missing parents, and cycles', () => {
    const program = example();
    expect(() =>
      validateProgram({ ...program, items: [...program.items, program.items[0]] }),
    ).toThrow(/Duplicate program item/);
    expect(() =>
      validateProgram({ ...program, items: [{ ...program.items[0], parent_id: 'missing' }] }),
    ).toThrow(/Missing parent/);
    expect(() =>
      validateProgram({
        ...program,
        items: [
          { ...program.items[0], parent_id: 'a' },
          { ...program.items[1], parent_id: 'root' },
        ],
      }),
    ).toThrow(/hierarchy cycle/);
  });

  it('rejects missing endpoints, self links, duplicates, and unknown source references', () => {
    const program = example();
    const relation = { id: 'r', from_id: 'root', to_id: 'a', kind: 'related' };
    expect(() =>
      validateProgram({ ...program, relationships: [{ ...relation, to_id: 'absent' }] }),
    ).toThrow(/Missing endpoint/);
    expect(() =>
      validateProgram({ ...program, relationships: [{ ...relation, to_id: 'root' }] }),
    ).toThrow(/Self-link/);
    expect(() => validateProgram({ ...program, relationships: [relation, relation] })).toThrow(
      /Duplicate relationship/,
    );
    expect(() =>
      validateProgram({ ...program, items: [{ ...program.items[0], source_ids: ['absent'] }] }),
    ).toThrow(/Missing source/);
  });

  it('rejects invalid progress and weights', () => {
    for (const value of [-1, 101, Infinity, NaN]) {
      expect(() =>
        validateProgram({ ...example(), items: [{ ...example().items[0], progress: value }] }),
      ).toThrow();
    }
    for (const value of [0, -1, Infinity, NaN]) {
      expect(() =>
        validateProgram({ ...example(), items: [{ ...example().items[0], weight: value }] }),
      ).toThrow();
    }
  });
});

describe('unknown-aware program progress', () => {
  it('calculates three known equal-weight children as 50%', () => {
    const program = example();
    expect(calculateProgramProgress(program).root).toEqual({
      value: 50,
      reason: 'known',
      child_count: 3,
      total_weight: 3,
    });
    expect(calculateProgramProgress(program).c).toMatchObject({ value: 0, reason: 'known' });
    expect(program.items[0]?.progress).toBeUndefined();
  });

  it('retains existing weights when a fourth sibling changes the denominator', () => {
    const program = example();
    program.items.push({
      id: 'd',
      title: 'D',
      kind: 'task',
      parent_id: 'root',
      child_inventory: 'complete',
      progress: 0,
      weight: 1,
    });
    expect(calculateProgramProgress(program).root).toMatchObject({ value: 37.5, total_weight: 4 });
    expect(program.items[1]?.weight).toBe(1);
  });

  it('does not turn a known percentage into zero for very small valid weights', () => {
    const program = example();
    program.items = [
      { id: 'root', title: 'Program', kind: 'program', child_inventory: 'complete' },
      {
        id: 'a',
        title: 'A',
        kind: 'task',
        parent_id: 'root',
        child_inventory: 'complete',
        progress: 0.1,
        weight: Number.MIN_VALUE,
      },
      {
        id: 'b',
        title: 'B',
        kind: 'task',
        parent_id: 'root',
        child_inventory: 'complete',
        progress: 0.1,
        weight: Number.MIN_VALUE,
      },
    ];
    expect(calculateProgramProgress(program).root?.value).toBe(0.1);
  });

  it('never presents an incomplete child inventory as complete progress', () => {
    const program = example();
    const root = program.items[0];
    if (root === undefined) throw new Error('Missing test root');
    program.items[0] = { ...root, child_inventory: 'incomplete' };
    expect(calculateProgramProgress(program).root).toMatchObject({
      value: null,
      reason: 'incomplete_children',
    });
  });

  it('distinguishes missing progress from a missing weight', () => {
    const program = example();
    const first = program.items[1];
    if (first === undefined) throw new Error('Missing test child');
    program.items[1] = { ...first, progress: null };
    let progress = calculateProgramProgress(program);
    expect(progress.a).toMatchObject({ value: null, reason: 'missing_progress' });
    expect(progress.root).toMatchObject({
      value: null,
      reason: 'unknown_descendant',
      total_weight: 3,
    });
    program.items[1] = { ...first, progress: 100, weight: null };
    progress = calculateProgramProgress(program);
    expect(progress.root).toMatchObject({
      value: null,
      reason: 'missing_weight',
      total_weight: null,
    });
  });

  it('ignores secondary relationships when computing primary rollups', () => {
    const program = example();
    program.relationships.push({ id: 'r', from_id: 'root', to_id: 'a', kind: 'association' });
    expect(calculateProgramProgress(program).root).toMatchObject({ value: 50, total_weight: 3 });
  });

  it('safely calculates IDs that are object prototype names', () => {
    const result = calculateProgramProgress({
      version: 1,
      items: [
        {
          id: '__proto__',
          title: 'Named item',
          kind: 'task',
          child_inventory: 'complete',
          progress: 20,
        },
      ],
      sources: [],
      relationships: [],
    });
    expect(Object.hasOwn(result, '__proto__')).toBe(true);
    expect(Object.getOwnPropertyDescriptor(result, '__proto__')?.value).toMatchObject({
      value: 20,
      reason: 'known',
    });
  });
});
