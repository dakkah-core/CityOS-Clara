import { describe, expect, it } from 'vitest';
import { PROGRAM_VIEWS_DIR, programViewPath } from '../../../library/format/paths.js';
import { execute } from '../../../library/index.js';
import {
  programViewDelete,
  programViewList,
  programViewSave,
} from '../../../library/ops/program.js';
import { PROGRAM_PATH } from '../../../library/program/model.js';
import { PROGRAM_VIEW_LIMIT, serializeProgramView } from '../../../library/program/view.js';
import { AGENT, PERSON, testBoard } from '../../helpers/board.js';

describe('saved Program view operations', () => {
  it('keeps versioned presets separate from the portfolio and legacy ticket views', async () => {
    const board = testBoard();
    await board.storage.commit(
      [
        {
          type: 'write',
          path: PROGRAM_PATH,
          content: '{"version":1,"items":[],"sources":[],"relationships":[]}',
        },
      ],
      'portfolio fixture',
    );
    await board.storage.commit(
      [
        {
          type: 'write',
          path: 'views/tickets.json',
          content: '{"name":"tickets","query":"status:todo","layout":"list"}',
        },
      ],
      'legacy ticket view fixture',
    );
    const portfolioBefore = await board.storage.read(PROGRAM_PATH);
    const legacyBefore = await board.storage.read('views/tickets.json');

    const saved = await board.run(programViewSave, PERSON, {
      name: 'current-work',
      query: 'ticket.status:in_progress',
      sort: { key: 'progress', direction: 'desc' },
      expected_tag: null,
    });
    expect(saved.value).toMatchObject({
      view: {
        v: 1,
        name: 'current-work',
        query: 'ticket.status:in_progress',
        sort: { key: 'progress', direction: 'desc' },
      },
      unchanged: false,
    });
    expect(saved.events.map((event) => [event.kind, event.data])).toEqual([
      ['program_view_saved', { view: 'current-work' }],
    ]);
    expect(await board.storage.read(PROGRAM_PATH)).toEqual(portfolioBefore);
    expect(await board.storage.read('views/tickets.json')).toEqual(legacyBefore);
    expect(await board.storage.read(programViewPath('current-work'))).not.toBeNull();

    const listed = await board.run(programViewList, PERSON);
    expect(listed.value.views.map((entry) => entry.view.name)).toEqual(['current-work']);
    expect(listed.value.total_files).toBe(1);
    expect(listed.value.omitted_files).toBe(0);
    expect((await board.run(programViewList, PERSON, { name: 'missing' })).value.views).toEqual([]);

    const deleted = await board.run(programViewDelete, PERSON, {
      name: 'current-work',
      expected_tag: listed.value.views[0]?.tag,
    });
    expect(deleted.value.deleted).toBe(true);
    expect(await board.storage.read(programViewPath('current-work'))).toBeNull();
  });

  it('accepts query syntax independently of ticket resolution and preserves unknown fields on update', async () => {
    const board = testBoard();
    await board.storage.commit(
      [
        {
          type: 'write',
          path: programViewPath('unresolved'),
          content: JSON.stringify({
            v: 1,
            name: 'unresolved',
            query: 'ticket.status:in_progress',
            extension_from_newer_writer: { retain: true },
          }),
        },
      ],
      'newer Program view extension',
    );
    const old = await board.storage.read(programViewPath('unresolved'));
    const updated = await board.run(programViewSave, PERSON, {
      name: 'unresolved',
      query: 'program.status:active',
      expected_tag: old?.tag,
    });
    expect(updated.value.view).toMatchObject({
      query: 'program.status:active',
      extra: { extension_from_newer_writer: { retain: true } },
    });
    const file = await board.storage.read(programViewPath('unresolved'));
    expect(JSON.parse(file?.content ?? '{}')).toMatchObject({
      query: 'program.status:active',
      extension_from_newer_writer: { retain: true },
    });

    const beforeInvalid = await board.storage.read(programViewPath('invalid'));
    const invalid = await board.refuse(programViewSave, PERSON, {
      name: 'invalid',
      query: 'ticket.unknown:value',
      expected_tag: null,
    });
    expect(invalid.code).toBe('INVALID_QUERY');
    expect(await board.storage.read(programViewPath('invalid'))).toBe(beforeInvalid);
  });

  it('returns no-op results for identical saves and missing deletes', async () => {
    const board = testBoard();
    await board.run(programViewSave, PERSON, {
      name: 'same',
      query: '',
      sort: { key: 'title', direction: 'asc' },
    });
    const listed = await board.run(programViewList, PERSON);
    const same = await board.run(programViewSave, PERSON, {
      name: 'same',
      query: '',
      sort: { key: 'title', direction: 'asc' },
      expected_tag: listed.value.views[0]?.tag,
    });
    expect(same.changed).toBe(false);
    expect(same.value.unchanged).toBe(true);
    const absent = await board.run(programViewDelete, PERSON, {
      name: 'absent',
      expected_tag: null,
    });
    expect(absent.changed).toBe(false);
    expect(absent.value.deleted).toBe(false);
  });

  it('refuses stale save and delete tags without losing the competing writer', async () => {
    const board = testBoard();
    await board.run(programViewSave, PERSON, {
      name: 'shared',
      query: 'program.kind:task',
      expected_tag: null,
    });
    const original = await board.run(programViewList, PERSON);
    const oldTag = original.value.views[0]?.tag;
    const competing = serializeProgramView({
      v: 1,
      name: 'shared',
      query: 'program.kind:workstream',
    });
    await board.storage.commit(
      [{ type: 'write', path: programViewPath('shared'), content: competing }],
      'competing view edit',
    );
    const staleSave = await board.refuse(programViewSave, PERSON, {
      name: 'shared',
      query: 'program.kind:epic',
      expected_tag: oldTag,
    });
    const staleDelete = await board.refuse(programViewDelete, PERSON, {
      name: 'shared',
      expected_tag: oldTag,
    });
    expect(staleSave.code).toBe('CONFLICT');
    expect(staleDelete.code).toBe('CONFLICT');
    expect((await board.storage.read(programViewPath('shared')))?.content).toBe(competing);
  });

  it('diagnoses malformed and future-version files without hiding them or treating them as empty', async () => {
    const board = testBoard();
    await board.storage.commit(
      [
        { type: 'write', path: `${PROGRAM_VIEWS_DIR}/bad.json`, content: '{broken' },
        {
          type: 'write',
          path: `${PROGRAM_VIEWS_DIR}/future.json`,
          content: JSON.stringify({ v: 2, name: 'future', query: '' }),
        },
        {
          type: 'write',
          path: `${PROGRAM_VIEWS_DIR}/invalid-query.json`,
          content: JSON.stringify({ v: 1, name: 'invalid-query', query: 'ticket.unknown:value' }),
        },
        {
          type: 'write',
          path: `${PROGRAM_VIEWS_DIR}/not a slug.json`,
          content: JSON.stringify({ v: 1, name: 'not a slug', query: '' }),
        },
      ],
      'diagnostic fixtures',
    );
    const result = await board.run(programViewList, PERSON);
    expect(result.value.views).toEqual([]);
    expect(result.value.total_files).toBe(4);
    expect(result.value.diagnostics.map((entry) => entry.state).sort()).toEqual([
      'invalid',
      'invalid',
      'invalid_query',
      'unsupported_version',
    ]);
  });

  it('surfaces per-file changes and read failures, and refuses a board-version race', async () => {
    const changedBoard = testBoard();
    const changedPath = programViewPath('changed');
    await changedBoard.storage.commit(
      [
        {
          type: 'write',
          path: changedPath,
          content: serializeProgramView({ v: 1, name: 'changed', query: '' }),
        },
      ],
      'changed view fixture',
    );
    const read = changedBoard.storage.read.bind(changedBoard.storage);
    changedBoard.storage.read = async (path) => {
      const file = await read(path);
      return path === changedPath && file !== null ? { ...file, tag: 'external-change' } : file;
    };
    const changed = await changedBoard.run(programViewList, PERSON);
    expect(changed.value.views).toEqual([]);
    expect(changed.value.diagnostics).toMatchObject([
      { file_name: 'changed.json', state: 'changed' },
    ]);

    const unavailableBoard = testBoard();
    const unavailablePath = programViewPath('unavailable');
    await unavailableBoard.storage.commit(
      [
        {
          type: 'write',
          path: unavailablePath,
          content: serializeProgramView({ v: 1, name: 'unavailable', query: '' }),
        },
      ],
      'unavailable view fixture',
    );
    const unavailableRead = unavailableBoard.storage.read.bind(unavailableBoard.storage);
    unavailableBoard.storage.read = async (path) => {
      if (path === unavailablePath) throw new Error('private storage path');
      return unavailableRead(path);
    };
    const unavailable = await unavailableBoard.run(programViewList, PERSON);
    expect(unavailable.value.diagnostics).toMatchObject([
      { file_name: 'unavailable.json', state: 'unavailable' },
    ]);
    expect(JSON.stringify(unavailable.value)).not.toContain('private storage path');

    const racedBoard = testBoard();
    const initialVersion = racedBoard.storage.version.bind(racedBoard.storage);
    let calls = 0;
    racedBoard.storage.version = async () => {
      calls += 1;
      const version = await initialVersion();
      return calls === 1 ? version : 'raced-version';
    };
    const race = await racedBoard.refuse(programViewList, PERSON);
    expect(race.code).toBe('CONFLICT');
    expect(calls).toBe(2);
  });

  it('rechecks preset tags and late appearances when storage version stays constant', async () => {
    const changedBoard = testBoard();
    const changedPath = programViewPath('changed-after-read');
    await changedBoard.storage.commit(
      [
        {
          type: 'write',
          path: changedPath,
          content: serializeProgramView({ v: 1, name: 'changed-after-read', query: '' }),
        },
      ],
      'saved view race fixture',
    );
    const stableVersion = await changedBoard.storage.version();
    changedBoard.storage.version = async () => stableVersion;
    const changedList = changedBoard.storage.list.bind(changedBoard.storage);
    let changedListCalls = 0;
    changedBoard.storage.list = async (prefix) => {
      const entries = await changedList(prefix);
      if (prefix !== PROGRAM_VIEWS_DIR) return entries;
      changedListCalls += 1;
      return changedListCalls === 2
        ? entries.map((entry) =>
            entry.path === changedPath ? { ...entry, tag: 'external-edit' } : entry,
          )
        : entries;
    };
    const changed = await changedBoard.refuse(programViewList, PERSON, {
      name: 'changed-after-read',
    });
    expect(changed.code).toBe('CONFLICT');
    expect(changedListCalls).toBe(2);

    const appearedBoard = testBoard();
    const appearedPath = programViewPath('appeared');
    const appearedVersion = await appearedBoard.storage.version();
    appearedBoard.storage.version = async () => appearedVersion;
    const originalList = appearedBoard.storage.list.bind(appearedBoard.storage);
    let appearedListCalls = 0;
    appearedBoard.storage.list = async (prefix) => {
      const entries = await originalList(prefix);
      if (prefix !== PROGRAM_VIEWS_DIR) return entries;
      appearedListCalls += 1;
      return appearedListCalls === 2
        ? [...entries, { path: appearedPath, tag: 'appeared-during-read' }]
        : entries;
    };
    const appeared = await appearedBoard.refuse(programViewList, PERSON, { name: 'appeared' });
    expect(appeared.code).toBe('CONFLICT');
    expect(appearedListCalls).toBe(2);
  });

  it('refuses to return presets when the final directory verification is unavailable', async () => {
    const board = testBoard();
    await board.run(programViewSave, PERSON, { name: 'visible', query: '' });
    const initialVersion = await board.storage.version();
    board.storage.version = async () => initialVersion;
    const originalList = board.storage.list.bind(board.storage);
    let calls = 0;
    board.storage.list = async (prefix) => {
      if (prefix === PROGRAM_VIEWS_DIR && ++calls === 2) {
        throw new Error('private storage path');
      }
      return originalList(prefix);
    };
    const result = await board.refuse(programViewList, PERSON);
    expect(result.code).toBe('STORAGE_ERROR');
    expect(result.message).toContain('Saved Program views could not be listed');
    expect(calls).toBe(2);
  });

  it('bounds listing and refuses creation of a 101st preset', async () => {
    const board = testBoard();
    await board.storage.commit(
      Array.from({ length: PROGRAM_VIEW_LIMIT + 1 }, (_, index) => {
        const name = `view-${String(index).padStart(3, '0')}`;
        return {
          type: 'write' as const,
          path: programViewPath(name),
          content: serializeProgramView({ v: 1, name, query: '' }),
        };
      }),
      'saved Program view set',
    );
    const listed = await board.run(programViewList, PERSON);
    expect(listed.value.total_files).toBe(PROGRAM_VIEW_LIMIT + 1);
    expect(listed.value.checked_files).toBe(PROGRAM_VIEW_LIMIT);
    expect(listed.value.omitted_files).toBe(1);
    expect(listed.value.views).toHaveLength(PROGRAM_VIEW_LIMIT);
    expect(listed.value.views.some((entry) => entry.view.name === 'view-100')).toBe(false);

    const refused = await board.refuse(programViewSave, PERSON, {
      name: 'zzzz',
      query: '',
      expected_tag: null,
    });
    expect(refused.code).toBe('LIMIT_EXCEEDED');
    expect(await board.storage.read(programViewPath('zzzz'))).toBeNull();
  });

  it('detects case-insensitive path collisions and requires a person on every door', async () => {
    const board = testBoard();
    await board.storage.commit(
      [
        {
          type: 'write',
          path: programViewPath('Upper'),
          content: serializeProgramView({ v: 1, name: 'Upper', query: '' }),
        },
      ],
      'case collision fixture',
    );
    const collision = await board.refuse(programViewSave, PERSON, {
      name: 'upper',
      query: 'program.kind:task',
      expected_tag: null,
    });
    expect(collision.code).toBe('ALREADY_EXISTS');

    expect((await board.refuse(programViewList, AGENT)).code).toBe('PERSON_ONLY');
    expect((await board.refuse(programViewSave, AGENT, { name: 'agent', query: '' })).code).toBe(
      'PERSON_ONLY',
    );
    expect((await board.refuse(programViewDelete, AGENT, { name: 'Upper' })).code).toBe(
      'PERSON_ONLY',
    );
    expect(programViewList.doors).toEqual(['cli', 'rest', 'sdk']);
    expect(programViewSave.doors).toEqual(['cli', 'rest', 'sdk']);
    expect(programViewDelete.doors).toEqual(['cli', 'rest', 'sdk']);
  });

  it('is available through the public SDK for a person and refuses an agent', async () => {
    const board = testBoard();
    const before = board.storage.snapshot();
    const saved = await execute(programViewSave, board.session, PERSON, {
      name: 'sdk-view',
      query: 'program.kind:task',
      expected_tag: null,
    });
    expect(saved.value.view).toMatchObject({ name: 'sdk-view', query: 'program.kind:task' });
    expect(await board.storage.read(programViewPath('sdk-view'))).not.toBeNull();
    expect((await board.refuse(programViewList, AGENT)).code).toBe('PERSON_ONLY');
    expect((await board.refuse(programViewSave, AGENT, { name: 'denied', query: '' })).code).toBe(
      'PERSON_ONLY',
    );
    expect((await board.refuse(programViewDelete, AGENT, { name: 'sdk-view' })).code).toBe(
      'PERSON_ONLY',
    );
    expect(before['program/views/sdk-view.json']).toBeUndefined();
    expect(before[PROGRAM_PATH]).toBeUndefined();
  });
});
