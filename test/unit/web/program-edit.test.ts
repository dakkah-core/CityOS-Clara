import { describe, expect, it } from 'vitest';
import type { Program } from '../../../library/program/model.js';
import { putRelationship, putSource } from '../../../web/views/program/edit.js';

const program: Program = {
  version: 1,
  items: [
    { id: 'a', title: 'A', kind: 'task', child_inventory: 'unknown', source_ids: ['s'] },
    { id: 'b', title: 'B', kind: 'task', child_inventory: 'unknown' },
  ],
  sources: [
    { id: 's', title: 'Observed source', owner: 'Owner', revision: 'r1', opaque_field: 'preserve' },
  ],
  relationships: [
    { id: 'r', kind: 'blocks', from_id: 'a', to_id: 'b', source_ids: ['s'], opaque_relation: 7 },
  ],
  other_program_field: true,
};

describe('program source and relationship edits', () => {
  it('preserves item references, unknown source fields and the original snapshot', () => {
    const source = program.sources[0];
    if (source === undefined) throw new Error('fixture source missing');
    const edited = putSource(program, { ...source, title: 'New title', revision: 'r2' }, 's');
    expect(edited.sources[0]).toEqual(
      expect.objectContaining({ title: 'New title', revision: 'r2', opaque_field: 'preserve' }),
    );
    expect(edited.items[0]?.source_ids).toEqual(['s']);
    expect(program.sources[0]?.title).toBe('Observed source');
    expect(edited.other_program_field).toBe(true);
  });

  it('retains directional endpoints, source references and unknown fields on edit', () => {
    const relation = program.relationships[0];
    if (relation === undefined) throw new Error('fixture relation missing');
    const edited = putRelationship(
      program,
      { ...relation, kind: 'supports', from_id: 'b', to_id: 'a' },
      'r',
    );
    expect(edited.relationships[0]).toEqual(
      expect.objectContaining({
        kind: 'supports',
        from_id: 'b',
        to_id: 'a',
        source_ids: ['s'],
        opaque_relation: 7,
      }),
    );
    expect(program.relationships[0]?.from_id).toBe('a');
  });

  it('refuses duplicate and renamed identities', () => {
    const source = program.sources[0];
    const relation = program.relationships[0];
    if (source === undefined || relation === undefined) throw new Error('fixture missing');
    expect(() => putSource(program, source)).toThrow('already exists');
    expect(() => putRelationship(program, relation)).toThrow('already exists');
    expect(() => putSource(program, { ...source, id: 'different' }, 's')).toThrow(
      'cannot be changed',
    );
    expect(() => putRelationship(program, { ...relation, id: 'different' }, 'r')).toThrow(
      'cannot be changed',
    );
  });
});
