import { describe, expect, it } from 'vitest';
import {
  dependencyCycleEdges,
  type ProgramScope,
  reviewScopedChange,
  type ScopedMember,
  type ScopedProgram,
  scopedProgress,
  validateScopedProgram,
  validateScopedProgramTransition,
} from '../../../library/program/scopes.js';

const at = '2026-12-01T00:00:00Z';
function member(node_id: string, change: Partial<ScopedMember> = {}): ScopedMember {
  return {
    node_id,
    label: node_id,
    parent_id: null,
    weight: 1,
    measure: 'leaf',
    child_inventory: 'complete',
    disposition: 'included',
    observation: { value: 50, observed_at: at, source: 'Synthetic observation' },
    ...change,
  };
}
function current(
  program: ScopedProgram,
  id = 'current',
): Extract<ProgramScope, { kind: 'current' }> {
  const scope = program.scopes.find((entry) => entry.id === id);
  if (scope?.kind !== 'current') throw new Error('Missing fixture scope');
  return scope;
}
function fixture(): ScopedProgram {
  return {
    version: 2,
    board_key: 'PAY',
    nodes: ['root', 'a', 'b', 'c', 'other'].map((id) => ({
      id,
      ticket_ref: id === 'a' ? 'pay-1' : null,
    })),
    scopes: [
      {
        id: 'current',
        program_id: 'payments',
        kind: 'current',
        calculation_version: 1,
        members: [
          member('root', { measure: 'group', observation: null }),
          member('a', {
            parent_id: 'root',
            observation: { value: 100, observed_at: at, source: 'A' },
          }),
          member('b', { parent_id: 'root' }),
          member('c', {
            parent_id: 'root',
            observation: { value: 0, observed_at: at, source: 'C' },
          }),
          member('other', { measure: 'group', observation: null }),
        ],
        relationships: [
          { id: 'a-b', from_id: 'a', to_id: 'b', kind: 'depends_on', source: 'Synthetic' },
          { id: 'b-a', from_id: 'b', to_id: 'a', kind: 'depends_on', source: 'Synthetic' },
        ],
      },
    ],
  };
}
function baseline(source: Extract<ProgramScope, { kind: 'current' }>): ProgramScope {
  return {
    ...structuredClone(source),
    id: 'baseline-1',
    kind: 'baseline',
    source_scope_id: source.id,
    captured_at: '2026-12-02T00:00:00Z',
    captured_by: 'Synthetic reviewer',
  };
}

describe('isolated scoped Program candidate', () => {
  it('keeps one ticket in different scopes with independent parents and weights', () => {
    const data = fixture();
    const second = structuredClone(current(data));
    second.id = 'other-current';
    second.program_id = 'other-program';
    const a = second.members.find((entry) => entry.node_id === 'a');
    if (a === undefined) throw new Error('Missing fixture member');
    a.parent_id = 'other';
    a.weight = 3;
    second.members = second.members.filter((entry) => ['a', 'other'].includes(entry.node_id));
    second.relationships = [];
    data.scopes.push(second);
    const valid = validateScopedProgram(data, 'PAY');
    expect(scopedProgress(current(valid)).get('root')?.value).toBe(50);
    expect(scopedProgress(current(valid, 'other-current')).get('other')?.value).toBe(100);
    expect(dependencyCycleEdges(current(valid))).toEqual(['b-a']);
  });

  it('rejects foreign and duplicate canonical tickets, invalid parents and duplicate edges', () => {
    const foreign = fixture();
    foreign.nodes[1] = { id: 'a', ticket_ref: 'OTHER-1' };
    expect(() => validateScopedProgram(foreign, 'PAY')).toThrow();
    const duplicate = fixture();
    duplicate.nodes.push({ id: 'alias', ticket_ref: '1' });
    expect(() => validateScopedProgram(duplicate, 'PAY')).toThrow(
      /Duplicate selected-board ticket/,
    );
    const cycle = fixture();
    const root = current(cycle).members[0];
    if (root === undefined) throw new Error('Missing root');
    root.parent_id = 'other';
    const other = current(cycle).members[4];
    if (other === undefined) throw new Error('Missing other');
    other.parent_id = 'root';
    expect(() => validateScopedProgram(cycle, 'PAY')).toThrow(/Primary parent cycle/);
    expect(() => scopedProgress(current(cycle))).toThrow(/Primary parent cycle/);
    const edge = fixture();
    current(edge).relationships.push({
      id: 'again',
      from_id: 'a',
      to_id: 'b',
      kind: 'depends_on',
      source: 'Synthetic',
    });
    expect(() => validateScopedProgram(edge, 'PAY')).toThrow(/Duplicate relationship/);
    const missing = fixture();
    const leaf = current(missing).members[1];
    if (leaf === undefined) throw new Error('Missing leaf');
    leaf.parent_id = 'not-in-scope';
    expect(() => validateScopedProgram(missing, 'PAY')).toThrow(/Missing scoped parent/);
  });

  it('preserves unknown, zero, exclusion and incomplete inventory without inventing progress', () => {
    const data = fixture();
    const scope = current(data);
    const b = scope.members[2];
    const c = scope.members[3];
    if (b === undefined || c === undefined) throw new Error('Missing leaves');
    b.disposition = 'excluded';
    expect(scopedProgress(current(validateScopedProgram(data, 'PAY'))).get('root')?.value).toBe(50);
    expect(scopedProgress(scope).get('c')).toMatchObject({ value: 0, reason: 'known' });
    expect(scopedProgress(scope).get('b')?.reason).toBe('excluded');
    b.disposition = 'unknown';
    expect(scopedProgress(scope).get('root')?.reason).toBe('unknown_descendant');
    b.disposition = 'included';
    b.weight = null;
    expect(scopedProgress(scope).get('root')?.reason).toBe('missing_weight');
    b.weight = 1;
    c.child_inventory = 'incomplete';
    expect(scopedProgress(scope).get('root')?.reason).toBe('unknown_descendant');
    expect(scopedProgress(scope).get('other')?.reason).toBe('empty_group');
    c.child_inventory = 'complete';
    c.observation = null;
    expect(scopedProgress(scope).get('c')?.reason).toBe('missing_progress');
  });

  it('captures a baseline once and rejects changes, deletion and retargeting', () => {
    const before = fixture();
    const captured = structuredClone(before);
    captured.scopes.push(baseline(current(captured)));
    const valid = validateScopedProgramTransition(before, captured, 'PAY');
    const edited = structuredClone(valid);
    const a = current(edited).members[1];
    if (a === undefined) throw new Error('Missing leaf');
    a.observation = { value: 0, observed_at: at, source: 'New observation' };
    validateScopedProgramTransition(valid, edited, 'PAY');
    const saved = edited.scopes.find((entry) => entry.kind === 'baseline');
    if (saved === undefined) throw new Error('Missing baseline');
    expect(scopedProgress(saved).get('root')?.value).toBe(50);
    expect(scopedProgress(current(edited)).get('root')?.value).toBeCloseTo(50 / 3);
    saved.members[0] = member('root', { measure: 'group', label: 'Changed', observation: null });
    expect(() => validateScopedProgramTransition(valid, edited, 'PAY')).toThrow(/immutable/);
    const removed = structuredClone(valid);
    removed.scopes = removed.scopes.filter((entry) => entry.kind !== 'baseline');
    expect(() => validateScopedProgramTransition(valid, removed, 'PAY')).toThrow(/immutable/);
    const retarget = structuredClone(valid);
    const node = retarget.nodes.find((entry) => entry.id === 'a');
    if (node === undefined) throw new Error('Missing node');
    node.ticket_ref = 'PAY-2';
    expect(() => validateScopedProgramTransition(valid, retarget, 'PAY')).toThrow(/retarget/);
  });

  it('requires review of changed denominators without changing the captured baseline', () => {
    const before = fixture();
    before.scopes.push(baseline(current(before)));
    const after = structuredClone(before);
    const scope = current(after);
    const a = scope.members.find((item) => item.node_id === 'a');
    const b = scope.members.find((item) => item.node_id === 'b');
    if (a === undefined || b === undefined) throw new Error('Missing children');
    a.parent_id = 'other';
    b.disposition = 'excluded';
    const review = reviewScopedChange(before, after, 'PAY', 'current');
    expect(review.denominators.find((entry) => entry.parent_id === 'root')).toMatchObject({
      before: { included: 3, weight: 3 },
      after: { included: 1, weight: 1 },
    });
    expect(() => validateScopedProgramTransition(before, after, 'PAY')).toThrow(
      /requires a review/,
    );
    const accepted = validateScopedProgramTransition(before, after, 'PAY', [review]);
    const saved = accepted.scopes.find((entry) => entry.kind === 'baseline');
    if (saved === undefined) throw new Error('Missing baseline');
    expect(scopedProgress(saved).get('root')?.value).toBe(50);
    expect(scopedProgress(current(accepted)).get('root')?.value).toBe(0);
    const further = structuredClone(after);
    const c = current(further).members.find((item) => item.node_id === 'c');
    if (c === undefined) throw new Error('Missing child');
    c.weight = 2;
    expect(() => validateScopedProgramTransition(before, further, 'PAY', [review])).toThrow(
      /requires a review/,
    );
  });

  it('requires explicit equal units for a new current scope and never fills missing weights', () => {
    const before = fixture();
    const after = structuredClone(before);
    const extra = structuredClone(current(after));
    extra.id = 'new-current';
    extra.program_id = 'new-program';
    after.scopes.push(extra);
    expect(() => validateScopedProgramTransition(before, after, 'PAY')).not.toThrow();
    const child = extra.members[1];
    if (child === undefined) throw new Error('Missing child');
    child.weight = null;
    expect(() => validateScopedProgramTransition(before, after, 'PAY')).toThrow(
      /equal initial units/,
    );
    expect(scopedProgress(extra).get('root')?.reason).toBe('missing_weight');
  });

  it('reports empty complete groups separately from unknown inventory in a review', () => {
    const before = fixture();
    const after = structuredClone(before);
    const empty = current(after).members.find((item) => item.node_id === 'other');
    if (empty === undefined) throw new Error('Missing group');
    empty.child_inventory = 'unknown';
    const review = reviewScopedChange(before, after, 'PAY', 'current');
    expect(review.denominators.find((entry) => entry.parent_id === 'other')).toEqual({
      parent_id: 'other',
      before: { included: 0, unknown: 0, weight: 0 },
      after: { included: 0, unknown: 0, weight: null },
    });
  });

  it('requires a new baseline to copy the current scope and rejects future observations', () => {
    const before = fixture();
    const after = structuredClone(before);
    const snapshot = baseline(current(after));
    after.scopes.push(snapshot);
    const item = snapshot.members[1];
    if (item === undefined) throw new Error('Missing member');
    item.label = 'Different';
    expect(() => validateScopedProgramTransition(before, after, 'PAY')).toThrow(/must capture/);
    item.label = 'a';
    item.observation = { value: 10, observed_at: '2026-12-03T00:00:00Z', source: 'Future' };
    expect(() => validateScopedProgram(after, 'PAY')).toThrow(/after baseline capture/);
  });

  it('prevents deleting identities for later reuse and rejects ignored group observations', () => {
    const before = fixture();
    before.nodes.push({ id: 'unused', ticket_ref: 'PAY-2' });
    const removed = structuredClone(before);
    removed.nodes = removed.nodes.filter((node) => node.id !== 'unused');
    expect(() => validateScopedProgramTransition(before, removed, 'PAY')).toThrow(/delete node/);
    const reused = structuredClone(before);
    const unused = reused.nodes.find((node) => node.id === 'unused');
    if (unused === undefined) throw new Error('Missing unused node');
    unused.ticket_ref = 'PAY-3';
    expect(() => validateScopedProgramTransition(before, reused, 'PAY')).toThrow(/retarget/);
    const removedScope = structuredClone(before);
    removedScope.scopes = [];
    expect(() => validateScopedProgramTransition(before, removedScope, 'PAY')).toThrow(
      /delete scope/,
    );
    const group = structuredClone(before);
    const root = current(group).members[0];
    if (root === undefined) throw new Error('Missing root');
    root.observation = { value: 10, observed_at: at, source: 'Ignored' };
    expect(() => validateScopedProgram(group, 'PAY')).toThrow(/cannot carry a leaf observation/);
  });

  it('uses iterative traversal and scales tiny weights without rounding inputs', () => {
    const data = fixture();
    const scope = current(data);
    scope.relationships = [];
    scope.members = [
      member('root', { measure: 'group', observation: null }),
      member('a', {
        parent_id: 'root',
        weight: 1e-300,
        observation: { value: 100, observed_at: at, source: 'A' },
      }),
      member('b', {
        parent_id: 'root',
        weight: 1e-300,
        observation: { value: 0, observed_at: at, source: 'B' },
      }),
    ];
    expect(scopedProgress(current(validateScopedProgram(data, 'PAY'))).get('root')?.value).toBe(50);
    const count = 12_000;
    data.nodes = Array.from({ length: count }, (_, i) => ({ id: `n${i}`, ticket_ref: null }));
    scope.members = data.nodes.map((node, i) =>
      member(node.id, {
        parent_id: i === 0 ? null : `n${i - 1}`,
        measure: i === count - 1 ? 'leaf' : 'group',
        observation: i === count - 1 ? { value: 50, observed_at: at, source: 'Synthetic' } : null,
      }),
    );
    const valid = validateScopedProgram(data, 'PAY');
    expect(scopedProgress(current(valid)).get('n0')?.value).toBe(50);
  });
});
