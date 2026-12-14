import { describe, expect, it } from 'vitest';
import { execute } from '../../../library/ops/engine.js';
import {
  configGet,
  configSet,
  projectMigrate,
  projectShow,
  viewDelete,
  viewList,
  viewSave,
} from '../../../library/ops/project.js';
import { sprintCreate, sprintStart } from '../../../library/ops/sprints.js';
import { ticketArchive } from '../../../library/ops/tickets.js';
import { ticketClaim } from '../../../library/ops/workflow.js';
import type { Storage } from '../../../library/storage/types.js';
import { AGENT, PERSON, testBoard } from '../../helpers/board.js';

describe('project.show', () => {
  it('counts the board by status and names the active sprint', async () => {
    const board = testBoard();
    await board.run(sprintCreate, PERSON, { name: 'Sign-in week' });
    const claimed = await board.create('Email links', { sprint: 'S1' });
    await board.create('Sessions', { status: 'backlog' });
    const gone = await board.create('Old');
    await board.run(ticketArchive, PERSON, { id: gone });
    await board.run(sprintStart, PERSON, { id: 'S1' });
    await board.run(ticketClaim, AGENT, { id: claimed });

    const { value } = await board.run(projectShow, AGENT, {});
    expect(value).toMatchObject({
      key: 'GEN',
      name: 'Genesis',
      people: ['sherwin', 'bharat'],
      review: { mode: 'human', reviewer: null },
      tickets: 2,
      archived: 1,
      counts: { backlog: 1, todo: 0, in_progress: 1, blocked: 0, in_review: 0, done: 0 },
      active_sprint: { id: 'S1', name: 'Sign-in week' },
      problems: [],
    });
  });

  it('lists the files it could not read instead of failing', async () => {
    const board = testBoard();
    await board.create('Fine');
    await board.storage.commit(
      [{ type: 'write', path: 'tickets/GEN-7.md', content: '---\ntitle: [unclosed\n---\n' }],
      'a bad merge',
    );
    const { value } = await board.run(projectShow, PERSON, {});
    expect(value.tickets).toBe(1);
    expect(value.active_sprint).toBeUndefined();
    expect(value.problems.map((problem) => problem.path)).toEqual(['tickets/GEN-7.md']);
  });
});

describe('project.migrate', () => {
  it('does nothing to a board in the current format', async () => {
    const board = testBoard();
    const result = await board.run(projectMigrate, PERSON, {});
    expect(result.value).toEqual({ from: 1, to: 1, steps: [], files: [] });
    expect(result.changed).toBe(false);
  });

  it('is for people and agents, from the command line or the SDK', async () => {
    expect(projectMigrate.callers).toEqual(['person', 'agent']);
    expect(projectMigrate.doors).toEqual(['cli', 'sdk']);
  });
});

describe('config.get and config.set', () => {
  it('shows every setting with its default', async () => {
    const { value } = await testBoard().run(configGet, AGENT, {});
    expect(value.config).toMatchObject({ key: 'GEN', stale_after_minutes: expect.any(Number) });
  });

  it('sets one setting by its dotted name, and records the old and new value', async () => {
    const board = testBoard();
    const { value } = await board.run(configSet, PERSON, { key: 'review.mode', value: 'agent' });
    expect(value.config.review).toEqual({ mode: 'agent', reviewer: null });
    expect((await board.events()).at(-1)).toMatchObject({
      kind: 'config_changed',
      actor: PERSON,
      data: { setting: 'review.mode', old_value: 'human', new_value: 'agent' },
    });
    expect(board.storage.snapshot()['config.json']).toContain('"mode": "agent"');
  });

  it('accepts a matching board version and refuses a stale whole-routing edit', async () => {
    const board = testBoard({ routing: [{ agent: 'claude', model: 'opus' }] });
    const version = await board.storage.version();
    await board.run(configSet, PERSON, {
      key: 'routing',
      value: [{ agent: 'claude', model: 'sonnet' }],
      expected_version: version,
    });
    const before = board.storage.snapshot()['config.json'];
    const refused = await board.refuse(configSet, PERSON, {
      key: 'routing',
      value: [{ agent: 'codex', model: 'other' }],
      expected_version: version,
    });
    expect(refused.code).toBe('STALE_EDIT');
    expect(board.storage.snapshot()['config.json']).toBe(before);
  });

  it('checks the original version again after a competing commit wins the race', async () => {
    const board = testBoard({ routing: [{ agent: 'claude', model: 'opus' }] });
    const version = await board.storage.version();
    const winner = JSON.parse(board.storage.snapshot()['config.json'] as string);
    winner.routing = [{ agent: 'codex', model: 'winner', future_field: 'keep' }];
    let raced = false;
    const storage: Storage = {
      ...board.storage,
      async commit(changes, message, expected) {
        if (!raced) {
          raced = true;
          await board.storage.commit(
            [{ type: 'write', path: 'config.json', content: `${JSON.stringify(winner)}\n` }],
            'a competing edit',
          );
        }
        return board.storage.commit(changes, message, expected);
      },
    };
    await expect(
      execute(configSet, { ...board.session, storage }, PERSON, {
        key: 'routing',
        value: [{ agent: 'claude', model: 'loser' }],
        expected_version: version,
      }),
    ).rejects.toMatchObject({ code: 'STALE_EDIT' });
    expect(JSON.parse(board.storage.snapshot()['config.json'] as string).routing).toEqual([
      { agent: 'codex', model: 'winner', future_field: 'keep' },
    ]);
    expect(board.sleeps).toHaveLength(1);
  });

  it('lets an agent change settings, but not who approves work (D-157)', async () => {
    const board = testBoard();
    await board.run(configSet, AGENT, { key: 'wip_limits.in_progress', value: 2 });
    for (const key of ['review.mode', 'review.reviewer']) {
      const refused = await board.refuse(configSet, AGENT, { key, value: 'agent' });
      expect(refused.code, key).toBe('PERSON_ONLY');
    }
    const whole = await board.refuse(configSet, AGENT, { key: 'review', unset: true });
    expect(whole.code).toBe('PERSON_ONLY');
    expect(board.storage.snapshot()['config.json']).not.toContain('"mode": "agent"');
  });

  it('keeps an agent working in a run Clara started from changing settings (D-157)', async () => {
    const board = testBoard();
    board.session.run = '01JAAAAAAAAAAAAAAAAAAAAAAA';
    const refused = await board.refuse(configSet, AGENT, {
      key: 'conductor.max_turns',
      value: 500,
    });
    expect(refused.code).toBe('PERSON_ONLY');
    expect(refused.message).toContain('working in a run Clara started');
    await board.run(configSet, PERSON, { key: 'wip_limits.in_progress', value: 2 });
  });

  it('lets an agent change the checks, unless they approve work (D-157)', async () => {
    const checks = [{ name: 'test', run: 'npm test' }];
    await testBoard().run(configSet, AGENT, { key: 'checks', value: checks });
    const gates = testBoard({ review: { mode: 'gates', reviewer: null } });
    const refused = await gates.refuse(configSet, AGENT, { key: 'checks', value: checks });
    expect(refused.code).toBe('PERSON_ONLY');
    expect(refused.message).toContain('review.mode: gates');
    await gates.run(configSet, PERSON, { key: 'checks', value: checks });
  });

  it('creates and removes nested settings', async () => {
    const board = testBoard();
    await board.run(configSet, PERSON, { key: 'wip_limits.in_progress', value: 3 });
    expect((await board.run(configGet, PERSON, {})).value.config.wip_limits).toEqual({
      in_progress: 3,
    });
    await board.run(configSet, PERSON, { key: 'wip_limits.in_progress', unset: true });
    expect((await board.run(configGet, PERSON, {})).value.config.wip_limits).toEqual({});
    expect((await board.events()).at(-1)?.data).toEqual({
      setting: 'wip_limits.in_progress',
      old_value: 3,
      new_value: null,
    });
  });

  it('does nothing when the value is already set, or when unsetting what is not there', async () => {
    const board = testBoard();
    expect(
      (await board.run(configSet, PERSON, { key: 'review.mode', value: 'human' })).changed,
    ).toBe(false);
    expect(
      (await board.run(configSet, PERSON, { key: 'notify_later.channel', unset: true })).changed,
    ).toBe(false);
  });

  it('checks the whole file before it writes, and says what is wrong', async () => {
    const board = testBoard();
    const error = await board.refuse(configSet, PERSON, { key: 'review.mode', value: 'robots' });
    expect(error.code).toBe('INVALID_INPUT');
    expect(error.message).toContain('review.mode');
    expect(error.details).toEqual({ key: 'review.mode' });
  });

  it('refuses a routing rule whose query does not parse, and only when the rules change', async () => {
    const board = testBoard();
    await board.run(configSet, PERSON, {
      key: 'routing',
      value: [{ when: 'label:docs', agent: 'claude' }, { agent: 'codex' }],
    });
    const error = await board.refuse(configSet, PERSON, {
      key: 'routing',
      value: [
        { when: 'label:docs', agent: 'claude' },
        { when: 'status:(', agent: 'codex' },
      ],
    });
    expect(error.code).toBe('INVALID_QUERY');
    expect(error.message).toContain('Routing rule 2');
    expect(error.details).toMatchObject({ key: 'routing', rule: 2, when: 'status:(' });
    expect(
      (await board.refuse(configSet, PERSON, { key: 'routing.1.when', value: 'is:' })).code,
    ).toBe('INVALID_QUERY');
    // A rule broken by hand in the file holds up only changes to the rules.
    const file = JSON.parse(board.storage.snapshot()['config.json'] as string);
    file.routing[0].when = 'status:(';
    await board.storage.commit(
      [{ type: 'write', path: 'config.json', content: `${JSON.stringify(file, null, 2)}\n` }],
      'a hand edit',
    );
    await board.run(configSet, PERSON, { key: 'review.mode', value: 'agent' });
    expect(
      (await board.refuse(configSet, PERSON, { key: 'routing.1.agent', value: 'gemini' })).code,
    ).toBe('INVALID_QUERY');
  });

  it('refuses the key and the version, prototype tricks, and names that are not settings', async () => {
    const board = testBoard();
    for (const key of [
      'key',
      'version',
      '__proto__.polluted',
      'review.constructor',
      'Review.Mode',
      'review..mode',
      'review.mode ',
    ]) {
      const error = await board.refuse(configSet, PERSON, { key, value: 'x' });
      expect(error.code, key).toBe('INVALID_INPUT');
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(board.storage.messages).toEqual([]);
  });

  it('refuses a name that is not a setting, and says the one meant (CLA-39)', async () => {
    const board = testBoard();
    for (const [key, value, name, hint] of [
      ['revew.mode', 'gates', 'revew', 'Did you mean review.mode?'],
      ['review.mod', 'agent', 'review.mod', 'Did you mean review.mode?'],
      ['stale_after_minute', 5, 'stale_after_minute', 'Did you mean stale_after_minutes?'],
      ['wip_limit.in_progress', 1, 'wip_limit', 'Did you mean wip_limits.in_progress?'],
      ['theme.accent', 'teal', 'theme', 'Run `clara config` to see every setting.'],
      ['checks.first.run', 'npm test', 'checks.first', 'checks is a list: name an item by'],
    ] as const) {
      const error = await board.refuse(configSet, PERSON, { key, value });
      expect(error.code, key).toBe('INVALID_INPUT');
      expect(error.message, key).toBe(`There is no setting "${name}".`);
      expect(error.hint, key).toContain(hint);
      expect(error.details, key).toEqual({ key });
    }
    expect(board.storage.messages).toEqual([]);
  });

  it('refuses a value in JSON that carries a key Clara does not know', async () => {
    const board = testBoard();
    const error = await board.refuse(configSet, PERSON, {
      key: 'review',
      value: { mod: 'agent' },
    });
    expect(error.message).toBe('There is no setting "review.mod".');
    expect(error.hint).toContain('Did you mean review.mode?');
    const checks = await board.refuse(configSet, PERSON, {
      key: 'checks',
      value: [{ name: 'test', run: 'npm test', timout_s: 60 }],
    });
    expect(checks.message).toBe('There is no setting "checks.0.timout_s".');
    expect(board.storage.messages).toEqual([]);
  });

  it("keeps a newer Clara's settings through a change, and removes one when asked", async () => {
    const review = { mode: 'human' as const, reviewer: null, quorum: 2 };
    const board = testBoard({ review, extra: { theme: { accent: 'teal' } } });
    await board.run(configSet, PERSON, { key: 'review.mode', value: 'agent' });
    expect(JSON.parse(board.storage.snapshot()['config.json'] as string)).toMatchObject({
      review: { mode: 'agent', quorum: 2 },
      theme: { accent: 'teal' },
    });
    // Changing one is left to the Clara that knows what it takes.
    const error = await board.refuse(configSet, PERSON, { key: 'review.quorum', value: 3 });
    expect(error.message).toBe('There is no setting "review.quorum".');
    await board.run(configSet, PERSON, { key: 'review.quorum', unset: true });
    await board.run(configSet, PERSON, { key: 'theme', unset: true });
    const written = JSON.parse(board.storage.snapshot()['config.json'] as string);
    expect(written.review).toEqual({ mode: 'agent', reviewer: null });
    expect(written.theme).toBeUndefined();
  });

  it('wants a value or unset, not both and not neither', async () => {
    const board = testBoard();
    for (const input of [
      { key: 'review.mode' },
      { key: 'review.mode', value: 'agent', unset: true },
    ]) {
      expect((await board.refuse(configSet, PERSON, input)).code).toBe('INVALID_INPUT');
    }
  });

  it('is for people', async () => {
    const error = await testBoard().refuse(configSet, AGENT, {
      key: 'review.mode',
      value: 'agent',
    });
    expect(error.code).toBe('PERSON_ONLY');
  });
});

describe('views', () => {
  it('saves, lists and deletes a view', async () => {
    const board = testBoard();
    const { value } = await board.run(viewSave, PERSON, {
      name: 'my-bugs',
      query: 'type:bug assignee:me',
      group_by: 'priority',
    });
    expect(value.view).toEqual({
      name: 'my-bugs',
      query: 'type:bug assignee:me',
      layout: 'board',
      group_by: 'priority',
    });
    await board.run(viewSave, PERSON, {
      name: 'agents',
      query: 'assignee:agent:*',
      layout: 'list',
    });
    const listed = await board.run(viewList, AGENT, {});
    expect(listed.value.views.map((view) => view.name)).toEqual(['agents', 'my-bugs']);

    const deleted = await board.run(viewDelete, PERSON, { name: 'my-bugs' });
    expect(deleted.value.deleted).toBe(true);
    expect(Object.keys(board.storage.snapshot())).not.toContain('views/my-bugs.json');
    expect((await board.events()).map((event) => event.kind)).toEqual([
      'view_saved',
      'view_saved',
      'view_deleted',
    ]);
  });

  it('does nothing when saving the same view or deleting a missing one', async () => {
    const board = testBoard();
    await board.run(viewSave, PERSON, { name: 'bugs', query: 'type:bug' });
    expect((await board.run(viewSave, PERSON, { name: 'bugs', query: 'type:bug' })).changed).toBe(
      false,
    );
    const missing = await board.run(viewDelete, PERSON, { name: 'nope' });
    expect(missing.value.deleted).toBe(false);
    expect(missing.changed).toBe(false);
  });

  it('refuses a query it cannot read, and a name that is not a slug', async () => {
    const board = testBoard();
    expect((await board.refuse(viewSave, PERSON, { name: 'bad', query: 'status:(' })).code).toBe(
      'INVALID_QUERY',
    );
    for (const name of ['../config', 'My View', '']) {
      expect((await board.refuse(viewSave, PERSON, { name, query: '' })).code).toBe(
        'INVALID_INPUT',
      );
    }
  });
});
