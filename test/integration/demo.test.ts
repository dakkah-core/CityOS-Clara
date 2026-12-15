/**
 * Demo 1 end to end (A6, D-111): the shipped template made into a repository with a board,
 * and worked by the real work loop with the scripted agent, while the demo plays the lead.
 * Every scripted ticket is merged, one agent asks its question and is answered, LED-5's
 * first try fails its checks and the second passes, and the checks pass on main at the end.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  type DemoNotice,
  driveDemo,
  isDemoStuck,
  type PreparedDemo,
  prepareDemo,
} from '../../library/conductor/demo.js';
import { isClaraError } from '../../library/errors.js';
import { parseCriteria } from '../../library/format/body.js';
import { execute } from '../../library/ops/engine.js';
import { loadBoard } from '../../library/ops/load.js';
import { ticketAnswer, ticketApprove } from '../../library/ops/workflow.js';
import { claraMcpFromSource, DEMO_TEMPLATE, demoAgentFromSource } from '../helpers/agents.js';
import { tempDir } from '../helpers/tmp.js';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function drive(
  demo: PreparedDemo,
  notices: DemoNotice[],
  change: Partial<Parameters<typeof driveDemo>[1]> = {},
) {
  return driveDemo(demo, {
    env: { ...process.env, NO_COLOR: '1' },
    template: DEMO_TEMPLATE,
    agent: demoAgentFromSource(),
    mcp: (env) => claraMcpFromSource(env),
    pace: 0,
    pause: 0,
    pollMs: 100,
    timeoutMs: 150_000,
    onNotice: (notice) => notices.push(notice),
    ...change,
  });
}

describe('the demo', { timeout: 180_000 }, () => {
  it('makes a repository with the project and its board, apart from the person’s', async () => {
    const tmp = tempDir('clara-tmp-');
    for (const name of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(name, tmp);
    try {
      const day = () => new Date().toISOString().slice(0, 10);
      const before = day();
      const demo = await prepareDemo(DEMO_TEMPLATE);
      // The day the demo ran, which is one of these two if it ran over midnight.
      const days = [before, day()];
      expect(demo.dir.startsWith(realpathSync.native(tmp))).toBe(true);
      expect(git(demo.root, 'log', '--format=%an: %s')).toBe(
        'Mira Okafor: Plan the first release on a Clara board\nMira Okafor: LED-1: Parse amounts into integer cents',
      );
      expect(git(demo.root, 'status', '--porcelain')).toBe('');
      // The person's git settings stay theirs: no signing, and none of their hooks.
      expect(git(demo.root, 'config', 'commit.gpgsign')).toBe('false');
      const board = await loadBoard(demo.session.storage);
      expect([...board.tickets.values()].map((t) => [t.id, t.status])).toEqual([
        ['LED-1', 'done'],
        ['LED-2', 'todo'],
        ['LED-3', 'todo'],
        ['LED-4', 'todo'],
        ['LED-5', 'todo'],
        ['LED-6', 'todo'],
        ['LED-7', 'backlog'],
        ['LED-8', 'todo'],
      ]);
      expect([...board.agents.keys()].sort()).toEqual(['atlas', 'juniper', 'sage']);
      // The release is the active sprint, from today, holding every open ticket but the
      // backlog's, so the sprint and graph views show the work as it lands.
      const sprints = [...board.sprints.values()];
      expect(sprints).toHaveLength(1);
      const sprint = sprints[0];
      expect(sprint).toMatchObject({ id: 'S1', name: 'First release', status: 'active' });
      expect(days).toContain(sprint?.start);
      expect(Date.parse(sprint?.end ?? '') - Date.parse(sprint?.start ?? '')).toBe(9 * 86_400_000);
      expect(sprint?.commitment?.tickets).toEqual([
        'LED-2',
        'LED-3',
        'LED-4',
        'LED-5',
        'LED-6',
        'LED-8',
      ]);
      expect([...board.tickets.values()].filter((t) => t.sprint === 'S1').map((t) => t.id)).toEqual(
        ['LED-2', 'LED-3', 'LED-4', 'LED-5', 'LED-6', 'LED-8'],
      );
      demo.remove();
      expect(existsSync(demo.dir)).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('leaves nothing behind when the template is broken', async () => {
    const tmp = tempDir('clara-tmp-');
    for (const name of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(name, tmp);
    try {
      // A template with the script but not the project.
      const broken = tempDir('clara-template-');
      mkdirSync(join(broken, 'work'));
      copyFileSync(join(DEMO_TEMPLATE, 'demo.json'), join(broken, 'demo.json'));
      await expect(prepareDemo(broken)).rejects.toThrow();
      expect(readdirSync(tmp).filter((name) => name.startsWith('clara-demo-'))).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('works every scripted ticket to main, through a question and a failed check', async () => {
    const demo = await prepareDemo(DEMO_TEMPLATE);
    const person = tempDir('clara-person-');
    try {
      const notices: DemoNotice[] = [];
      const checks = await drive(demo, notices, {
        env: { ...process.env, NO_COLOR: '1', CLARA_HOME: person },
      });
      expect(checks.map((check) => [check.name, check.passed])).toEqual([['test', true]]);

      const board = await loadBoard(demo.session.storage);
      expect([...board.tickets.values()].map((t) => [t.id, t.status])).toEqual([
        ['LED-1', 'done'],
        ['LED-2', 'done'],
        ['LED-3', 'done'],
        ['LED-4', 'done'],
        ['LED-5', 'done'],
        ['LED-6', 'done'],
        ['LED-7', 'backlog'],
        ['LED-8', 'todo'],
      ]);
      expect(parseCriteria(board.tickets.get('LED-4')?.body ?? '').map((c) => c.done)).toEqual([
        true,
        true,
        true,
        true,
      ]);

      // The lead answered the one question, and merged each ticket after it was approved.
      const lead = notices.filter((notice) => notice.type !== 'work');
      expect(lead.filter((notice) => notice.type === 'answered')).toEqual([
        {
          type: 'answered',
          ticket: 'LED-4',
          answer: expect.stringContaining('The first people in the list'),
        },
      ]);
      const landed = lead.flatMap((notice) =>
        notice.type === 'landed' ? [[notice.ticket, notice.landed.how]] : [],
      );
      expect(landed.map(([ticket]) => ticket).sort()).toEqual([
        'LED-2',
        'LED-3',
        'LED-4',
        'LED-5',
        'LED-6',
      ]);
      expect(new Set(landed.map(([, how]) => how))).toEqual(new Set(['merge']));
      // LED-6 waits for LED-4, which waited for an answer, so it lands last.
      expect(landed.at(-1)?.[0]).toBe('LED-6');
      expect(lead.at(-1)?.type).toBe('finished');

      // LED-5's first try failed the checks, and the agent tried again in the same session.
      const again = notices.flatMap((notice) =>
        notice.type === 'work' &&
        notice.notice.type === 'run' &&
        notice.notice.ticket === 'LED-5' &&
        notice.notice.notice.type === 'attempt'
          ? [notice.notice.notice]
          : [],
      );
      expect(again).toEqual([
        { type: 'attempt', n: 1, why: 'start' },
        { type: 'attempt', n: 2, why: 'checks' },
      ]);

      // Main holds each agent's commits, and the lead's merges of them.
      const history = git(demo.root, 'log', '--format=%an: %s', 'main');
      for (const line of [
        'juniper: LED-5: Give leftover cents to the largest remainders',
        'atlas: LED-6: Add a ledger split command',
        'Mira Okafor: Merge LED-6: Add a `ledger split` command',
      ]) {
        expect(history).toContain(line);
      }
      // Nothing of the person's was touched: the demo's trust and worktrees are its own.
      expect(readdirSync(person)).toEqual([]);
    } finally {
      demo.remove();
    }
  });

  it('merges what a person approves on the board’s page, and takes their answer', async () => {
    const demo = await prepareDemo(DEMO_TEMPLATE);
    const stop = new AbortController();
    // The person at the page, quicker than the scripted lead: as the server does, they act
    // as the lead, answering the question their own way and approving each ticket in review.
    const person = (async () => {
      while (!stop.signal.aborted) {
        const board = await loadBoard(demo.session.storage);
        for (const { id, status } of board.tickets.values()) {
          if (status === 'blocked') {
            try {
              await execute(ticketAnswer, demo.session, demo.lead, {
                id,
                answer: 'Whoever is first in the list.',
              });
            } catch (error) {
              // The demo can move a ticket between this poll and the answer operation. That
              // status conflict is an expected race for this concurrent person actor.
              if (!isClaraError(error) || error.code !== 'ANSWER_STATUS') throw error;
            }
          } else if (status === 'in_review') {
            try {
              await execute(ticketApprove, demo.session, demo.lead, { id });
            } catch (error) {
              if (!isClaraError(error) || error.code !== 'APPROVE_STATUS') throw error;
            }
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    })();
    try {
      const notices: DemoNotice[] = [];
      const checks = await drive(demo, notices, { pause: 1_500 });
      stop.abort();
      await person;
      expect(checks.map((check) => [check.name, check.passed])).toEqual([['test', true]]);
      // The scripted lead neither answered nor approved; it merged what the person approved.
      const lead = notices.filter((notice) => notice.type !== 'work');
      expect(lead.filter((notice) => notice.type !== 'landed').map((n) => n.type)).toEqual([
        'finished',
      ]);
      const landed = lead.flatMap((notice) =>
        notice.type === 'landed' ? [[notice.ticket, notice.landed.how]] : [],
      );
      expect(landed.sort()).toEqual(
        ['LED-2', 'LED-3', 'LED-4', 'LED-5', 'LED-6'].map((id) => [id, 'merge']),
      );
      // LED-6 builds on LED-4, which the person answered and approved: the checks above
      // pass on main only because LED-6 waited for LED-4 to be merged, not just approved.
      expect(git(demo.root, 'log', '--format=%s', 'main')).toContain(
        'LED-4: Split a bill evenly, extra cents to the first people',
      );
    } finally {
      stop.abort();
      await person;
      demo.remove();
    }
  });

  it('stops when asked, part way through', async () => {
    const demo = await prepareDemo(DEMO_TEMPLATE);
    try {
      const controller = new AbortController();
      const notices: DemoNotice[] = [];
      const checks = await drive(demo, notices, {
        signal: controller.signal,
        pace: 200,
        onNotice(notice) {
          notices.push(notice);
          if (notice.type === 'work' && notice.notice.type === 'run') controller.abort();
        },
      });
      expect(checks).toEqual([]);
      expect(notices.some((notice) => notice.type === 'finished')).toBe(false);
    } finally {
      demo.remove();
    }
  });

  it('starts nothing when it was stopped before it began', async () => {
    const demo = await prepareDemo(DEMO_TEMPLATE);
    try {
      const notices: DemoNotice[] = [];
      const checks = await drive(demo, notices, { signal: AbortSignal.abort() });
      expect(checks).toEqual([]);
      expect(
        notices.filter((notice) => notice.type === 'work' && notice.notice.type === 'run'),
      ).toEqual([]);
      const board = await loadBoard(demo.session.storage);
      expect(board.tickets.get('LED-2')?.status).toBe('todo');
    } finally {
      demo.remove();
    }
  });

  it('says which tickets are where when it runs out of time', async () => {
    const demo = await prepareDemo(DEMO_TEMPLATE);
    try {
      const failure = await drive(demo, [], { pace: 10_000, timeoutMs: 300 }).catch(
        (error: unknown) => error,
      );
      expect(isDemoStuck(failure)).toBe(true);
      expect((failure as Error).message).toMatch(/did not finish in 0 s: LED-2 is \w+/);
    } finally {
      demo.remove();
    }
  });
});
