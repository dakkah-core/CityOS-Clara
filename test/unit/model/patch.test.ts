import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  applyPatch,
  type BoardValue,
  compareCards,
  diffBoards,
  isEmptyPatch,
} from '../../../library/model/patch.js';
import { boardGet, type Card } from '../../../library/ops/board.js';
import { sprintCreate } from '../../../library/ops/sprints.js';
import { PERSON, testBoard } from '../../helpers/board.js';

/** A real board's cards and parts, for the properties to reshuffle. */
async function sample(): Promise<BoardValue> {
  const board = testBoard();
  for (const title of ['Store tokens', 'Send links', 'Expire links', 'Rate limit', 'Audit log']) {
    await board.create(title);
  }
  await board.run(sprintCreate, PERSON, { name: 'Sign-in', goal: 'Links' });
  return (await board.run(boardGet, PERSON)).value;
}

/** A board made of some of the sample's cards, each perhaps changed, in board order. */
function boardFrom(base: BoardValue, version: string) {
  return fc
    .tuple(
      fc.subarray(base.tickets),
      fc.array(
        fc.record({ title: fc.string({ minLength: 1 }), rank: fc.constantFrom('a', 'm', 'z') }),
      ),
      fc.boolean(),
    )
    .map(([cards, edits, sprints]): BoardValue => {
      const tickets: Card[] = cards.map((card, index) => ({ ...card, ...(edits[index] ?? {}) }));
      return {
        ...base,
        version,
        tickets: tickets.sort(compareCards),
        sprints: sprints ? base.sprints : [],
      };
    });
}

describe('a patch', () => {
  it('takes any board to any other: applying it gives exactly the board it came from', async () => {
    const base = await sample();
    fc.assert(
      fc.property(boardFrom(base, 'v1'), boardFrom(base, 'v2'), (before, after) => {
        expect(applyPatch(before, diffBoards(before, after))).toEqual(after);
      }),
    );
  });

  it('carries only what changed', async () => {
    const base = await sample();
    const [first, ...rest] = base.tickets as [Card, ...Card[]];
    const after: BoardValue = {
      ...base,
      version: 'v9',
      tickets: [{ ...first, title: 'Store hashed tokens' }, ...rest.slice(1)],
    };
    const patch = diffBoards(base, after);
    expect(patch.tickets.map((card) => card.title)).toEqual(['Store hashed tokens']);
    expect(patch.removed).toEqual([rest[0]?.id]);
    expect(patch).not.toHaveProperty('sprints');
    expect(patch).not.toHaveProperty('config');
  });

  it('is empty when nothing changed, and not when only events arrived', async () => {
    const base = await sample();
    expect(isEmptyPatch(diffBoards(base, base))).toBe(true);
    expect(isEmptyPatch(diffBoards(base, { ...base, version: 'v9' }))).toBe(false);
    const event = { v: 1, kind: 'created', actor: PERSON, at: '2026-11-17T00:00:00.000Z' };
    expect(isEmptyPatch(diffBoards(base, base, [event as never]))).toBe(false);
  });

  it('refuses a board of another version, so a page that missed a change starts again', async () => {
    const base = await sample();
    const patch = diffBoards({ ...base, version: 'v0' }, { ...base, version: 'v2' });
    expect(applyPatch(base, patch)).toBeUndefined();
  });

  it('sends every card to a page that has none yet', async () => {
    const base = await sample();
    const patch = diffBoards(undefined, base);
    expect(patch.from).toBe('');
    expect(patch.tickets).toHaveLength(base.tickets.length);
    expect(patch.sprints).toEqual(base.sprints);
  });
});
