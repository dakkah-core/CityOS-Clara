import { describe, expect, it } from 'vitest';
import {
  proposeBoardIdentity,
  resolveBoardCandidate,
} from '../../../library/program/board-identity-candidate.js';
import { byteHash } from '../../../library/program/exchange-json.js';

const a = '11111111-1111-4111-8111-111111111111';
const b = '22222222-2222-4222-8222-222222222222';
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
function proposal(config: unknown, action: 'initialize' | 'fork', new_id: string) {
  const config_bytes = bytes(config);
  const observed = {
    config_tag: 'tag1',
    board_version: 'v1',
    config_sha256: byteHash(config_bytes),
  };
  return proposeBoardIdentity({ config_bytes, observed, expected: observed, action, new_id });
}
describe('isolated board identity candidate', () => {
  it('initializes idempotently and forks only with a distinct ID and bound preimage', () => {
    const config = { key: 'GEN', name: 'Synthetic', extension: { preserved: true } };
    const init = proposal(config, 'initialize', a);
    expect(config).not.toHaveProperty('board_id');
    expect(init).toMatchObject({ config: { ...config, board_id: a }, changed: true });
    expect(proposal(init.config, 'initialize', a).changed).toBe(false);
    expect(() => proposal(init.config, 'initialize', b)).toThrow();
    expect(proposal(init.config, 'fork', b)).toMatchObject({
      previous_id: a,
      config: { ...config, board_id: b },
      reference_remap: { state: 'review_required' },
    });
    expect(() => proposal(init.config, 'fork', a)).toThrow();
    const config_bytes = bytes(config);
    const observed = {
      config_tag: 'tag1',
      board_version: 'v1',
      config_sha256: byteHash(config_bytes),
    };
    expect(() =>
      proposeBoardIdentity({
        config_bytes: bytes({ ...config, key: 'OTHER' }),
        observed,
        expected: observed,
        action: 'initialize',
        new_id: a,
      }),
    ).toThrow();
    expect(() =>
      proposeBoardIdentity({
        config_bytes,
        observed,
        expected: { ...observed, config_tag: 'stale' },
        action: 'initialize',
        new_id: a,
      }),
    ).toThrow();
  });
  it('requires separate locator authorization and refuses ambiguous or divergent replicas', () => {
    const entries = [
      { locator: 'one', board_id: a, revision: 'r1', config_tag: 'c1' },
      { locator: 'two', board_id: a, revision: 'r1', config_tag: 'c1' },
      { locator: 'unbound', board_id: null, revision: 'r1', config_tag: 'c1' },
    ];
    expect(resolveBoardCandidate(entries, new Set(['one']), a)).toMatchObject({
      state: 'resolved',
      locator: 'one',
    });
    expect(resolveBoardCandidate(entries, new Set(['one']), a, 'two')).toEqual({ state: 'denied' });
    expect(resolveBoardCandidate(entries, new Set(['unbound']), a)).toEqual({
      state: 'unresolved',
      unbound: true,
    });
    expect(resolveBoardCandidate(entries, new Set(['one', 'two']), a)).toEqual({
      state: 'ambiguous',
    });
    const divergent = entries.map((entry) =>
      entry.locator === 'two' ? { ...entry, revision: 'r2' } : entry,
    );
    expect(resolveBoardCandidate(divergent, new Set(['one', 'two']), a)).toEqual({
      state: 'replica_conflict',
    });
    expect(
      resolveBoardCandidate(
        [...entries, { locator: 'one', board_id: b, revision: 'r1', config_tag: 'c1' }],
        new Set(['one']),
        a,
      ),
    ).toEqual({ state: 'registry_conflict' });
    expect(
      resolveBoardCandidate(
        [...entries, { locator: 'one', board_id: a, revision: 'old', config_tag: 'c1' }],
        new Set(['one']),
        a,
      ),
    ).toEqual({ state: 'registry_conflict' });
    expect(
      resolveBoardCandidate(
        [...entries, { locator: 'one', board_id: a, revision: 'r1', config_tag: 'stale' }],
        new Set(['one']),
        a,
      ),
    ).toEqual({ state: 'registry_conflict' });
  });
});
