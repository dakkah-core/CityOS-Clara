import { describe, expect, it, vi } from 'vitest';
import { fail } from '../../../library/errors.js';
import { ticketCreate } from '../../../library/ops/tickets.js';
import { PERSON, testBoard } from '../../helpers/board.js';

describe('post-commit recovery boundaries', () => {
  it('reports a saved board when undo and a follow-up hook fail without retrying', async () => {
    const board = testBoard();
    const commit = vi.spyOn(board.storage, 'commit');
    const notify = vi.fn();
    board.session.committed = notify;
    const localSet = vi
      .spyOn(board.local, 'set')
      .mockRejectedValue(fail('CONFLICT', 'local failure', ''));
    const operation = {
      ...ticketCreate,
      run: async (...args: Parameters<typeof ticketCreate.run>) => {
        const result = await ticketCreate.run(...args);
        args[0].afterCommit(async () => {
          throw fail('CONFLICT', 'hook failure', '');
        });
        return result;
      },
    };
    const result = await board.run(operation, PERSON, { title: 'Saved once' });
    expect(result.changed).toBe(true);
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining('undo record'),
        expect.stringContaining('follow-up bookkeeping'),
      ]),
    );
    expect(commit).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
    expect((await board.ticket(result.value.ticket.id)).title).toBe('Saved once');
    expect((await board.events()).filter((event) => event.kind === 'created')).toHaveLength(1);
    localSet.mockRestore();
  });

  it('does not retry an ambiguous non-conflict commit failure; readback can reveal a saved write', async () => {
    const board = testBoard();
    const commit = board.storage.commit.bind(board.storage);
    const spy = vi.spyOn(board.storage, 'commit').mockImplementation(async (...args) => {
      await commit(...args);
      throw new Error('lost response');
    });
    await expect(board.run(ticketCreate, PERSON, { title: 'Read back' })).rejects.toMatchObject({
      code: 'STORAGE_ERROR',
      hint: expect.stringContaining('Read back the board version and activity'),
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect((await board.events()).filter((event) => event.kind === 'created')).toHaveLength(1);
    expect([...(await board.board()).tickets.values()].map((ticket) => ticket.title)).toEqual([
      'Read back',
    ]);
  });
});
