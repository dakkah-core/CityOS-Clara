/**
 * Opt-in, synthetic-only Clara → local OpenCodex smoke test.
 * No real board is opened and no provider configuration is changed.
 */
import { mkdtemp, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { programProject, programSave } from '../../library/ops/program.js';
import { openCodexFromEnv } from '../../server/assistant/open-codex.js';
import { ProviderFailure } from '../../server/assistant/provider.js';
import { ProgramAssistantService } from '../../server/assistant/service.js';
import { PERSON, testBoard } from '../../test/helpers/board.js';

if (!process.argv.includes('--allow-local-probe')) {
  console.error('Pass --allow-local-probe to send a synthetic request to the local gateway.');
  process.exitCode = 2;
} else {
  const home = await mkdtemp(join(tmpdir(), 'clara-synthetic-smoke-'));
  try {
    const board = testBoard();
    await board.run(programSave, PERSON, {
      program: {
        version: 1,
        items: [
          {
            id: 'synthetic-work',
            title: 'Synthetic work item',
            kind: 'task',
            child_inventory: 'complete',
            schedule_state: 'unscheduled',
          },
        ],
        sources: [],
        relationships: [],
      },
    });
    const service = new ProgramAssistantService(openCodexFromEnv(process.env), home);
    const status = await service.chooseModel('gpt-6-luna', null);
    const projection = (await board.run(programProject, PERSON, {})).value;
    const before = board.storage.snapshot();
    const events: string[] = [];
    for await (const event of service.program(
      { session: board.session, actor: PERSON },
      {
        item_id: 'synthetic-work',
        question:
          'Synthetic test only. Suggest a schedule starting 2027-01-10 and explain the assumption.',
        expected_board_key: projection.board_key,
        expected_board_version: projection.board_version,
        expected_portfolio_file_tag: projection.portfolio_file_tag,
        expected_model: status.selected_model,
        expected_preference_tag: status.preference_tag,
        acknowledged: true,
      },
      new AbortController().signal,
    ))
      events.push(event.type);
    console.log(
      JSON.stringify({
        model: 'gpt-6-luna',
        events,
        completed: events.includes('completed'),
        proposal: events.includes('proposal'),
        board_unchanged: JSON.stringify(before) === JSON.stringify(board.storage.snapshot()),
      }),
    );
  } catch (error) {
    console.log(
      JSON.stringify({
        failure: error instanceof ProviderFailure ? error.code : 'HARNESS_OR_UNCLASSIFIED',
        detail: error instanceof ProviderFailure ? error.message : undefined,
      }),
    );
    process.exitCode = 1;
  } finally {
    if (
      dirname(resolve(home)) === resolve(tmpdir()) &&
      home.split(/[\\/]/u).at(-1)?.startsWith('clara-synthetic-smoke-')
    ) {
      await unlink(join(home, 'assistant', 'model-provider.json')).catch(() => undefined);
      await rmdir(join(home, 'assistant')).catch(() => undefined);
      await rmdir(home).catch(() => undefined);
    } else {
      process.exitCode = 1;
    }
  }
}
