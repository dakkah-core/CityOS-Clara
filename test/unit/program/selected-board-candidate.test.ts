import { describe, expect, it } from 'vitest';
import {
  type CandidateBoardSnapshot,
  projectSelectedTicketCandidate,
} from '../../../library/program/selected-board-candidate.js';

const a = '11111111-1111-4111-8111-111111111111';
const b = '22222222-2222-4222-8222-222222222222';
function snapshot(locator: string, board_id: string, title: string): CandidateBoardSnapshot {
  const initial = {
    version: 'v1',
    config_tag: 'c1',
    live: { 'tickets/GEN-1.md': 't1' },
    archive: {},
  };
  return {
    locator,
    board_id,
    revision: 'v1',
    key: 'GEN',
    observed_at: '2026-12-15T00:00:00Z',
    initial,
    final: structuredClone(initial),
    live_complete: true,
    archive_complete: true,
    files: [
      { path: 'tickets/GEN-1.md', read_tag: 't1', ticket: { id: 'GEN-1', title, status: 'todo' } },
    ],
  };
}
const registry = [
  { locator: 'a', board_id: a, revision: 'v1', config_tag: 'c1' },
  { locator: 'b', board_id: b, revision: 'v1', config_tag: 'c1' },
];
const input = () => ({
  registry,
  allowed: new Set(['a', 'b']),
  snapshots: [snapshot('a', a, 'First'), snapshot('b', b, 'Second')],
  board_id: a,
  ticket_id: '1',
});

describe('explicit selected-board candidate join', () => {
  it('normalizes a ticket reference only against the selected board key', () => {
    const data = input();
    const board = data.snapshots[1];
    if (board === undefined) throw new Error('Missing fixture');
    board.key = 'PAY';
    board.initial.live = { 'tickets/PAY-1.md': 'p1' };
    board.final = structuredClone(board.initial);
    board.files = [
      {
        path: 'tickets/PAY-1.md',
        read_tag: 'p1',
        ticket: { id: 'PAY-1', title: 'Payments', status: 'todo' },
      },
    ];
    expect(projectSelectedTicketCandidate({ ...data, board_id: b })).toMatchObject({
      state: 'resolved',
      ticket_id: 'PAY-1',
    });
    expect(projectSelectedTicketCandidate({ ...data, board_id: b, ticket_id: 'GEN-1' })).toEqual({
      state: 'invalid_ticket_id',
    });
  });

  it('keeps identical project keys and ticket IDs distinct by authorized board identity', () => {
    const data = input();
    expect(projectSelectedTicketCandidate(data)).toMatchObject({
      state: 'resolved',
      board_id: a,
      ticket_id: 'GEN-1',
      ticket: { title: 'First' },
    });
    expect(projectSelectedTicketCandidate({ ...data, board_id: b })).toMatchObject({
      state: 'resolved',
      board_id: b,
      ticket: { title: 'Second' },
    });
    expect(projectSelectedTicketCandidate({ ...data, ticket_id: 'OTHER-1' })).toEqual({
      state: 'invalid_ticket_id',
    });
    expect(
      projectSelectedTicketCandidate({ ...data, allowed: new Set(['b']), locator: 'a' }),
    ).toEqual({ state: 'denied' });
  });

  it('requires explicit replica selection and refuses divergent or unbound observations', () => {
    const data = input();
    const replicas = [
      ...registry,
      { locator: 'clone', board_id: a, revision: 'v2', config_tag: 'c2' },
    ];
    const allowed = new Set(['a', 'b', 'clone']);
    expect(projectSelectedTicketCandidate({ ...data, registry: replicas, allowed })).toEqual({
      state: 'replica_conflict',
    });
    expect(
      projectSelectedTicketCandidate({ ...data, registry: replicas, allowed, locator: 'a' }),
    ).toMatchObject({ state: 'resolved', board_id: a });
    expect(
      projectSelectedTicketCandidate({
        ...data,
        registry: [{ locator: 'a', board_id: null, revision: 'v1', config_tag: 'c1' }],
      }),
    ).toEqual({ state: 'unresolved', unbound: true });
    expect(
      projectSelectedTicketCandidate({ ...data, snapshots: [snapshot('a', b, 'Wrong')] }),
    ).toEqual({ state: 'unavailable' });
    expect(
      projectSelectedTicketCandidate({
        ...data,
        registry: [{ locator: 'a', board_id: a, revision: 'v1', config_tag: 'older-config' }],
      }),
    ).toEqual({ state: 'changed' });
  });

  it('distinguishes archived, missing, duplicate, incomplete and changed inventories', () => {
    const data = input();
    const board = data.snapshots[0];
    if (board === undefined) throw new Error('Missing fixture');
    const read = () => projectSelectedTicketCandidate(data);
    expect(projectSelectedTicketCandidate({ ...data, ticket_id: '2' })).toMatchObject({
      state: 'missing',
      ticket_id: 'GEN-2',
    });
    board.initial.archive['archive/GEN-1.md'] = 'a1';
    board.final = structuredClone(board.initial);
    board.files = [
      ...board.files,
      {
        path: 'archive/GEN-1.md',
        read_tag: 'a1',
        ticket: { id: 'GEN-1', title: 'Old', status: 'done' },
      },
    ];
    expect(read()).toEqual({ state: 'ambiguous_ticket' });
    delete board.initial.live['tickets/GEN-1.md'];
    board.final = structuredClone(board.initial);
    board.files = board.files.slice(1);
    expect(read()).toMatchObject({ state: 'resolved', archived: true, ticket: { title: 'Old' } });
    board.archive_complete = false;
    expect(read()).toEqual({ state: 'incomplete' });
    board.archive_complete = true;
    board.final.config_tag = 'changed';
    expect(read()).toEqual({ state: 'changed' });
    board.final = structuredClone(board.initial);
    board.files = [{ path: 'archive/GEN-1.md', read_tag: 'wrong', ticket: null }];
    expect(read()).toEqual({ state: 'unavailable' });
    board.files = [{ path: 'archive/GEN-1.md', read_tag: 'a1', ticket: null }];
    expect(read()).toEqual({ state: 'parse_error' });
    expect(projectSelectedTicketCandidate({ ...data, ticket_id: '2' })).toEqual({
      state: 'unavailable',
    });
  });
});
