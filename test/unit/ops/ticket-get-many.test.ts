import { describe, expect, it } from 'vitest';
import { logPathFor, serializeEvent } from '../../../library/format/events.js';
import { ticketPath } from '../../../library/format/paths.js';
import { serializeTicket } from '../../../library/format/ticket.js';
import { makeEvent } from '../../../library/log/log.js';
import { createBoardCache } from '../../../library/ops/load.js';
import { programLinksForTickets } from '../../../library/ops/program.js';
import { ticketArchive, ticketGet, ticketGetMany } from '../../../library/ops/tickets.js';
import type { StorageEntry } from '../../../library/storage/types.js';
import { PERSON, testBoard } from '../../helpers/board.js';

function withListOverride(
  board: ReturnType<typeof testBoard>,
  override: (prefix: string, entries: StorageEntry[], call: number) => StorageEntry[],
) {
  const base = board.storage.list.bind(board.storage);
  const calls = new Map<string, number>();
  board.storage.list = async (prefix) => {
    const call = (calls.get(prefix) ?? 0) + 1;
    calls.set(prefix, call);
    return override(prefix, await base(prefix), call);
  };
  return calls;
}

describe('ticket.get_many', () => {
  it('matches ticket.get in caller order for dependencies, blockers, epic progress, history and archive', async () => {
    const board = testBoard();
    const epic = await board.create('Import files', { type: 'epic' });
    const prerequisite = await board.create('Parse records', { epic, points: 3 });
    const dependent = await board.create('Map records', {
      epic,
      points: 5,
      depends_on: [prerequisite],
      description: 'Map one field at a time.\n\n- [ ] Preserve the source value',
    });
    const archived = await board.create('Old importer');
    await board.run(ticketArchive, PERSON, { id: archived });
    const synced = makeEvent(board.env, PERSON, 'synced', {
      ticket: dependent,
      data: {
        commits: [
          {
            sha: 'a'.repeat(40),
            subject: 'Map records',
            at: '2026-12-15T10:00:00Z',
            author: 'Synthetic author',
          },
        ],
        branches: ['feature/map-records'],
      },
    });
    await board.storage.commit(
      [{ type: 'append', path: logPathFor(synced.ts), content: serializeEvent(synced) }],
      'synthetic ticket detail history',
    );
    const before = board.storage.snapshot();

    const batch = (await board.run(ticketGetMany, PERSON, { ticket_ids: ['3', 'gen-1', 'GEN-4'] }))
      .value;

    expect(batch.entries.map((entry) => entry.ticket_id)).toEqual([dependent, epic, archived]);
    for (const entry of batch.entries) {
      expect(entry).toHaveProperty('value');
      if (!('value' in entry)) continue;
      const single = (await board.run(ticketGet, PERSON, { id: entry.ticket_id })).value;
      expect(entry.value).toEqual(single);
    }
    expect(batch.entries[0]).toMatchObject({
      ticket_id: dependent,
      value: {
        waiting_for: [prerequisite],
        code: {
          commit_count: 1,
          branches: ['feature/map-records'],
        },
      },
    });
    expect(batch.entries[1]).toMatchObject({
      ticket_id: epic,
      value: { progress: { total: 2, points: 8 } },
    });
    expect(batch.entries[2]).toMatchObject({ ticket_id: archived, value: { archived: true } });
    expect(batch.ticket_source_receipt).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(board.storage.snapshot()).toEqual(before);
    expect(ticketGetMany.callers).toEqual(['person']);
    expect(ticketGetMany.doors).toEqual(['rest', 'sdk']);
    expect(ticketGetMany.readOnly).toBe(true);
  });

  it('returns stable missing and malformed stored records as ticket.get-style rows', async () => {
    const board = testBoard();
    const present = await board.create('Readable ticket');
    await board.storage.commit(
      [{ type: 'write', path: 'tickets/GEN-50.md', content: '---\ntitle: [broken\n---\n' }],
      'malformed stored ticket fixture',
    );

    const result = (
      await board.run(ticketGetMany, PERSON, {
        ticket_ids: [present, 'GEN-404', 'GEN-50'],
      })
    ).value;

    expect(result.entries[0]).toHaveProperty('value.ticket.id', present);
    expect(result.entries[1]).toMatchObject({ ticket_id: 'GEN-404', error: { code: 'NOT_FOUND' } });
    expect(result.entries[2]).toMatchObject({
      ticket_id: 'GEN-50',
      error: { code: 'PARSE_ERROR' },
    });
  });

  it('rejects malformed/foreign caller IDs and canonical duplicates before projection', async () => {
    const board = testBoard();
    const id = await board.create('Selected board ID');
    let activityLists = 0;
    withListOverride(board, (prefix, entries) => {
      if (prefix === 'activity') activityLists += 1;
      return entries;
    });

    expect((await board.refuse(ticketGetMany, PERSON, { ticket_ids: ['NOPE'] })).code).toBe(
      'INVALID_ID',
    );
    expect((await board.refuse(ticketGetMany, PERSON, { ticket_ids: ['OPS-2'] })).code).toBe(
      'INVALID_ID',
    );
    expect(
      (await board.refuse(ticketGetMany, PERSON, { ticket_ids: ['1', id.toLowerCase()] })).code,
    ).toBe('INVALID_INPUT');
    expect(activityLists).toBe(0);
  });

  it('uses one common source receipt with Program-link batches', async () => {
    const board = testBoard();
    const id = await board.create('Shared ticket source');
    const details = (await board.run(ticketGetMany, PERSON, { ticket_ids: [id] })).value;
    const links = (await board.run(programLinksForTickets, PERSON, { ticket_ids: [id] })).value;
    expect(details.ticket_source_receipt).toBe(links.ticket_source_receipt);
  });

  it.each([
    ['tickets', 'change an unrequested live ticket tag'],
    ['archive', 'add an archived path'],
    ['activity', 'remove an activity path'],
  ])('refuses when the full %s inventory changes without a version bump (%s)', async (prefix) => {
    const board = testBoard();
    const requested = await board.create('Requested detail');
    await board.create('Unrequested live ticket');
    const originalVersion = await board.storage.version();
    const calls = new Map<string, number>();
    withListOverride(board, (directory, entries, call) => {
      calls.set(directory, call);
      if (directory !== prefix || call !== 3) return entries;
      if (prefix === 'tickets') {
        const target = entries.find((entry) => entry.path !== ticketPath(requested));
        if (target !== undefined) {
          return entries.map((entry) =>
            entry.path === target.path ? { ...entry, tag: 'external-ticket-edit' } : entry,
          );
        }
      }
      if (prefix === 'archive') {
        return [...entries, { path: 'archive/GEN-800.md', tag: 'external-archive-add' }];
      }
      if (prefix === 'activity') return entries.slice(1);
      return entries;
    });

    const error = await board.refuse(ticketGetMany, PERSON, { ticket_ids: [requested] });

    expect(error.code).toBe('CONFLICT');
    expect(await board.storage.version()).toBe(originalVersion);
    expect(calls.get(prefix)).toBe(3);
  });

  it('refuses a changed config tag and a failed common-directory listing without returning rows', async () => {
    const configBoard = testBoard();
    const id = await configBoard.create('Config fence');
    const baseRead = configBoard.storage.read.bind(configBoard.storage);
    let configReads = 0;
    configBoard.storage.read = async (path) => {
      const file = await baseRead(path);
      if (path !== 'config.json' || file === null || ++configReads < 3) return file;
      return { ...file, tag: 'external-config-change' };
    };
    const configError = await configBoard.refuse(ticketGetMany, PERSON, { ticket_ids: [id] });
    expect(configError.code).toBe('CONFLICT');

    const listingBoard = testBoard();
    const listingId = await listingBoard.create('Listing fence');
    const baseList = listingBoard.storage.list.bind(listingBoard.storage);
    let archiveLists = 0;
    listingBoard.storage.list = async (prefix) => {
      if (prefix === 'archive' && ++archiveLists === 2)
        throw new Error('synthetic directory failure');
      return baseList(prefix);
    };
    const listingError = await listingBoard.refuse(ticketGetMany, PERSON, {
      ticket_ids: [listingId],
    });
    expect(listingError.code).toBe('STORAGE_ERROR');
  });

  it('refuses cached history whose consumed tags differ from the sampled activity inventory', async () => {
    const board = testBoard();
    const id = await board.create('Cached history fence');
    board.session.cache = createBoardCache();
    await board.run(ticketGetMany, PERSON, { ticket_ids: [id] });
    const oldLog = (await board.storage.list('activity'))[0];
    expect(oldLog).toBeDefined();
    if (oldLog === undefined) throw new Error('expected ticket.create to add activity');
    const fixedVersion = 'constant-version';
    board.storage.version = async () => fixedVersion;
    const appended = makeEvent(board.env, PERSON, 'commented', {
      ticket: id,
      data: { text: 'external log change' },
    });
    await board.storage.commit(
      [{ type: 'append', path: oldLog.path, content: serializeEvent(appended) }],
      'external activity edit',
    );
    const latest = (await board.storage.list('activity'))[0];
    expect(latest?.tag).not.toBe(oldLog.tag);
    let activityLists = 0;
    const baseList = board.storage.list.bind(board.storage);
    board.storage.list = async (prefix) => {
      const entries = await baseList(prefix);
      if (prefix !== 'activity') return entries;
      activityLists += 1;
      // The first sample sees the new tag; history then reuses its stale cache entry.
      return activityLists === 2 ? [{ ...oldLog }] : entries;
    };

    const error = await board.refuse(ticketGetMany, PERSON, { ticket_ids: [id] });

    expect(error.code).toBe('CONFLICT');
    expect(await board.storage.version()).toBe(fixedVersion);
  });

  it('returns only per-ID limit errors when exact UTF-8 response bytes exceed the cap', async () => {
    const board = testBoard();
    const first = await board.create('First large ticket');
    const second = await board.create('Second large ticket');
    for (const id of [first, second]) {
      const ticket = await board.ticket(id);
      await board.storage.commit(
        [
          {
            type: 'write',
            path: ticketPath(id),
            content: serializeTicket({ ...ticket, body: 'x'.repeat(1_100_000) }),
          },
        ],
        'synthetic moderate body fixture',
      );
    }

    const result = (await board.run(ticketGetMany, PERSON, { ticket_ids: [first, second] })).value;
    const single = (await board.run(ticketGetMany, PERSON, { ticket_ids: [first] })).value;

    expect(result.entries).toHaveLength(2);
    expect(
      result.entries.every((entry) => 'error' in entry && entry.error.code === 'LIMIT_EXCEEDED'),
    ).toBe(true);
    expect(single.entries[0]).toHaveProperty('value.ticket.body');
    expect(
      (await board.refuse(ticketGetMany, PERSON, { ticket_ids: [first], max_bytes: 63_999 })).code,
    ).toBe('INVALID_INPUT');
    expect(
      (await board.refuse(ticketGetMany, PERSON, { ticket_ids: [first], max_bytes: 2_000_001 }))
        .code,
    ).toBe('INVALID_INPUT');
  });

  it('counts multibyte ticket bodies as UTF-8 bytes and preserves an exact receipt in the refusal', async () => {
    const board = testBoard();
    const id = await board.create('Multibyte body');
    const ticket = await board.ticket(id);
    await board.storage.commit(
      [
        {
          type: 'write',
          path: ticketPath(id),
          content: serializeTicket({ ...ticket, body: '界'.repeat(700_000) }),
        },
      ],
      'synthetic multibyte body fixture',
    );

    const result = (await board.run(ticketGetMany, PERSON, { ticket_ids: [id] })).value;

    expect(result.entries).toMatchObject([{ ticket_id: id, error: { code: 'LIMIT_EXCEEDED' } }]);
    expect(result.ticket_source_receipt).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it('counts the serialized response envelope and source receipt at the exact byte boundary', async () => {
    const board = testBoard();
    const id = await board.create('Exact response byte boundary');
    const ticket = await board.ticket(id);
    await board.storage.commit(
      [
        {
          type: 'write',
          path: ticketPath(id),
          content: serializeTicket({ ...ticket, body: 'x'.repeat(70_000) }),
        },
      ],
      'synthetic exact-boundary response fixture',
    );
    const ordinary = (await board.run(ticketGetMany, PERSON, { ticket_ids: [id] })).value;
    const responseBytes = new TextEncoder().encode(JSON.stringify(ordinary)).byteLength;

    const exact = (
      await board.run(ticketGetMany, PERSON, { ticket_ids: [id], max_bytes: responseBytes })
    ).value;
    const short = (
      await board.run(ticketGetMany, PERSON, { ticket_ids: [id], max_bytes: responseBytes - 1 })
    ).value;

    expect(exact.entries[0]).toHaveProperty('value.ticket.id', id);
    expect(exact.ticket_source_receipt).toBe(ordinary.ticket_source_receipt);
    expect(short.entries).toMatchObject([{ ticket_id: id, error: { code: 'LIMIT_EXCEEDED' } }]);
    expect(short.ticket_source_receipt).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(new TextEncoder().encode(JSON.stringify(short)).byteLength).toBeLessThanOrEqual(
      responseBytes - 1,
    );
  });
});
