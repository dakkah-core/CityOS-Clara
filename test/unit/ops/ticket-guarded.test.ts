import { describe, expect, it } from 'vitest';
import { archivePath, ticketPath } from '../../../library/format/paths.js';
import { configSet } from '../../../library/ops/project.js';
import { ticketEditGuarded } from '../../../library/ops/ticket-guarded.js';
import { ticketArchive, ticketUpdate } from '../../../library/ops/tickets.js';
import { PERSON, testBoard } from '../../helpers/board.js';

async function tag(board: ReturnType<typeof testBoard>, id: string): Promise<string> {
  const file = await board.storage.read(ticketPath(id));
  if (file === null) throw new Error('Missing fixture ticket');
  return file.tag;
}

describe('guarded ticket edits', () => {
  it('retains automatic assignment, approval and derived epic changes', async () => {
    const board = testBoard();
    await board.run(configSet, PERSON, { key: 'automations.epic_auto_done', value: true });
    const epic = await board.create('Epic', { type: 'epic' });
    const id = await board.create('Child', { epic });
    const move = async (to: 'in_progress' | 'in_review' | 'done') =>
      board.run(ticketEditGuarded, PERSON, {
        board_key: 'GEN',
        id,
        expected_tag: await tag(board, id),
        change: { kind: 'status', to },
      });
    const started = await move('in_progress');
    expect(started.value.ticket.assignee).toBe(PERSON);
    await move('in_review');
    const completed = await move('done');
    expect(completed.events.map((event) => event.kind)).toContain('approved');
    expect((await board.ticket(epic)).status).toBe('done');
    expect(completed.events).toEqual(
      expect.arrayContaining([expect.objectContaining({ ticket: epic, kind: 'moved' })]),
    );
    const before = board.storage.snapshot();
    expect(
      (
        await board.refuse(ticketEditGuarded, PERSON, {
          board_key: 'GEN',
          id: epic,
          expected_tag: await tag(board, epic),
          change: { kind: 'assignee', assignee: 'someone' },
        })
      ).code,
    ).toBe('CLAIM_EPIC');
    expect(board.storage.snapshot()).toEqual(before);
  });
  it('uses the existing title, status and assignment policies and records events', async () => {
    const board = testBoard();
    const id = await board.create('Original');
    const other = await board.create('Unrelated');
    const otherBefore = await board.storage.read(ticketPath(other));
    const base = { board_key: 'GEN', id };
    const title = await board.run(ticketEditGuarded, PERSON, {
      ...base,
      expected_tag: await tag(board, id),
      change: { kind: 'title', title: 'Revised' },
    });
    expect(title.value.ticket.title).toBe('Revised');
    expect(title.events.map((event) => event.kind)).toContain('updated');
    const assigned = await board.run(ticketEditGuarded, PERSON, {
      ...base,
      expected_tag: await tag(board, id),
      change: { kind: 'assignee', assignee: 'someone' },
    });
    expect(assigned.value.ticket.assignee).toBe('someone');
    expect(assigned.events.map((event) => event.kind)).toContain('assigned');
    const moved = await board.run(ticketEditGuarded, PERSON, {
      ...base,
      expected_tag: await tag(board, id),
      change: { kind: 'status', to: 'in_progress' },
    });
    expect(moved.value.ticket.status).toBe('in_progress');
    expect(moved.events.map((event) => event.kind)).toContain('moved');
    const cleared = await board.run(ticketEditGuarded, PERSON, {
      ...base,
      expected_tag: await tag(board, id),
      change: { kind: 'assignee', assignee: null },
    });
    expect(cleared.value.ticket.assignee).toBeUndefined();
    expect(await board.storage.read(ticketPath(other))).toEqual(otherBefore);
  });

  it('refuses stale tags even for no-ops, wrong boards, agents and archived tickets', async () => {
    const board = testBoard();
    const id = await board.create('Original');
    const old = await tag(board, id);
    await board.run(ticketUpdate, PERSON, { id, title: 'New title' });
    const input = {
      board_key: 'GEN',
      id,
      expected_tag: old,
      change: { kind: 'title', title: 'New title' },
    };
    const before = board.storage.snapshot();
    expect((await board.refuse(ticketEditGuarded, PERSON, input)).code).toBe('STALE_EDIT');
    expect((await board.refuse(ticketEditGuarded, 'agent:test', input)).code).toBe('PERSON_ONLY');
    expect(
      (await board.refuse(ticketEditGuarded, PERSON, { ...input, board_key: 'OTHER' })).code,
    ).toBe('STALE_EDIT');
    expect(board.storage.snapshot()).toEqual(before);
    const liveTag = await tag(board, id);
    await board.run(ticketArchive, PERSON, { id });
    expect(
      (await board.refuse(ticketEditGuarded, PERSON, { ...input, expected_tag: liveTag })).code,
    ).toBe('STALE_EDIT');
    expect(await board.storage.read(archivePath(id))).not.toBeNull();
  });

  it('keeps the original tag across a competing commit and never rebases the edit', async () => {
    const board = testBoard();
    const id = await board.create('Original');
    const expected_tag = await tag(board, id);
    const commit = board.storage.commit.bind(board.storage);
    let injected = false;
    board.storage.commit = async (changes, message, version) => {
      if (!injected) {
        injected = true;
        const file = await board.storage.read(ticketPath(id));
        if (file === null) throw new Error('Missing ticket');
        await commit(
          [
            {
              type: 'write',
              path: file.path,
              content: file.content.replace('Original', 'Winner'),
              ifTag: file.tag,
            },
          ],
          'competing edit',
        );
      }
      return commit(changes, message, version);
    };
    const error = await board.refuse(ticketEditGuarded, PERSON, {
      board_key: 'GEN',
      id,
      expected_tag,
      change: { kind: 'title', title: 'Stale edit' },
    });
    expect(error.code).toBe('STALE_EDIT');
    expect(injected).toBe(true);
    expect((await board.storage.read(ticketPath(id)))?.content).toContain('Winner');
  });

  it('rejects ambiguous live/archive files and malformed records without writing', async () => {
    const board = testBoard();
    const id = await board.create('Original');
    const expected_tag = await tag(board, id);
    await board.storage.commit(
      [{ type: 'write', path: archivePath(id), content: 'broken' }],
      'duplicate fixture',
    );
    const before = board.storage.snapshot();
    expect(
      (
        await board.refuse(ticketEditGuarded, PERSON, {
          board_key: 'GEN',
          id,
          expected_tag,
          change: { kind: 'title', title: 'No' },
        })
      ).code,
    ).toBe('STALE_EDIT');
    expect(board.storage.snapshot()).toEqual(before);
  });
});
