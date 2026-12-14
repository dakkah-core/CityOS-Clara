import { describe, expect, it } from 'vitest';
import { programGet, programPreviewImport, programSave } from '../../../library/ops/program.js';
import { PROGRAM_PATH, serializeProgram } from '../../../library/program/model.js';
import { AGENT, PERSON, testBoard } from '../../helpers/board.js';

describe('program portfolio operations', () => {
  it('reads an uninitialized portfolio without inventing work', async () => {
    const board = testBoard();
    const { value } = await board.run(programGet, PERSON);
    expect(value).toEqual({
      exists: false,
      version: null,
      program: { version: 1, items: [], sources: [], relationships: [] },
    });
    expect(await board.storage.read(PROGRAM_PATH)).toBeNull();
  });

  it('saves, reads back and records a versioned event while preserving extra fields', async () => {
    const board = testBoard();
    const program = {
      version: 1,
      items: [
        { id: 'p1', title: 'Program', kind: 'program', child_inventory: 'unknown', custom: 'kept' },
      ],
      sources: [],
      relationships: [],
      custom: { source: 'kept' },
    };
    const saved = await board.run(programSave, PERSON, { program });
    expect(saved.value).toEqual({ created: true, changed: true });
    expect(saved.events.map((event) => event.kind)).toEqual(['program_saved']);
    const read = (await board.run(programGet, PERSON)).value;
    expect(read.exists).toBe(true);
    expect(read.version).toEqual(expect.any(String));
    expect(read.program).toEqual(program);
    expect((await board.events()).map((event) => event.kind)).toContain('program_saved');
  });

  it('refuses stale writes and keeps the first writer’s file', async () => {
    const board = testBoard();
    const first = { version: 1, items: [], sources: [], relationships: [] };
    await board.run(programSave, PERSON, { program: first });
    const read = (await board.run(programGet, PERSON)).value;
    const second = { ...first, items: [{ id: 'a', title: 'A', kind: 'task' }] };
    await board.run(programSave, PERSON, { program: second, version: read.version });
    const stale = await board.refuse(programSave, PERSON, {
      program: first,
      version: read.version,
    });
    expect(stale.code).toBe('STALE_EDIT');
    expect((await board.run(programGet, PERSON)).value.program.items[0]?.id).toBe('a');
  });

  it('does not overwrite a Clara writer that commits after this save reads the portfolio', async () => {
    const board = testBoard();
    const original = { version: 1, items: [], sources: [], relationships: [] };
    await board.run(programSave, PERSON, { program: original });
    const read = (await board.run(programGet, PERSON)).value;
    const competing = {
      ...read.program,
      items: [
        {
          id: 'external',
          title: 'Concurrent Clara edit',
          kind: 'task',
          child_inventory: 'unknown' as const,
        },
      ],
    };
    const staleCandidate = {
      ...read.program,
      items: [{ id: 'candidate', title: 'Stale edit', kind: 'task' }],
    };
    const commit = board.storage.commit.bind(board.storage);
    let injectConcurrentCommit = true;
    board.storage.commit = async (changes, message, expectedVersion) => {
      if (injectConcurrentCommit && changes.some((change) => change.path === PROGRAM_PATH)) {
        injectConcurrentCommit = false;
        await commit(
          [{ type: 'write', path: PROGRAM_PATH, content: serializeProgram(competing) }],
          'concurrent Clara edit',
        );
      }
      return commit(changes, message, expectedVersion);
    };

    const conflict = await board.refuse(programSave, PERSON, {
      program: staleCandidate,
      version: read.version,
    });

    expect(injectConcurrentCommit).toBe(false);
    // The engine retries the board-version conflict. On retry the operation sees the newer
    // portfolio tag and refuses the caller's original version as a stale edit.
    expect(conflict.code).toBe('STALE_EDIT');
    expect((await board.run(programGet, PERSON)).value.program.items).toEqual(competing.items);
  });

  it('refuses invalid references and never overwrites malformed input on read', async () => {
    const board = testBoard();
    const bad = {
      version: 1,
      items: [{ id: 'a', title: 'A', kind: 'task', parent_id: 'missing' }],
      sources: [],
      relationships: [],
    };
    expect((await board.refuse(programSave, PERSON, { program: bad })).code).toBe('INVALID_INPUT');
    expect(await board.storage.read(PROGRAM_PATH)).toBeNull();
    await board.storage.commit(
      [{ type: 'write', path: PROGRAM_PATH, content: '{broken' }],
      'bad fixture',
    );
    expect((await board.refuse(programGet, PERSON)).code).toBe('INVALID_INPUT');
    const damaged = await board.storage.read(PROGRAM_PATH);
    expect(
      (
        await board.refuse(programSave, PERSON, {
          program: { version: 1, items: [], sources: [], relationships: [] },
          version: damaged?.tag,
        })
      ).code,
    ).toBe('INVALID_INPUT');
    expect((await board.storage.read(PROGRAM_PATH))?.content).toBe('{broken');
  });

  it('does not let an agent replace the entire portfolio', async () => {
    const board = testBoard();
    const program = { version: 1, items: [], sources: [], relationships: [] };
    expect((await board.refuse(programSave, AGENT, { program })).code).toBe('PERSON_ONLY');
    expect(await board.storage.read(PROGRAM_PATH)).toBeNull();
  });

  it('rejects removal of records or unknown extension data from a whole-file save', async () => {
    const board = testBoard();
    const program = {
      version: 1,
      items: [{ id: 'a', title: 'A', kind: 'task', extra: { retained: 1 } }],
      sources: [{ id: 's', title: 'Source' }],
      relationships: [],
      extension: { preserved: true },
    };
    await board.run(programSave, PERSON, { program });
    const current = (await board.run(programGet, PERSON)).value;
    const version = current.version;
    const missingRecord = { ...current.program, items: [] };
    expect(
      (await board.refuse(programSave, PERSON, { program: missingRecord, version })).code,
    ).toBe('INVALID_INPUT');
    const missingExtension = {
      ...current.program,
      items: current.program.items.map(({ extra: _extra, ...item }) => item),
    };
    expect(
      (await board.refuse(programSave, PERSON, { program: missingExtension, version })).code,
    ).toBe('INVALID_INPUT');
    const withoutSources = { ...current.program } as Record<string, unknown>;
    delete withoutSources.sources;
    expect(
      (await board.refuse(programSave, PERSON, { program: withoutSources, version })).code,
    ).toBe('INVALID_INPUT');
    expect((await board.run(programGet, PERSON)).value.program).toEqual(current.program);
  });

  it('rejects unsupported raw keys before the schema can discard them', async () => {
    const board = testBoard();
    const raw = JSON.parse(
      '{"program":{"version":1,"items":[],"sources":[],"relationships":[],"__proto__":{"not":"safe"}}}',
    );
    expect((await board.refuse(programSave, PERSON, raw)).code).toBe('INVALID_INPUT');
    expect(await board.storage.read(PROGRAM_PATH)).toBeNull();
  });

  it('rejects SDK values that JSON would silently change', async () => {
    const board = testBoard();
    const program = { version: 1, items: [], sources: [], relationships: [], extra: Number.NaN };
    expect((await board.refuse(programSave, PERSON, { program })).code).toBe('INVALID_INPUT');
    expect(await board.storage.read(PROGRAM_PATH)).toBeNull();
  });

  it('treats reordered extension object keys as unchanged data', async () => {
    const board = testBoard();
    const program = {
      version: 1,
      items: [{ id: 'a', title: 'A', kind: 'task', extension: { x: 1, y: 2 } }],
      sources: [],
      relationships: [],
    };
    await board.run(programSave, PERSON, { program });
    const current = (await board.run(programGet, PERSON)).value;
    const changed = {
      ...current.program,
      items: current.program.items.map((item) => ({
        ...item,
        title: 'Updated',
        extension: { y: 2, x: 1 },
      })),
    };
    expect(
      (await board.run(programSave, PERSON, { program: changed, version: current.version }))
        .changed,
    ).toBe(true);
  });

  it('previews a safe union without writing and rejects conflicts and stale previews', async () => {
    const board = testBoard();
    const current = {
      version: 1,
      items: [{ id: 'parent', title: 'Parent', kind: 'program', child_inventory: 'unknown' }],
      sources: [],
      relationships: [],
    };
    await board.run(programSave, PERSON, { program: current });
    const first = (await board.run(programGet, PERSON)).value;
    const incoming = {
      version: 1,
      items: [{ id: 'child', title: 'Child', kind: 'task', parent_id: 'parent' }],
      sources: [],
      relationships: [],
    };
    const proposal = (
      await board.run(programPreviewImport, PERSON, {
        text: JSON.stringify(incoming),
        version: first.version,
      })
    ).value;
    expect(proposal.applicable).toBe(true);
    expect(proposal.counts.items.added).toBe(1);
    expect(proposal.merged?.items).toHaveLength(2);
    expect((await board.run(programGet, PERSON)).value.program.items).toHaveLength(1);

    const conflict = {
      ...incoming,
      items: [{ id: 'parent', title: 'Different', kind: 'program' }],
    };
    const rejected = (
      await board.run(programPreviewImport, PERSON, {
        text: JSON.stringify(conflict),
        version: first.version,
      })
    ).value;
    expect(rejected.applicable).toBe(false);
    expect(rejected.merged).toBeUndefined();
    expect(rejected.issues[0]?.code).toBe('record_conflict');

    await board.run(programSave, PERSON, { program: proposal.merged, version: first.version });
    expect(
      (
        await board.refuse(programPreviewImport, PERSON, {
          text: JSON.stringify(incoming),
          version: first.version,
        })
      ).code,
    ).toBe('STALE_EDIT');
  });
});
