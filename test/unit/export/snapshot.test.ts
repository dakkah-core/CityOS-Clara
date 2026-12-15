/**
 * The static board answers from its snapshot what the server answers from the board (D12,
 * D-132). A filter, a ticket's timeline, the activity log and the board at a past moment are
 * worked out in the page, by the same library code, and must come out the same as the
 * operations'. Every other reading is the one the operation gave when the snapshot was taken,
 * and every reading the web app asks for is there.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import {
  answerKey,
  INSIGHT_WINDOWS,
  PROGRAM_LINK_SNAPSHOT_BYTE_LIMIT,
  SNAPSHOT_FORMAT,
  type Snapshot,
  takeSnapshot,
} from '../../../library/export/snapshot.js';
import { snapshotJson } from '../../../library/export/static.js';
import { serializeConfig } from '../../../library/format/config.js';
import { activityList, activityUndo } from '../../../library/ops/activity.js';
import { execute } from '../../../library/ops/engine.js';
import { boardAt } from '../../../library/ops/insights.js';
import { knowledgePropose } from '../../../library/ops/knowledge.js';
import { type AnyOperation, findOperation } from '../../../library/ops/registry.js';
import { sprintCreate, sprintStart } from '../../../library/ops/sprints.js';
import {
  ticketArchive,
  ticketAssign,
  ticketList,
  ticketUpdate,
} from '../../../library/ops/tickets.js';
import {
  ticketApprove,
  ticketBlock,
  ticketClaim,
  ticketComplete,
} from '../../../library/ops/workflow.js';
import { readSnapshot, snapshotClient, unreadableClient } from '../../../web/client/snapshot.js';
import { CallError, type ClaraClient, type Connection } from '../../../web/client/types.js';
import { WINDOWS } from '../../../web/views/insights/facts.js';
import { AGENT, OTHER_AGENT, PERSON, type TestBoard, testBoard } from '../../helpers/board.js';
import { makeConfig } from '../../helpers/factory.js';

/** Someone reading a public board holds nothing on it, as the page's reader holds nothing. */
const READER = 'reader';

interface Week {
  board: TestBoard;
  snapshot: Snapshot;
  client: ClaraClient;
  ids: Record<'epic' | 'parse' | 'map' | 'retry' | 'docs' | 'old', string>;
}

const syntheticTicketSourceReceipt = `sha256:${'a'.repeat(64)}`;

function ticketDetailBatch(ids: readonly string[], receipt = syntheticTicketSourceReceipt) {
  return {
    board_key: 'PAY',
    board_version: 'v1',
    ticket_source_receipt: receipt,
    entries: ids.map((ticket_id) => ({ ticket_id, value: { ticket: { id: ticket_id } } })),
  };
}

/** A week on a small board: work done, work blocked, a sprint, an epic, an archive, an undo. */
async function week(): Promise<Week> {
  const board = testBoard();
  board.env.set('2026-11-09T09:00:00Z');
  const later = (hours: number) => board.env.advance(hours * 3_600_000);
  const epic = await board.create('Import bank statements', { type: 'epic' });
  const parse = await board.create('Parse OFX files', { epic, points: 3, labels: ['import'] });
  const map = await board.create('Map columns of a CSV export', {
    epic,
    points: 5,
    depends_on: [parse],
    labels: ['import', 'csv'],
  });
  const retry = await board.create('Retry a failed upload', { priority: 'p1' });
  const docs = await board.create('Write the import guide', { status: 'backlog' });
  const old = await board.create('Drop the old uploader');
  await board.run(sprintCreate, PERSON, {
    name: 'Imports',
    start: '2026-11-09',
    end: '2026-11-20',
  });
  await board.run(ticketUpdate, PERSON, { id: parse, sprint: 'S1' });
  await board.run(ticketUpdate, PERSON, { id: map, sprint: 'S1' });
  await board.run(sprintStart, PERSON, { id: 'S1' });
  later(3);
  await board.run(ticketClaim, AGENT, { id: parse });
  later(20);
  await board.run(ticketComplete, AGENT, { id: parse, summary: 'OFX 1 and 2 both parse.' });
  await board.run(ticketApprove, PERSON, { id: parse });
  later(24);
  await board.run(ticketClaim, OTHER_AGENT, { id: map });
  await board.run(ticketBlock, OTHER_AGENT, {
    id: map,
    reason: 'Column names differ by bank',
    question: 'Ask each bank for a sample, or guess from the headers?',
  });
  await board.run(ticketAssign, PERSON, { id: retry, assignee: PERSON });
  later(30);
  await board.run(ticketArchive, PERSON, { id: old });
  // Undone, so the log holds an event the board no longer shows.
  await board.run(ticketUpdate, PERSON, { id: retry, title: 'Retry uploads forever' });
  await board.run(activityUndo, PERSON, {});
  await board.run(knowledgePropose, AGENT, {
    kind: 'playbook',
    title: 'Adding a bank',
    body: 'Start from a real statement, never a made-up one.',
  });
  later(5);

  const ask = async (name: string, input: Record<string, unknown>) =>
    (await execute(findOperation(name) as AnyOperation, board.session, PERSON, input)).value;
  const snapshot = await takeSnapshot(ask, {
    at: board.env.clock.now().toISOString(),
    commit: 'a'.repeat(40),
    clara: '0.7.0',
    events: await board.events(),
  });
  return {
    board,
    snapshot,
    client: snapshotClient(snapshot),
    ids: { epic, parse, map, retry, docs, old },
  };
}

describe('the static board', () => {
  let w: Week;
  beforeAll(async () => {
    w = await week();
  });

  it('does not include saved Program view definitions in a static snapshot', async () => {
    const board = testBoard();
    const marker = 'private-program-view-query-marker';
    await board.storage.commit(
      [
        {
          type: 'write',
          path: 'program/views/private.json',
          content: JSON.stringify({ v: 1, name: 'private', query: marker }),
        },
      ],
      'Program view static-export fixture',
    );
    const ask = async (name: string, input: Record<string, unknown>) => {
      const operation = findOperation(name);
      if (operation === undefined) throw new Error(`unknown operation ${name}`);
      return (await execute(operation as AnyOperation, board.session, PERSON, input)).value;
    };
    const snapshot = await takeSnapshot(ask, {
      at: board.env.clock.now().toISOString(),
      clara: 'test',
      events: await board.events(),
    });
    const staticClient = snapshotClient(snapshot);
    expect(staticClient.assistantStatus).toBeUndefined();
    expect(staticClient.saveAssistantPreference).toBeUndefined();
    expect(staticClient.assistantProgram).toBeUndefined();
    expect(JSON.stringify(snapshot)).not.toContain(marker);
    expect(snapshotJson(snapshot)).not.toContain(marker);
    expect((snapshot.board as { views: unknown[] }).views).toEqual([]);
  });

  /** What the server answers, asked as someone who holds nothing on the board. */
  async function server(op: AnyOperation, input: Record<string, unknown>) {
    const { value, warnings } = await execute(op, w.board.session, READER, input);
    return { value, warnings };
  }

  async function page(name: string, input: Record<string, unknown>) {
    const { value, warnings } = await w.client.call(name, input);
    return { value, warnings };
  }

  it('asks the insights for the windows the page offers', () => {
    expect([...INSIGHT_WINDOWS]).toEqual([...WINDOWS]);
  });

  it('filters the board as the server does', async () => {
    const { epic } = w.ids;
    for (const query of [
      '',
      'is:open',
      'is:ready',
      'is:blocked',
      'is:mine',
      'is:stale',
      'status:todo',
      'label:import -label:csv',
      `epic:${epic}`,
      'sprint:active',
      'priority:p1',
      'assignee:sherwin',
      'bank',
      'sort:priority',
    ]) {
      for (const archived of [false, true]) {
        const input = { query, archived };
        expect(await page('ticket.list', input), `${query} ${archived}`).toEqual(
          await server(ticketList, input),
        );
      }
    }
  });

  it('refuses a filter it cannot read, as the server does', async () => {
    const refusal = await w.client.call('ticket.list', { query: 'status:' }).catch((e) => e);
    expect(refusal).toBeInstanceOf(CallError);
    const said = await execute(ticketList, w.board.session, READER, { query: 'status:' }).catch(
      (e) => e,
    );
    expect(refusal.code).toBe(said.code);
    expect(refusal.message).toBe(said.message);
  });

  it("gives the activity log and each ticket's timeline as the server does", async () => {
    const { parse, map, old } = w.ids;
    const inputs: Record<string, unknown>[] = [
      { limit: 100 },
      { limit: 3 },
      { limit: 1000 },
      { ticket: parse, limit: 200 },
      { ticket: map.toLowerCase(), limit: 200 },
      { ticket: old, limit: 200 },
      { actor: AGENT, limit: 100 },
      { actor: PERSON, ticket: map, limit: 2 },
    ];
    for (const input of inputs) {
      expect(await page('activity.list', input), JSON.stringify(input)).toEqual(
        await server(activityList, input),
      );
    }
  });

  it('replays the board at any moment as the server does', async () => {
    const first = w.snapshot.events[0]?.ts as string;
    const moments = [
      '2026-11-01',
      '2026-11-09',
      first,
      '2026-11-10T08:00:00Z',
      '2026-11-10T08:00:00+05:30',
      '2026-11-11',
      '2026-11-12T12:00:00Z',
      w.snapshot.at,
    ];
    for (const at of moments) {
      expect(await page('board.at', { at }), at).toEqual(await server(boardAt, { at }));
    }
    const refusal = await w.client.call('board.at', { at: 'last tuesday' }).catch((e) => e);
    expect(refusal).toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('holds every other reading the page asks for, as the operation gave it', async () => {
    const answers = w.snapshot.answers;
    const has = (name: string, input: Record<string, unknown> = {}) =>
      expect(answers[answerKey(name, input)], answerKey(name, input)).toHaveProperty('value');
    for (const id of Object.values(w.ids)) has('ticket.get', { id });
    for (const days of WINDOWS) {
      has('insights.flow', { days });
      has('insights.forecast', { history_days: days });
      has('insights.scorecard', { since: `${days}d` });
    }
    has('sprint.burndown', { id: 'S1' });
    has('insights.forecast', { sprint: 'S1' });
    has('insights.forecast', { query: `epic:${w.ids.epic}` });
    has('knowledge.list');
    has('knowledge.get', { kind: 'playbook', name: 'adding-a-bank' });
    has('knowledge.pages');

    const detail = await w.client.call('ticket.get', { id: w.ids.map });
    expect(detail.value).toEqual(
      (await server(findOperation('ticket.get') as AnyOperation, { id: w.ids.map })).value,
    );
    // Answered as of the board the snapshot holds, and never a change.
    expect(detail.version).toBe((w.snapshot.board as { version: string }).version);
    expect(detail.changed).toBe(false);
  });

  it('bisects an oversized ticket-detail batch without losing order or widening the response cap', async () => {
    const calls: string[][] = [];
    const ids = ['PAY-1', 'PAY-2'];
    const ask = async (name: string, input: Record<string, unknown>): Promise<unknown> => {
      if (name === 'board.get')
        return {
          version: 'v1',
          config: { key: 'PAY' },
          tickets: ids.map((id) => ({ id, type: 'task' })),
          sprints: [],
        };
      if (name === 'ticket.list') return { tickets: ids.map((id) => ({ id })) };
      if (name === 'ticket.get_many') {
        const requested = input.ticket_ids as string[];
        calls.push(requested);
        return {
          board_key: 'PAY',
          board_version: 'v1',
          ticket_source_receipt: syntheticTicketSourceReceipt,
          entries: requested.map((ticket_id) =>
            requested.length > 1
              ? {
                  ticket_id,
                  error: {
                    code: 'LIMIT_EXCEEDED',
                    message: 'bounded test response',
                    hint: 'split the batch',
                  },
                }
              : { ticket_id, value: { ticket: { id: ticket_id } } },
          ),
        };
      }
      if (name === 'program.links_for_tickets') {
        return {
          board_key: 'PAY',
          board_version: 'v1',
          config_file_tag: 'config-tag',
          ticket_source_receipt: syntheticTicketSourceReceipt,
          portfolio_file_tag: null,
          observed_at: '2026-12-15T00:00:00Z',
          entries: (input.ticket_ids as string[]).map((ticket_id) => ({
            ticket_id,
            answer: { kind: 'value', value: { ticket_id, exists: false } },
          })),
        };
      }
      if (name === 'knowledge.list') return { notes: [] };
      if (name === 'knowledge.pages') return { pages: [] };
      return {};
    };

    const snapshot = await takeSnapshot(ask, {
      at: '2026-12-15T00:00:00Z',
      clara: 'test',
      events: [],
    });

    expect(calls).toEqual([['PAY-1', 'PAY-2'], ['PAY-1'], ['PAY-2']]);
    for (const id of ids) {
      expect(snapshot.answers[answerKey('ticket.get', { id })]).toEqual({
        value: { ticket: { id } },
      });
    }
  });

  it('invalidates ticket and Program answers when split chunks have different source receipts', async () => {
    const ids = ['PAY-1', 'PAY-2'];
    const ask = async (name: string, input: Record<string, unknown>): Promise<unknown> => {
      if (name === 'board.get')
        return {
          version: 'v1',
          config: { key: 'PAY' },
          tickets: ids.map((id) => ({ id, type: 'task' })),
          sprints: [],
        };
      if (name === 'ticket.list') return { tickets: ids.map((id) => ({ id })) };
      if (name === 'ticket.get_many') {
        const requested = input.ticket_ids as string[];
        const receipt = requested[0] === 'PAY-2' ? 'sha256:changed' : syntheticTicketSourceReceipt;
        return {
          board_key: 'PAY',
          board_version: 'v1',
          ticket_source_receipt: receipt,
          entries: requested.map((ticket_id) =>
            requested.length > 1
              ? {
                  ticket_id,
                  error: { code: 'LIMIT_EXCEEDED', message: 'split', hint: 'split' },
                }
              : { ticket_id, value: { ticket: { id: ticket_id } } },
          ),
        };
      }
      if (name === 'program.links_for_tickets') {
        return {
          board_key: 'PAY',
          board_version: 'v1',
          config_file_tag: 'config-tag',
          ticket_source_receipt: syntheticTicketSourceReceipt,
          portfolio_file_tag: 'portfolio-tag',
          observed_at: '2026-12-15T00:00:00Z',
          entries: (input.ticket_ids as string[]).map((ticket_id) => ({
            ticket_id,
            answer: { kind: 'value', value: { ticket_id, exists: true } },
          })),
        };
      }
      if (name === 'knowledge.list') return { notes: [] };
      if (name === 'knowledge.pages') return { pages: [] };
      return {};
    };

    const snapshot = await takeSnapshot(ask, {
      at: '2026-12-15T00:00:00Z',
      clara: 'test',
      events: [],
    });

    for (const id of ids) {
      expect(snapshot.answers[answerKey('ticket.get', { id })]).toMatchObject({
        error: { code: 'CONFLICT' },
      });
      expect(snapshot.answers[answerKey('program.links_for_ticket', { id })]).toMatchObject({
        error: { code: 'CONFLICT' },
      });
    }
  });

  it('keys an answer by what was asked, however the question was built', () => {
    expect(answerKey('insights.forecast', { sprint: 'S1', query: undefined })).toBe(
      answerKey('insights.forecast', { sprint: 'S1' }),
    );
    expect(answerKey('knowledge.get', { name: 'a', kind: 'playbook' })).toBe(
      answerKey('knowledge.get', { kind: 'playbook', name: 'a' }),
    );
    expect(answerKey('knowledge.list')).toBe('knowledge.list {}');
  });

  it('captures a Program link answer for every ticket and never writes either source', () => {
    const answers = w.snapshot.answers;
    for (const id of Object.values(w.ids)) {
      expect(answers[answerKey('program.links_for_ticket', { id })]).toHaveProperty('value');
    }
    expect(
      w.snapshot.answers[answerKey('program.links_for_ticket', { id: w.ids.old })],
    ).toMatchObject({
      value: { exists: false, items: [], total_matches: 0 },
    });
  });

  it('distinguishes an existing empty portfolio from a missing one', async () => {
    const board = testBoard(
      {},
      {
        files: {
          'config.json': serializeConfig(makeConfig()),
          'program/portfolio.json': JSON.stringify({
            version: 1,
            items: [],
            sources: [],
            relationships: [],
          }),
        },
      },
    );
    const id = await board.create('An item with no Program membership');
    const result = await board.run(
      findOperation('program.links_for_ticket') as AnyOperation,
      PERSON,
      {
        id,
      },
    );
    expect(result.value).toMatchObject({ exists: true, total_matches: 0, returned: 0, items: [] });
    expect(board.storage.snapshot()['program/portfolio.json']).toBe(
      JSON.stringify({ version: 1, items: [], sources: [], relationships: [] }),
    );
  });

  it('rejects ticket and Program batches newer than the initial board projection', async () => {
    const ids = ['PAY-1'];
    const ask = async (name: string, input: Record<string, unknown>): Promise<unknown> => {
      if (name === 'board.get')
        return {
          version: 'v1',
          config: { key: 'PAY' },
          tickets: [{ id: 'PAY-1', type: 'task' }],
          sprints: [],
        };
      if (name === 'ticket.list') return { tickets: ids.map((id) => ({ id })) };
      if (name === 'ticket.get_many')
        return {
          board_key: 'PAY',
          board_version: 'v2',
          ticket_source_receipt: 'sha256:new-board-receipt',
          entries: ids.map((ticket_id) => ({ ticket_id, value: { ticket: { id: ticket_id } } })),
        };
      if (name === 'program.links_for_tickets')
        return {
          board_key: 'PAY',
          board_version: 'v2',
          config_file_tag: 'config-v2',
          ticket_source_receipt: 'sha256:new-board-receipt',
          portfolio_file_tag: 'portfolio-v2',
          observed_at: '2026-12-15T00:00:00Z',
          entries: (input.ticket_ids as string[]).map((ticket_id) => ({
            ticket_id,
            answer: { kind: 'value', value: { ticket_id, exists: true } },
          })),
        };
      if (name === 'knowledge.list') return { notes: [] };
      if (name === 'knowledge.pages') return { pages: [] };
      return {};
    };

    const snapshot = await takeSnapshot(ask, {
      at: '2026-12-15T00:00:00Z',
      clara: 'test',
      events: [],
    });

    expect(snapshot.answers[answerKey('ticket.get', { id: 'PAY-1' })]).toMatchObject({
      error: { code: 'CONFLICT' },
    });
    expect(snapshot.answers[answerKey('program.links_for_ticket', { id: 'PAY-1' })]).toMatchObject({
      error: { code: 'CONFLICT' },
    });
  });

  it('marks Program answers explicitly when their aggregate snapshot budget is exceeded', async () => {
    const programCalls: string[][] = [];
    const ask = async (name: string, input: Record<string, unknown>): Promise<unknown> => {
      if (name === 'board.get')
        return {
          version: 'v1',
          config: { key: 'PAY' },
          tickets: [{ id: 'PAY-1', type: 'task' }],
          sprints: [],
        };
      if (name === 'ticket.list') return { tickets: [{ id: 'PAY-1' }, { id: 'PAY-2' }] };
      if (name === 'ticket.get_many') return ticketDetailBatch(input.ticket_ids as string[]);
      if (name === 'program.links_for_tickets') {
        const ids = input.ticket_ids as string[];
        programCalls.push(ids);
        return {
          board_version: 'v1',
          board_key: 'PAY',
          config_file_tag: 'c1',
          ticket_source_receipt: syntheticTicketSourceReceipt,
          portfolio_file_tag: 'p1',
          observed_at: '2026-12-14T00:00:00Z',
          entries: ids.map((ticket_id, index) => ({
            ticket_id,
            answer: {
              kind: 'value',
              value: {
                payload: index === 0 ? 'x'.repeat(PROGRAM_LINK_SNAPSHOT_BYTE_LIMIT) : 'small',
                board_key: 'PAY',
                board_version: 'v1',
                portfolio_file_tag: 'p1',
              },
            },
          })),
        };
      }
      if (name === 'knowledge.list') return { notes: [] };
      if (name === 'knowledge.pages') return { pages: [] };
      return {};
    };
    const snapshot = await takeSnapshot(ask, {
      at: '2026-12-14T00:00:00Z',
      clara: 'test',
      events: [],
    });
    for (const id of ['PAY-1', 'PAY-2']) {
      expect(snapshot.answers[answerKey('program.links_for_ticket', { id })]).toMatchObject({
        error: { code: 'LIMIT_EXCEEDED' },
      });
    }
    expect(programCalls).toEqual([['PAY-1', 'PAY-2']]);
  });

  it('records an explicit snapshot-level omitted count when per-ticket limit errors fill the budget', async () => {
    const tickets = Array.from({ length: 8_000 }, (_, index) => ({ id: `PAY-${index + 1}` }));
    let batchCalls = 0;
    const ask = async (name: string, input: Record<string, unknown>): Promise<unknown> => {
      if (name === 'board.get')
        return { version: 'v1', config: { key: 'PAY' }, tickets: [], sprints: [] };
      if (name === 'ticket.list') return { tickets };
      if (name === 'ticket.get_many') return ticketDetailBatch(input.ticket_ids as string[]);
      if (name === 'program.links_for_tickets') {
        batchCalls += 1;
        return {
          board_key: 'PAY',
          board_version: 'v1',
          config_file_tag: 'c1',
          ticket_source_receipt: syntheticTicketSourceReceipt,
          portfolio_file_tag: 'p1',
          observed_at: '2026-12-14T00:00:00Z',
          entries: (input.ticket_ids as string[]).map((ticket_id) => ({
            ticket_id,
            answer: {
              kind: 'error',
              error: {
                code: 'LIMIT_EXCEEDED',
                message: 'bounded fixture refusal',
                hint: 'bounded fixture refusal',
              },
            },
          })),
        };
      }
      if (name === 'knowledge.list') return { notes: [] };
      if (name === 'knowledge.pages') return { pages: [] };
      return {};
    };
    const snapshot = await takeSnapshot(ask, {
      at: '2026-12-14T00:00:00Z',
      clara: 'test',
      events: [],
    });
    expect(snapshot.programLinksTruncated).toMatchObject({ code: 'LIMIT_EXCEEDED' });
    expect(snapshot.programLinksTruncated?.omitted_tickets).toBeGreaterThan(0);
    expect(batchCalls).toBe(1);
    const programSection = Object.fromEntries(
      Object.entries(snapshot.answers).filter(([key]) =>
        key.startsWith('program.links_for_ticket '),
      ),
    );
    expect(
      new TextEncoder().encode(
        JSON.stringify({
          ...programSection,
          programLinksTruncated: snapshot.programLinksTruncated,
        }),
      ).byteLength,
    ).toBeLessThanOrEqual(PROGRAM_LINK_SNAPSHOT_BYTE_LIMIT);
  });

  it('refuses to combine successful Program answers observed in different batch revisions', async () => {
    const batchSizes: number[] = [];
    const ask = async (name: string, input: Record<string, unknown>): Promise<unknown> => {
      if (name === 'board.get')
        return {
          version: 'v1',
          config: { key: 'PAY' },
          tickets: [{ id: 'PAY-1', type: 'task' }],
          sprints: [],
        };
      if (name === 'ticket.list') {
        return { tickets: Array.from({ length: 201 }, (_, index) => ({ id: `PAY-${index + 1}` })) };
      }
      if (name === 'ticket.get_many') {
        const ids = input.ticket_ids as string[];
        const receipt = ids[0] === 'PAY-201' ? 'sha256:late' : syntheticTicketSourceReceipt;
        return ticketDetailBatch(ids, receipt);
      }
      if (name === 'program.links_for_tickets') {
        const ids = input.ticket_ids as string[];
        batchSizes.push(ids.length);
        const boardVersion = ids[0] === 'PAY-201' ? 'v2' : 'v1';
        return {
          board_key: 'PAY',
          board_version: boardVersion,
          config_file_tag: 'c1',
          ticket_source_receipt:
            boardVersion === 'v1' ? syntheticTicketSourceReceipt : 'sha256:late',
          portfolio_file_tag: 'p1',
          observed_at: '2026-12-14T00:00:00Z',
          entries: ids.map((ticket_id) => ({
            ticket_id,
            answer: {
              kind: 'value',
              value: {
                ticket_id,
                board_key: 'PAY',
                board_version: boardVersion,
                portfolio_file_tag: 'p1',
              },
            },
          })),
        };
      }
      if (name === 'knowledge.list') return { notes: [] };
      if (name === 'knowledge.pages') return { pages: [] };
      return {};
    };
    const snapshot = await takeSnapshot(ask, {
      at: '2026-12-14T00:00:00Z',
      clara: 'test',
      events: [],
    });
    for (const id of ['PAY-1', 'PAY-201']) {
      expect(snapshot.answers[answerKey('program.links_for_ticket', { id })]).toMatchObject({
        error: { code: 'CONFLICT' },
      });
      expect(snapshot.answers[answerKey('ticket.get', { id })]).toMatchObject({
        error: { code: 'CONFLICT' },
      });
    }
    expect(batchSizes).toEqual([200, 1]);
  });

  it('explains that a missing Program answer in an older snapshot is not a zero-link result', async () => {
    const snapshot: Snapshot = {
      ...w.snapshot,
      answers: Object.fromEntries(
        Object.entries(w.snapshot.answers).filter(
          ([key]) => !key.startsWith('program.links_for_ticket '),
        ),
      ),
    };
    const error = await snapshotClient(snapshot)
      .call('program.links_for_ticket', { id: w.ids.map })
      .catch((caught) => caught);
    expect(error).toMatchObject({
      code: 'NOT_FOUND',
      message: 'Program links were not included in this older static snapshot.',
    });
  });

  it('returns a typed limit refusal for a per-ticket answer omitted by the global budget', async () => {
    const id = w.ids.map;
    const snapshot: Snapshot = {
      ...w.snapshot,
      answers: Object.fromEntries(
        Object.entries(w.snapshot.answers).filter(
          ([key]) => key !== answerKey('program.links_for_ticket', { id }),
        ),
      ),
      programLinksTruncated: { code: 'LIMIT_EXCEEDED', omitted_tickets: 7 },
    };
    const error = await snapshotClient(snapshot)
      .call('program.links_for_ticket', { id })
      .catch((caught) => caught);
    expect(error).toMatchObject({
      code: 'LIMIT_EXCEEDED',
      message: 'Program links for this ticket were omitted from the static snapshot size budget.',
    });
  });

  it('says plainly when it does not hold an answer', async () => {
    const missing = await w.client.call('ticket.get', { id: 'GEN-999' }).catch((e) => e);
    expect(missing).toBeInstanceOf(CallError);
    expect(missing).toMatchObject({ code: 'NOT_FOUND', status: 404 });
    // Nothing here changes the board: a change is simply not something it holds.
    const change = await w.client.call('ticket.claim', { id: w.ids.retry }).catch((e) => e);
    expect(change).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('gives back a refusal the operation gave when the snapshot was taken', async () => {
    const snapshot: Snapshot = {
      ...w.snapshot,
      answers: {
        ...w.snapshot.answers,
        [answerKey('sprint.burndown', { id: 'S9' })]: {
          error: {
            code: 'NOT_FOUND',
            message: 'There is no sprint S9.',
            hint: 'See clara sprints.',
          },
        },
      },
    };
    const refusal = await snapshotClient(snapshot)
      .call('sprint.burndown', { id: 'S9' })
      .catch((e) => e);
    expect(refusal).toMatchObject({ code: 'NOT_FOUND', message: 'There is no sprint S9.' });
  });

  it('shows the board at once, as a snapshot, never live', () => {
    const seen: { boards: number; connection: Connection[] } = { boards: 0, connection: [] };
    w.client.follow({
      board: () => {
        seen.boards += 1;
      },
      patch: () => {
        throw new Error('A snapshot never changes.');
      },
      problem: () => {
        throw new Error('This snapshot is whole.');
      },
      connection: (state) => seen.connection.push(state),
    });
    expect(seen).toEqual({ boards: 1, connection: ['snapshot'] });
  });

  it('reads back exactly what the page was given', () => {
    const read = readSnapshot(snapshotJson(w.snapshot));
    expect(read).toEqual({ snapshot: JSON.parse(JSON.stringify(w.snapshot)) });
  });

  it('says why when the snapshot in a page cannot be read', () => {
    expect(readSnapshot('{"format":1,"at":')).toMatchObject({ problem: { code: 'PARSE_ERROR' } });
    expect(readSnapshot('null')).toMatchObject({ problem: { code: 'PARSE_ERROR' } });
    expect(readSnapshot(JSON.stringify({ format: SNAPSHOT_FORMAT + 1 }))).toMatchObject({
      problem: { code: 'UNSUPPORTED_VERSION' },
    });
    const problems: string[] = [];
    unreadableClient({ code: 'PARSE_ERROR', message: 'Cut short.', hint: 'Export again.' }).follow({
      board: () => {
        throw new Error('There is no board to show.');
      },
      patch: () => undefined,
      problem: (problem) => problems.push(problem.message),
      connection: () => undefined,
    });
    expect(problems).toEqual(['Cut short.']);
  });
});
