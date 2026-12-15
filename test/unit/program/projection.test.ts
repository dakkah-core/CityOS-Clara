import { describe, expect, it } from 'vitest';
import { execute } from '../../../library/index.js';
import {
  programLinksForTicket,
  programLinksForTickets,
  programProject,
  programSave,
} from '../../../library/ops/program.js';
import { ticketArchive } from '../../../library/ops/tickets.js';
import { PROGRAM_PATH } from '../../../library/program/model.js';
import {
  PROGRAM_LINKS_FOR_TICKET_LIMIT,
  PROGRAM_LINKS_FOR_TICKETS_BYTE_LIMIT,
  projectProgramSnapshot,
} from '../../../library/program/projection.js';
import type { Storage, StorageEntry, StorageFile } from '../../../library/storage/types.js';
import { AGENT, PERSON, testBoard } from '../../helpers/board.js';

type StorageOverrides = {
  read?: (path: string, base: Storage) => Promise<StorageFile | null>;
  list?: (prefix: string, base: Storage) => Promise<StorageEntry[]>;
  version?: (base: Storage) => Promise<string>;
};

function overrideStorage(board: ReturnType<typeof testBoard>, overrides: StorageOverrides): void {
  const base = board.storage;
  const wrapped: Storage = {
    kind: base.kind,
    read: (path) => (overrides.read ? overrides.read(path, base) : base.read(path)),
    readBytes: (path) => base.readBytes(path),
    list: (prefix) => (overrides.list ? overrides.list(prefix, base) : base.list(prefix)),
    version: () => (overrides.version ? overrides.version(base) : base.version()),
    commit: (changes, message, expected) => base.commit(changes, message, expected),
    watch: base.watch?.bind(base),
  };
  board.session.storage = wrapped;
}

async function savePortfolio(
  board: ReturnType<typeof testBoard>,
  items: Array<Record<string, unknown>>,
): Promise<void> {
  await board.run(programSave, PERSON, {
    program: { version: 1, items, sources: [], relationships: [] },
  });
}

describe('program.project', () => {
  it('projects canonical live ticket fields without changing the candidate file', async () => {
    const board = testBoard();
    const id = await board.create('Live ticket title', {
      type: 'story',
      status: 'todo',
      priority: 'p1',
      assignee: 'bharat',
    });
    await savePortfolio(board, [
      {
        id: 'linked',
        title: 'Older title snapshot',
        kind: 'task',
        status: 'done',
        owner: 'sherwin',
        ticket_id: id,
        progress: 35,
      },
      { id: 'standalone', title: 'Program only', kind: 'workstream', progress: 10 },
    ]);
    const before = board.storage.snapshot();

    const result = await board.run(programProject, PERSON);

    expect(result.changed).toBe(false);
    expect(result.events).toEqual([]);
    expect(result.value.board_key).toBe('GEN');
    expect(result.value.board_identity_state).toBe('unbound');
    expect(result.value.board_version).toBe(result.version);
    expect(result.value.portfolio_file_tag).toEqual(expect.any(String));
    expect(result.value.items).toEqual([
      expect.objectContaining({
        item_id: 'linked',
        reference_id: id,
        state: 'resolved_live',
        ticket: expect.objectContaining({
          id,
          title: 'Live ticket title',
          type: 'story',
          status: 'todo',
          priority: 'p1',
          assignee: 'bharat',
          archived: false,
        }),
        snapshot_diff: ['title', 'status', 'owner'],
      }),
      expect.objectContaining({ item_id: 'standalone', state: 'unlinked', snapshot_diff: [] }),
    ]);
    expect(board.storage.snapshot()).toEqual(before);
  });

  it('resolves archived tickets and distinguishes malformed, foreign, missing and unreadable links', async () => {
    const board = testBoard();
    const archived = await board.create('Archived work');
    await board.run(ticketArchive, PERSON, { id: archived });
    const unreadable = await board.create('Broken file');
    const unreadablePath = `tickets/${unreadable}.md`;
    await board.storage.commit(
      [{ type: 'write', path: unreadablePath, content: 'not Clara ticket front matter' }],
      'isolated unreadable fixture',
    );
    const otherBoard = testBoard({ key: 'OTH' });
    const foreign = await otherBoard.create('Same foreign ticket exists elsewhere');
    await savePortfolio(board, [
      { id: 'archived', title: 'Archived work', kind: 'task', ticket_id: archived },
      { id: 'missing', title: 'Missing work', kind: 'task', ticket_id: 'GEN-999' },
      { id: 'malformed', title: 'Malformed work', kind: 'task', ticket_id: 'no-ticket' },
      { id: 'foreign', title: 'Foreign work', kind: 'task', ticket_id: foreign },
      { id: 'unreadable', title: 'Unreadable work', kind: 'task', ticket_id: unreadable },
    ]);

    const { value } = await board.run(programProject, PERSON);

    expect(value.items.map(({ item_id, state }) => [item_id, state])).toEqual([
      ['archived', 'resolved_archived'],
      ['missing', 'missing'],
      ['malformed', 'malformed'],
      ['foreign', 'malformed'],
      ['unreadable', 'unreadable'],
    ]);
    expect(value.items[2]?.reason).toBe('invalid_ticket_id');
    expect(value.items[3]?.reason).toBe('foreign_board_reference');
    expect(value.items[4]?.reason).toBe('ticket_file_unreadable');
    expect(value.items[3]?.reference_id).toBeNull();
  });

  it('marks duplicate live/archive files ambiguous without choosing one', async () => {
    const board = testBoard();
    const id = await board.create('Duplicate fixture');
    const live = await board.storage.read(`tickets/${id}.md`);
    expect(live).not.toBeNull();
    await board.storage.commit(
      [{ type: 'write', path: `archive/${id}.md`, content: live?.content ?? '' }],
      'isolated duplicate fixture',
    );
    await savePortfolio(board, [
      { id: 'duplicate', title: 'Duplicate', kind: 'task', ticket_id: id },
    ]);

    const { value } = await board.run(programProject, PERSON);

    expect(value.items[0]).toMatchObject({
      item_id: 'duplicate',
      state: 'ambiguous',
      reason: 'duplicate_live_archive_files',
    });
    expect(value.items[0]).not.toHaveProperty('ticket');
  });

  it.each([
    { directory: 'tickets', failureCall: 2, sample: 'first' },
    { directory: 'tickets', failureCall: 3, sample: 'second' },
    { directory: 'archive', failureCall: 2, sample: 'archive' },
  ])(
    'reports per-link unavailability when the $sample tag listing fails',
    async ({ directory, failureCall }) => {
      const board = testBoard();
      const id = await board.create('Read boundary');
      await savePortfolio(board, [
        { id: 'linked', title: 'Read boundary', kind: 'task', ticket_id: id },
      ]);
      let directoryLists = 0;
      overrideStorage(board, {
        list: async (prefix, base) => {
          if (prefix === directory && ++directoryLists === failureCall)
            throw new Error('adapter read denied');
          return base.list(prefix);
        },
      });

      const { value } = await board.run(programProject, PERSON);

      expect(value.items[0]).toMatchObject({
        state: 'unavailable',
        reason: 'ticket_file_unavailable',
      });
    },
  );

  it('marks a previously unreadable ticket stale when its path changes after board load', async () => {
    const board = testBoard();
    const id = await board.create('Unreadable but changed');
    const path = `tickets/${id}.md`;
    await board.storage.commit(
      [{ type: 'write', path, content: 'not Clara ticket front matter' }],
      'isolated unreadable fixture',
    );
    await savePortfolio(board, [
      { id: 'linked', title: 'Unreadable but changed', kind: 'task', ticket_id: id },
    ]);
    let ticketLists = 0;
    overrideStorage(board, {
      list: async (prefix, base) => {
        const entries = await base.list(prefix);
        if (prefix !== 'tickets' || ++ticketLists === 1) return entries;
        return entries.map((entry) =>
          entry.path === path ? { ...entry, tag: `${entry.tag}-external-repair` } : entry,
        );
      },
    });

    const { value } = await board.run(programProject, PERSON);

    expect(value.items[0]).toMatchObject({
      state: 'stale',
      reason: 'ticket_file_changed_since_snapshot',
    });
  });

  it('keeps an unreadable problem unavailable when it has no snapshot tag', async () => {
    const board = testBoard();
    const id = await board.create('Untagged problem path');
    const path = `tickets/${id}.md`;
    await board.storage.commit(
      [{ type: 'write', path, content: 'not Clara ticket front matter' }],
      'isolated unreadable fixture',
    );
    await savePortfolio(board, [
      { id: 'linked', title: 'Untagged problem path', kind: 'task', ticket_id: id },
    ]);
    const snapshot = await board.board();
    const tags = new Map(snapshot.tags);
    tags.delete(path);
    const projection = projectProgramSnapshot({
      program: {
        version: 1,
        items: [
          {
            id: 'linked',
            title: 'Untagged problem path',
            kind: 'task',
            child_inventory: 'unknown',
            ticket_id: id,
          },
        ],
        sources: [],
        relationships: [],
      },
      board: { ...snapshot, tags },
      exists: true,
      portfolioFileTag: 'tag',
      observedAt: '2026-12-14T00:00:00.000Z',
      currentFileTags: new Map([
        [path, 'same-observed-tag'],
        [`archive/${id}.md`, null],
      ]),
    });

    expect(projection.items[0]).toMatchObject({
      state: 'unavailable',
      reason: 'ticket_file_unavailable',
    });
  });

  it('marks a ticket stale when its tag changes between the two samples', async () => {
    const board = testBoard();
    const id = await board.create('Changes during projection');
    await savePortfolio(board, [
      { id: 'linked', title: 'Changes during projection', kind: 'task', ticket_id: id },
    ]);
    let ticketLists = 0;
    overrideStorage(board, {
      list: async (prefix, base) => {
        const entries = await base.list(prefix);
        if (prefix !== 'tickets' || ++ticketLists !== 3) return entries;
        return entries.map((entry) =>
          entry.path === `tickets/${id}.md`
            ? { ...entry, tag: `${entry.tag}-external-edit` }
            : entry,
        );
      },
    });

    const { value } = await board.run(programProject, PERSON);

    expect(value.items[0]).toMatchObject({
      state: 'stale',
      reason: 'ticket_file_changed_during_projection',
    });
  });

  it('returns an explicit conflict if the portfolio tag changes before the result', async () => {
    const board = testBoard();
    const id = await board.create('Portfolio conflict');
    await savePortfolio(board, [
      { id: 'linked', title: 'Portfolio conflict', kind: 'task', ticket_id: id },
    ]);
    let programReads = 0;
    overrideStorage(board, {
      read: async (path, base) => {
        const file = await base.read(path);
        if (path !== PROGRAM_PATH || ++programReads !== 2 || file === null) return file;
        return { ...file, tag: `${file.tag}-external-edit` };
      },
    });

    const error = await board.refuse(programProject, PERSON);

    expect(error.code).toBe('CONFLICT');
    expect(error.message).toContain('program file changed');
  });

  it('returns an explicit conflict if the board version changes before the result', async () => {
    const board = testBoard();
    const id = await board.create('Board conflict');
    await savePortfolio(board, [
      { id: 'linked', title: 'Board conflict', kind: 'task', ticket_id: id },
    ]);
    let versionReads = 0;
    overrideStorage(board, {
      version: async (base) => {
        const version = await base.version();
        return ++versionReads === 1 ? version : 'externally-advanced-board-version';
      },
    });

    const error = await board.refuse(programProject, PERSON);

    expect(error.code).toBe('CONFLICT');
    expect(error.message).toContain('board version');
  });

  it('refuses a projection if the selected board config changes without a board-version change', async () => {
    const board = testBoard();
    const id = await board.create('Config identity race');
    await savePortfolio(board, [
      { id: 'linked', title: 'Config identity race', kind: 'task', ticket_id: id },
    ]);
    let configReads = 0;
    overrideStorage(board, {
      read: async (path, base) => {
        const file = await base.read(path);
        if (path !== 'config.json' || ++configReads !== 2 || file === null) return file;
        return { ...file, tag: `${file.tag}-external-config-edit` };
      },
    });

    const error = await board.refuse(programProject, PERSON);

    expect(error.code).toBe('CONFLICT');
    expect(error.message).toContain('selected board config');
  });

  it.each(['missing', 'denied'] as const)(
    'refuses a projection when the final selected-board config read is %s',
    async (failure) => {
      const board = testBoard();
      const id = await board.create('Config recheck failure');
      await savePortfolio(board, [
        { id: 'linked', title: 'Config recheck failure', kind: 'task', ticket_id: id },
      ]);
      let configReads = 0;
      overrideStorage(board, {
        read: async (path, base) => {
          if (path === 'config.json' && ++configReads === 2) {
            if (failure === 'denied') throw new Error('adapter denied config');
            return null;
          }
          return base.read(path);
        },
      });

      const error = await board.refuse(programProject, PERSON);

      expect(error.code).toBe('CONFLICT');
      expect(error.message).toContain('selected board config');
      if (failure === 'denied') expect(error.message).toContain('could not be verified');
    },
  );

  it('bounds the projection at 200 items and treats an empty file as unknown inventory', async () => {
    const board = testBoard();
    await savePortfolio(
      board,
      Array.from({ length: 203 }, (_, index) => ({
        id: `item-${index}`,
        title: `Item ${index}`,
        kind: 'task',
      })),
    );
    const bounded = (await board.run(programProject, PERSON)).value;
    expect(bounded.items).toHaveLength(200);
    expect(bounded.total_items).toBe(203);
    expect(bounded.projected_items).toBe(200);
    expect(bounded.omitted_items).toBe(3);
    expect(bounded.all_recorded_items_projected).toBe(false);

    const emptyBoard = testBoard();
    const empty = (await emptyBoard.run(programProject, PERSON)).value;
    expect(empty).toMatchObject({
      exists: false,
      total_items: 0,
      projected_items: 0,
      omitted_items: 0,
      all_recorded_items_projected: true,
      portfolio_file_tag: null,
    });
  });

  it('is person-only on CLI, REST and SDK; the public SDK read is scoped and read-only', async () => {
    const board = testBoard();
    const ticketId = await board.create('SDK canonical ticket');
    await board.run(programSave, PERSON, {
      program: {
        version: 1,
        items: [
          {
            id: 'sdk-linked-item',
            title: 'Old snapshot',
            kind: 'workstream',
            ticket_id: ticketId,
            child_inventory: 'unknown',
          },
        ],
        sources: [],
        relationships: [],
      },
    });
    const before = board.storage.snapshot();
    const { value } = await execute(programProject, board.session, PERSON, {});
    expect(value.items[0]).toMatchObject({
      item_id: 'sdk-linked-item',
      state: 'resolved_live',
      ticket: { id: ticketId, title: 'SDK canonical ticket' },
    });
    expect(board.storage.snapshot()).toEqual(before);
    expect((await board.refuse(programProject, AGENT)).code).toBe('PERSON_ONLY');
    expect(programProject.doors).toEqual(['cli', 'rest', 'sdk']);
    expect(programProject.readOnly).toBe(true);
  });
});

describe('program.links_for_ticket', () => {
  it('distinguishes a missing portfolio from an existing empty one and refuses a missing ticket', async () => {
    const board = testBoard();
    const id = await board.create('No Program membership');
    const before = board.storage.snapshot();

    const missing = (await board.run(programLinksForTicket, PERSON, { id })).value;
    expect(missing).toMatchObject({ exists: false, total_matches: 0, returned: 0, omitted: 0 });

    await savePortfolio(board, []);
    const empty = (await board.run(programLinksForTicket, PERSON, { id })).value;
    expect(empty).toMatchObject({ exists: true, total_matches: 0, returned: 0, omitted: 0 });
    expect(board.storage.snapshot()).not.toEqual(before);

    const error = await board.refuse(programLinksForTicket, PERSON, { id: 'GEN-404' });
    expect(error.code).toBe('NOT_FOUND');
    expect(programLinksForTicket.readOnly).toBe(true);
    expect(programLinksForTicket.callers).toEqual(['person']);
    expect(programLinksForTicket.doors).toEqual(['rest', 'sdk']);
  });

  it('finds exact canonical links after the projection prefix, returns metadata and reports its cap', async () => {
    const board = testBoard();
    const id = await board.create('Many Program references', { status: 'todo', assignee: 'ada' });
    const unlinked = Array.from({ length: 205 }, (_, index) => ({
      id: `unlinked-${index}`,
      title: `Unlinked ${index}`,
      kind: 'task',
      child_inventory: 'complete',
    }));
    const linked = Array.from({ length: PROGRAM_LINKS_FOR_TICKET_LIMIT + 2 }, (_, index) => ({
      id: `linked-${String(index).padStart(2, '0')}`,
      title: `Linked Program ${index}`,
      kind: 'workstream',
      ticket_id: index % 2 === 0 ? id : id.replace('GEN-', ''),
      status: 'active',
      health: 'watch',
      owner: 'Program owner snapshot',
      child_inventory: 'complete',
      progress: 60,
      weight: 2,
      schedule_state: 'scheduled',
      start_date: '2026-12-01',
      due_date: '2026-12-31',
    }));
    const items = [
      ...unlinked,
      ...linked,
      { id: 'foreign', title: 'Foreign board only', kind: 'task', ticket_id: 'OTH-1' },
      { id: 'malformed', title: 'Malformed reference', kind: 'task', ticket_id: 'no-ticket' },
    ];
    await savePortfolio(board, items);
    const before = board.storage.snapshot();

    const { value } = await board.run(programLinksForTicket, PERSON, { id: '1' });

    expect(value).toMatchObject({
      ticket_id: id,
      ticket_archived: false,
      exists: true,
      board_key: 'GEN',
      board_identity_state: 'unbound',
      total_matches: PROGRAM_LINKS_FOR_TICKET_LIMIT + 2,
      returned: PROGRAM_LINKS_FOR_TICKET_LIMIT,
      omitted: 2,
    });
    expect(value.items[0]).toEqual({
      item_id: 'linked-00',
      program: expect.objectContaining({
        title: 'Linked Program 0',
        kind: 'workstream',
        status_recorded: 'active',
        health_recorded: 'watch',
        owner_recorded: 'Program owner snapshot',
        child_inventory: 'complete',
        weight: 2,
        progress: expect.objectContaining({ value: 60, reason: 'known' }),
        schedule: {
          state: 'scheduled',
          start_date: '2026-12-01',
          due_date: '2026-12-31',
        },
      }),
      snapshot_diff: ['title', 'status', 'owner'],
    });
    expect(value.items.every((entry) => !entry.item_id.startsWith('unlinked-'))).toBe(true);
    expect(
      value.items.every((entry) => entry.item_id !== 'foreign' && entry.item_id !== 'malformed'),
    ).toBe(true);
    expect(board.storage.snapshot()).toEqual(before);
  });

  it('returns every selected-board link to an archived ticket', async () => {
    const board = testBoard();
    const id = await board.create('Archived Program target');
    await savePortfolio(board, [
      { id: 'archived-item', title: 'Archived Program item', kind: 'task', ticket_id: id },
    ]);
    await board.run(ticketArchive, PERSON, { id });

    const { value } = await board.run(programLinksForTicket, PERSON, { id });

    expect(value.ticket_archived).toBe(true);
    expect(value.items.map((item) => item.item_id)).toEqual(['archived-item']);
  });

  it('uses the public SDK execute API for people and refuses agent callers', async () => {
    const board = testBoard();
    const id = await board.create('SDK Program links');
    await savePortfolio(board, [
      { id: 'sdk-program-item', title: 'SDK Program entry', kind: 'task', ticket_id: id },
    ]);
    const before = board.storage.snapshot();

    const result = await execute(programLinksForTicket, board.session, PERSON, { id });

    expect(result.value.items.map((item) => item.item_id)).toEqual(['sdk-program-item']);
    expect(board.storage.snapshot()).toEqual(before);
    expect((await board.refuse(programLinksForTicket, AGENT, { id })).code).toBe('PERSON_ONLY');
  });

  it('does not report zero links when the portfolio is unreadable or oversized', async () => {
    const board = testBoard();
    const id = await board.create('Program file error');
    await board.storage.commit(
      [{ type: 'write', path: PROGRAM_PATH, content: '{ broken json' }],
      'malformed isolated portfolio',
    );
    expect((await board.refuse(programLinksForTicket, PERSON, { id })).code).toBe('INVALID_INPUT');

    await board.storage.commit(
      [{ type: 'write', path: PROGRAM_PATH, content: ' '.repeat(2_000_001) }],
      'oversized isolated portfolio',
    );
    const error = await board.refuse(programLinksForTicket, PERSON, { id });
    expect(error.code).toBe('INVALID_INPUT');
    expect(error.message).toContain('too large');
  });

  it.each([
    { companion: 'archive', active: 'tickets' },
    { companion: 'tickets', active: 'archive' },
  ])(
    'refuses a $companion companion file that appears during the read',
    async ({ companion, active }) => {
      const board = testBoard();
      const id = await board.create('Companion path race');
      if (active === 'archive') await board.run(ticketArchive, PERSON, { id });
      await savePortfolio(board, [
        { id: 'linked', title: 'Companion path race', kind: 'task', ticket_id: id },
      ]);
      const activePath = `${active}/${id}.md`;
      const companionPath = `${companion}/${id}.md`;
      const activeFile = await board.storage.read(activePath);
      expect(activeFile).not.toBeNull();
      let companionLists = 0;
      overrideStorage(board, {
        list: async (prefix, base) => {
          const entries = await base.list(prefix);
          if (prefix !== companion || ++companionLists < 2) return entries;
          return [...entries, { path: companionPath, tag: 'external-companion-file' }];
        },
      });

      const error = await board.refuse(programLinksForTicket, PERSON, { id });

      expect(error.code).toBe('CONFLICT');
      expect(error.message).toContain('changed or could not be verified');
    },
  );

  it('refuses a matching live ticket when its archived path is already unreadable', async () => {
    const board = testBoard();
    const id = await board.create('Malformed archive companion');
    await board.storage.commit(
      [{ type: 'write', path: `archive/${id}.md`, content: 'broken archive record' }],
      'malformed companion fixture',
    );
    await savePortfolio(board, [
      { id: 'linked', title: 'Malformed archive companion', kind: 'task', ticket_id: id },
    ]);

    const error = await board.refuse(programLinksForTicket, PERSON, { id });

    expect(error.code).toBe('PARSE_ERROR');
  });
});

describe('program.links_for_tickets', () => {
  it('matches the single-ticket operation for live and archived tickets and reads the portfolio twice', async () => {
    const board = testBoard();
    const liveId = await board.create('Batch live ticket');
    const archivedId = await board.create('Batch archived ticket');
    await board.run(ticketArchive, PERSON, { id: archivedId });
    await savePortfolio(board, [
      { id: 'live-link', title: 'Live link', kind: 'task', ticket_id: liveId },
      { id: 'archive-link', title: 'Archived link', kind: 'task', ticket_id: archivedId },
    ]);

    let portfolioReads = 0;
    const directoryReads = new Map<string, number>();
    overrideStorage(board, {
      read: async (path, base) => {
        if (path === PROGRAM_PATH) portfolioReads += 1;
        return base.read(path);
      },
      list: async (prefix, base) => {
        directoryReads.set(prefix, (directoryReads.get(prefix) ?? 0) + 1);
        return base.list(prefix);
      },
    });
    const before = board.storage.snapshot();

    const batch = (
      await board.run(programLinksForTickets, PERSON, {
        ticket_ids: [liveId, archivedId, 'GEN-404'],
      })
    ).value;

    expect(batch.entries.map((entry) => entry.ticket_id)).toEqual([liveId, archivedId, 'GEN-404']);
    expect(batch.entries[0]?.answer).toMatchObject({
      kind: 'value',
      value: { ticket_archived: false, items: [{ item_id: 'live-link' }] },
    });
    expect(batch.entries[1]?.answer).toMatchObject({
      kind: 'value',
      value: { ticket_archived: true, items: [{ item_id: 'archive-link' }] },
    });
    expect(batch.entries[2]?.answer).toMatchObject({ kind: 'error', error: { code: 'NOT_FOUND' } });
    expect(portfolioReads).toBe(2);
    // One board load plus the batch's first and final samples, independent of ticket count.
    expect(directoryReads.get('tickets')).toBe(3);
    expect(directoryReads.get('archive')).toBe(3);

    const live = (await board.run(programLinksForTicket, PERSON, { id: liveId })).value;
    const archived = (await board.run(programLinksForTicket, PERSON, { id: archivedId })).value;
    const withoutObservation = <T extends { observed_at: string }>({
      observed_at: _observedAt,
      ...result
    }: T) => result;
    expect(batch.entries[0]?.answer).toMatchObject({ kind: 'value' });
    expect(
      withoutObservation(
        batch.entries[0]?.answer.kind === 'value' ? batch.entries[0].answer.value : live,
      ),
    ).toEqual(withoutObservation(live));
    expect(
      withoutObservation(
        batch.entries[1]?.answer.kind === 'value' ? batch.entries[1].answer.value : archived,
      ),
    ).toEqual(withoutObservation(archived));
    expect(board.storage.snapshot()).toEqual(before);
    expect(programLinksForTickets.callers).toEqual(['person']);
    expect(programLinksForTickets.doors).toEqual(['rest', 'sdk']);
    expect(programLinksForTickets.readOnly).toBe(true);
  });

  it('keeps missing and empty portfolio answers distinct and omits source locations and extensions', async () => {
    const board = testBoard();
    const id = await board.create('Batch source privacy');
    const missing = (await board.run(programLinksForTickets, PERSON, { ticket_ids: [id] })).value
      .entries[0];
    expect(missing?.answer).toMatchObject({
      kind: 'value',
      value: { exists: false, total_matches: 0, returned: 0, omitted: 0 },
    });
    await board.run(programSave, PERSON, {
      program: { version: 1, items: [], sources: [], relationships: [] },
    });
    const empty = (await board.run(programLinksForTickets, PERSON, { ticket_ids: [id] })).value
      .entries[0];
    expect(empty?.answer).toMatchObject({
      kind: 'value',
      value: { exists: true, total_matches: 0, returned: 0, omitted: 0 },
    });

    const sourceBoard = testBoard();
    const sourceTicket = await sourceBoard.create('Synthetic source summary target');
    await sourceBoard.run(programSave, PERSON, {
      program: {
        version: 1,
        items: [
          {
            id: 'source-bound-item',
            title: 'Source bound item',
            kind: 'task',
            ticket_id: sourceTicket,
            source_ids: ['sensitive-source'],
            private_extension: 'not projected',
          },
        ],
        sources: [
          {
            id: 'sensitive-source',
            title: 'Synthetic decision record',
            owner: 'Review group',
            revision: 'rev-7',
            observed_at: '2026-12-15T00:00:00Z',
            classification: 'internal synthetic',
            uri: 'https://private.example.invalid/source',
            private_extension: 'not projected',
          },
        ],
        relationships: [],
      },
    });
    const linked = (
      await sourceBoard.run(programLinksForTickets, PERSON, { ticket_ids: [sourceTicket] })
    ).value.entries[0];
    expect(linked?.answer).toMatchObject({
      kind: 'value',
      value: {
        items: [
          {
            item_id: 'source-bound-item',
            program: {
              sources: [
                {
                  id: 'sensitive-source',
                  title: 'Synthetic decision record',
                  owner: 'Review group',
                  revision: 'rev-7',
                  classification: 'internal synthetic',
                },
              ],
            },
          },
        ],
      },
    });
    const projectedJson = JSON.stringify(linked);
    expect(projectedJson).not.toContain('private.example.invalid');
    expect(projectedJson).not.toContain('private_extension');
  });

  it('rejects duplicate IDs after selected-board normalization before reading the portfolio', async () => {
    const board = testBoard();
    const id = await board.create('Duplicate batch ID');
    let portfolioReads = 0;
    overrideStorage(board, {
      read: async (path, base) => {
        if (path === PROGRAM_PATH) portfolioReads += 1;
        return base.read(path);
      },
    });

    const error = await board.refuse(programLinksForTickets, PERSON, {
      ticket_ids: ['1', id.toLowerCase()],
    });

    expect(error.code).toBe('INVALID_INPUT');
    expect(portfolioReads).toBe(0);
  });

  it('fails the whole batch when one ticket companion changes during the shared samples', async () => {
    const board = testBoard();
    const firstId = await board.create('Stable batch ticket');
    const secondId = await board.create('Racing batch ticket');
    await savePortfolio(board, [
      { id: 'first-link', title: 'Stable link', kind: 'task', ticket_id: firstId },
      { id: 'second-link', title: 'Racing link', kind: 'task', ticket_id: secondId },
    ]);
    let archiveLists = 0;
    overrideStorage(board, {
      list: async (prefix, base) => {
        const entries = await base.list(prefix);
        if (prefix !== 'archive' || ++archiveLists < 3) return entries;
        return [...entries, { path: `archive/${secondId}.md`, tag: 'external-companion' }];
      },
    });

    const error = await board.refuse(programLinksForTickets, PERSON, {
      ticket_ids: [firstId, secondId],
    });

    expect(error.code).toBe('CONFLICT');
  });

  it('fails the whole batch when a missing ticket appears during the read', async () => {
    const board = testBoard();
    const existingId = await board.create('Existing batch target');
    let ticketLists = 0;
    overrideStorage(board, {
      list: async (prefix, base) => {
        const entries = await base.list(prefix);
        if (prefix !== 'tickets' || ++ticketLists < 3) return entries;
        return [...entries, { path: 'tickets/GEN-404.md', tag: 'external-appearance' }];
      },
    });

    const error = await board.refuse(programLinksForTickets, PERSON, {
      ticket_ids: [existingId, 'GEN-404'],
    });

    expect(error.code).toBe('CONFLICT');
  });

  it('fails the whole batch when a shared live/archive tag listing is unavailable', async () => {
    const board = testBoard();
    const id = await board.create('Batch listing failure');
    let ticketLists = 0;
    overrideStorage(board, {
      list: async (prefix, base) => {
        if (prefix === 'tickets' && ++ticketLists === 2) {
          throw new Error('synthetic listing failure');
        }
        return base.list(prefix);
      },
    });

    const error = await board.refuse(programLinksForTickets, PERSON, { ticket_ids: [id] });

    expect(error.code).toBe('STORAGE_ERROR');
  });

  it('keeps malformed live/archive companions as parse errors for that ticket', async () => {
    const board = testBoard();
    const id = await board.create('Batch malformed companion');
    await board.storage.commit(
      [{ type: 'write', path: `archive/${id}.md`, content: 'unreadable archive companion' }],
      'malformed batch companion fixture',
    );

    const { value } = await board.run(programLinksForTickets, PERSON, { ticket_ids: [id] });

    expect(value.entries[0]?.answer).toMatchObject({
      kind: 'error',
      error: { code: 'PARSE_ERROR' },
    });
  });

  it('caps serialized batch output and marks every unreturned link answer as LIMIT_EXCEEDED', async () => {
    const board = testBoard();
    const ids: string[] = [];
    for (let index = 0; index < 20; index += 1)
      ids.push(await board.create(`Batch ticket ${index}`));
    const long = 'x'.repeat(500);
    const sources = ['one', 'two', 'three'].map((id) => ({
      id,
      title: long,
      owner: long,
      revision: long,
      observed_at: long.slice(0, 128),
      classification: long,
    }));
    const items = ids.flatMap((ticket_id, ticketIndex) =>
      Array.from({ length: ticketIndex === 0 ? 1 : 20 }, (_, index) => ({
        id: `item-${ticketIndex}-${index}`,
        title: `Item ${ticketIndex} ${index}`,
        kind: 'task',
        ticket_id,
        source_ids: ticketIndex === 0 ? [] : ['one', 'two', 'three'],
      })),
    );
    await board.run(programSave, PERSON, {
      program: { version: 1, items, sources, relationships: [] },
    });

    const result = (
      await board.run(programLinksForTickets, PERSON, {
        ticket_ids: ids,
        max_bytes: 131_072,
      })
    ).value;

    expect(new TextEncoder().encode(JSON.stringify(result)).byteLength).toBeLessThanOrEqual(
      131_072,
    );
    expect(result.entries[0]?.answer).toMatchObject({ kind: 'value' });
    expect(
      result.entries
        .slice(1)
        .some(
          (entry) => entry.answer.kind === 'error' && entry.answer.error.code === 'LIMIT_EXCEEDED',
        ),
    ).toBe(true);
    expect(result.entries).toHaveLength(ids.length);
    expect(PROGRAM_LINKS_FOR_TICKETS_BYTE_LIMIT).toBe(2_000_000);
  });

  it('uses the public SDK for people and refuses agent callers without adding an MCP door', async () => {
    const board = testBoard();
    const id = await board.create('SDK batch links');
    const before = board.storage.snapshot();

    const result = await execute(programLinksForTickets, board.session, PERSON, {
      ticket_ids: [id],
    });

    expect(result.value.entries[0]?.answer).toMatchObject({ kind: 'value' });
    expect(board.storage.snapshot()).toEqual(before);
    expect((await board.refuse(programLinksForTickets, AGENT, { ticket_ids: [id] })).code).toBe(
      'PERSON_ONLY',
    );
  });
});
