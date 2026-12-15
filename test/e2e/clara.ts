/**
 * What every journey stands on: a board made with the real CLI, a real `clara serve` on it,
 * and a page that opened the link the server printed. Nothing here talks to the server
 * behind the page's back except `board.clara`, which is the CLI a teammate or an agent runs
 * in the same folder.
 *
 * The board is seeded once per worker and copied for each test, so a test may change
 * anything without another test seeing it. Git and Clara read nothing from this machine's
 * own settings: each copy has its own `CLARA_HOME` and an empty global git config.
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { test as base, expect, type Page } from '@playwright/test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(ROOT, 'dist', 'cli.js');
/** E1's fake agent, which never ships: a stand-in for Claude Code that spends nothing. */
const FAKE_AGENT = join(ROOT, 'test', 'fixtures', 'fake-agent.mjs');

/** The person the server acts for, as `clara serve` was started by them. */
export const ME = 'ada';

/**
 * The PATH Clara and git run with. On macOS, /usr/bin/git is a shim that asks xcrun where git
 * is, and inside a Playwright worker that costs about 150 ms a call against 6 ms for git itself;
 * landing an approval runs git a dozen times, so the real git goes first.
 */
const PATH = (() => {
  const path = process.env.PATH ?? '';
  if (process.platform !== 'darwin') return path;
  try {
    const git = execFileSync('xcrun', ['--find', 'git'], { encoding: 'utf8' }).trim();
    return `${dirname(git)}${delimiter}${path}`;
  } catch {
    return path;
  }
})();

interface Folder {
  root: string;
  board: string;
  home: string;
}

function environment(folder: Folder, actor: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PATH,
    CLARA_HOME: folder.home,
    CLARA_ACTOR: actor,
    NO_COLOR: '1',
    GIT_CONFIG_GLOBAL: join(folder.root, 'gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
  };
}

function run(
  folder: Folder,
  actor: string,
  command: string,
  args: readonly string[],
  extra: NodeJS.ProcessEnv = {},
): string {
  try {
    return execFileSync(command, args, {
      cwd: folder.board,
      env: { ...environment(folder, actor), ...extra },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    const failed = error as { stdout?: string; stderr?: string; message: string };
    throw new Error(
      `${command} ${args.join(' ')} failed as ${actor}:\n${failed.stderr ?? ''}${failed.stdout ?? ''}`,
    );
  }
}

const clara = (folder: Folder, actor: string, args: readonly string[]) =>
  run(folder, actor, process.execPath, [CLI, ...args]);
const git = (folder: Folder, args: readonly string[]) => run(folder, ME, 'git', args);

/**
 * A date some days from today, as Clara counts a sprint's days: in UTC, like `clara sprint`, the
 * burndown and the sprint view. A date in this machine's time zone is a day behind for part of
 * the day west of Greenwich, and the sprint was then on its second day in the page, which moved
 * its chart and its days left away from the baseline every evening.
 */
function day(offset: number): string {
  return new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
}

function makeFolder(prefix: string): Folder {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const folder = { root, board: join(root, 'board'), home: join(root, 'home') };
  writeFileSync(join(root, 'gitconfig'), '');
  return folder;
}

/** A ticket to add: its title and the `clara add` options it needs. */
type Seed = [title: string, ...options: string[]];

const SPRINT_1 = ['--sprint', '1', '--status', 'todo'];
const BACKLOG = ['--status', 'backlog'];

/** PAY-1 to PAY-12, in the order they get their ids. */
// biome-ignore format: one ticket to a line reads as the board it makes.
const TICKETS: readonly Seed[] = [
  ['Card payments', '-t', 'epic'],
  ['Refunds', '-t', 'epic'],
  ['Tokenise card numbers before they reach the API', '--epic', 'PAY-1', '-p', 'p0',
    '--points', '5', '-l', 'security,api', ...SPRINT_1, '--criteria', 'No card number is stored',
    '--criteria', 'Tokens expire after use', '--criteria', 'The vault is audited'],
  ['Retry failed webhooks with backoff', '--epic', 'PAY-1', '-p', 'p1', '--points', '3',
    '-l', 'webhooks', ...SPRINT_1],
  ['Show a receipt after checkout', '--epic', 'PAY-1', '-p', 'p2', '--points', '2', '-l', 'ui',
    ...SPRINT_1],
  ['Partial refunds from the dashboard', '--epic', 'PAY-2', '-p', 'p1', '--points', '5',
    '-l', 'ui,refunds', ...SPRINT_1, '--criteria', 'Refund any amount up to the charge',
    '--criteria', 'The customer gets an email'],
  ['Refund webhooks update the order', '--epic', 'PAY-2', '-p', 'p2', '--points', '3',
    '-l', 'webhooks', ...SPRINT_1],
  ['Flaky currency rounding test', '-t', 'bug', '-p', 'p1', '--points', '1', '-l', 'tests,ci',
    ...SPRINT_1, '--criteria', 'Rounding happens in one place'],
  ['Spike: compare 3DS providers', '-t', 'spike', '-p', 'p3', '--points', '1', '--sprint', '2',
    '--status', 'todo'],
  ['Document the payments API', '-t', 'chore', '-p', 'p3', '-l', 'docs', ...BACKLOG],
  ['Support Apple Pay', '--epic', 'PAY-1', '-p', 'p2', '--points', '8', ...BACKLOG],
  ['Rate-limit the refund endpoint', '--epic', 'PAY-2', '-p', 'p1', '-l', 'security', ...BACKLOG],
];

/** The money code PAY-8's branch changes, as the plan commit leaves it. */
const MONEY = `/** Rounds an amount in a currency's minor units to whole units of that currency. */
export function toMinor(amount: number, digits = 2): number {
  return Math.round(amount * 10 ** digits);
}

export function refundable(charged: number, refunded: number): number {
  return Math.round((charged - refunded) * 100) / 100;
}
`;

/** The same file on PAY-8's branch: one rounding rule, half to even, used everywhere. */
const MONEY_ROUNDED = `/** Rounds half to even, as card networks settle, so totals never drift by a cent. */
export function roundHalfEven(value: number): number {
  const floor = Math.floor(value);
  const rest = value - floor;
  if (rest > 0.5) return floor + 1;
  if (rest < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** Rounds an amount in a currency's minor units to whole units of that currency. */
export function toMinor(amount: number, digits = 2): number {
  return roundHalfEven(amount * 10 ** digits);
}

export function refundable(charged: number, refunded: number): number {
  return toMinor(charged - refunded) / 100;
}
`;

const MONEY_TEST = `import { expect, it } from 'vitest';
import { toMinor } from './money.js';

it('rounds half to even', () => {
  expect(toMinor(0.125)).toBe(12);
  expect(toMinor(0.135)).toBe(14);
});
`;

/** How the team works, carried in every agent's context pack. */
const CONVENTIONS = `# How we work on payments

- A card number never leaves the vault. Logs, fixtures and tickets hold tokens only.
- A change to money comes with a test of the halves and the edges it touches.
- Webhooks are idempotent: the same event handled twice changes nothing the second time.
- Name the ticket in every commit, as in \`PAY-3: exchange the token at checkout\`.
`;

/** A spec the team wrote before the refunds sprint. */
const REFUNDS_SPEC = `# Refunds

A shop refunds an order from the dashboard without writing to support.

## What a person can do

- Refund the whole charge, or any part of what is left of it.
- See each refund on the order, with who made it and when.

## Open questions

- Can a refund be larger than the charge, to cover shipping? PAY-6 waits for the answer.
`;

/** A decision written by hand, so accepted as it stands. */
const TOKENS_DECISION = `---
title: Card numbers are tokenised in the browser
labels: [security]
tickets: [PAY-3]
---

The card form posts straight to the vault and our API only ever sees a token. Keeping card
numbers off our servers keeps us out of most of PCI DSS, and a leaked log holds nothing to use.
`;

const IDEA = `# Payments

Take card payments and refunds without a person in the loop for the common case.

## Who it is for

Shops with one developer and no finance team.
`;

/**
 * A payments team's board on the first day of a sprint: an agent at work, an agent blocked
 * on a question for a person, work waiting for review, work done, and a backlog to plan.
 * The next ticket added is PAY-13.
 */
// biome-ignore format: each command kept to the lines a person would type it on.
function seed(): Folder {
  const folder = makeFolder('clara-e2e-seed-');
  run({ ...folder, board: folder.root }, ME, 'git', ['init', '-q', '-b', 'main', folder.board]);
  git(folder, ['config', 'user.name', 'Ada Lovelace']);
  git(folder, ['config', 'user.email', 'ada@example.invalid']);
  git(folder, ['config', 'commit.gpgsign', 'false']);
  const as = (actor: string, ...args: string[]) => clara(folder, actor, [...args, '--quiet']);
  const commit = (message: string) => {
    git(folder, ['add', '-A']);
    git(folder, ['commit', '-q', '-m', message]);
  };

  as(ME, 'init', '--yes', '--key', 'PAY', '--name', 'Payments');
  // The same board on every machine: init routes to an agent CLI it finds on the PATH, and the
  // sample board starts with no rule whatever is installed here.
  as(ME, 'config', 'routing', '[]');
  as(ME, 'config', 'people', '["ada","bharat"]');
  // Approved work is merged here, never sent to GitHub: the board has no remote.
  as(ME, 'config', 'conductor.on_approve', 'merge');
  as(ME, 'sprint', 'create', 'Checkout', '--goal', 'People can pay by card',
    '--start', day(0), '--end', day(13));
  as(ME, 'sprint', 'create', 'Refunds', '--goal', 'Refunds without a support ticket',
    '--start', day(14), '--end', day(27));
  for (const [title, ...options] of TICKETS) as(ME, 'add', title, ...options);
  as(ME, 'sprint', 'start', 'S1');
  writeFileSync(join(folder.board, '.clara', 'idea.md'), IDEA);
  mkdirSync(join(folder.board, '.clara', 'docs', 'decisions'), { recursive: true });
  writeFileSync(join(folder.board, '.clara', 'docs', 'conventions.md'), CONVENTIONS);
  writeFileSync(join(folder.board, '.clara', 'docs', 'refunds-spec.md'), REFUNDS_SPEC);
  writeFileSync(join(folder.board, '.clara', 'docs', 'decisions', 'card-tokens.md'),
    TOKENS_DECISION);
  mkdirSync(join(folder.board, 'src'));
  writeFileSync(join(folder.board, 'src', 'money.ts'), MONEY);
  commit('Plan the checkout sprint');

  as('agent:claude', 'claim', 'PAY-3');
  as('agent:claude', 'checkpoint', 'PAY-3',
    'Vault client written; wiring the token exchange into checkout', '--done', '1');
  as(ME, 'claim', 'PAY-4');
  as(ME, 'move', 'PAY-5', 'done');
  as('agent:codex', 'claim', 'PAY-6');
  as('agent:codex', 'block', 'PAY-6', 'The refund limit is not decided', '--question',
    'Can a refund be larger than the original charge, for example to cover shipping?');
  as('agent:claude', 'claim', 'PAY-8');
  as('agent:claude', 'checkpoint', 'PAY-8', 'Rounding now uses banker’s rounding in one place',
    '--done', '1');
  commit('Claude rounds in one place');
  // The work itself is on the ticket's branch, as an agent's worktree leaves it.
  git(folder, ['checkout', '-q', '-b', 'clara/PAY-8']);
  writeFileSync(join(folder.board, 'src', 'money.ts'), MONEY_ROUNDED);
  writeFileSync(join(folder.board, 'src', 'money.test.ts'), MONEY_TEST);
  commit('Round money half to even, in one place');
  // Handed in on the branch's commit, as the agent's worktree would: approving lands that one.
  const handedIn = git(folder, ['rev-parse', 'HEAD']).trim();
  git(folder, ['checkout', '-q', 'main']);
  as('agent:claude', 'complete', 'PAY-8',
    'Currency rounding happens in one function, with a test of the halves',
    '--branch', 'clara/PAY-8', '--commit', handedIn);
  commit('Send the rounding fix for review');
  // What Claude learned on PAY-8, proposed for a person to accept.
  as('agent:claude', 'docs', 'propose', 'playbook', 'Round money with roundHalfEven',
    '--tickets', 'PAY-8', '--files', 'src/money.ts', '-l', 'refunds', '--body',
    'Round with `roundHalfEven` from `src/money.ts` wherever an amount is divided or ' +
    'converted. `Math.round` takes halves up, so a day of refunds drifts by cents; card ' +
    'networks settle half to even.');
  commit('Claude proposes how to round money');
  return folder;
}

export interface Board {
  /** The folder the board is in. */
  dir: string;
  /** The link `clara serve` printed, with its key. */
  link: string;
  /** Runs the CLI in the board's folder, as a person or an agent; returns what it printed. */
  clara(args: readonly string[], as?: string): string;
  /** Runs git in the board's folder. */
  git(args: readonly string[]): string;
  /**
   * Starts an agent on a ticket with `clara start`, as the person serving the board would. The
   * agent is E1's fake one, first on the PATH as `claude`, doing what `mode` says (see
   * test/fixtures/fake-agent.mjs): the real adapter and conductor run, and nothing is spent.
   * Resolves with what `clara start` printed once the run ends.
   */
  start(ticket: string, mode: string): Promise<{ code: number | null; out: string }>;
  /**
   * Proposes a plan with `clara plan`, as the person serving the board would in a terminal:
   * `idea` is saved as the idea, the repository's commands are trusted, and E1's fake planner
   * proposes an epic for each `##` heading and a story for each bullet under it, each story
   * waiting for the one before, the first epic's in a first sprint and the rest in a second.
   * Returns what `clara plan` printed.
   */
  plan(idea: string): string;
  /**
   * Starts another project on the same machine, as `clara init` in a folder of its own beside
   * the board's, with the same CLARA_HOME. Returns its folder.
   */
  another(key: string, name: string): string;
  /** Opens the page from the printed link, then goes to a view (`board`, `ticket/PAY-3`…). */
  open(page: Page, route?: string): Promise<void>;
}

async function serve(folder: Folder): Promise<{ child: ChildProcess; link: string }> {
  const child = spawn(process.execPath, [CLI, 'serve', '--port', '0', '--json'], {
    cwd: folder.board,
    env: environment(folder, ME),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    err += chunk.toString('utf8');
  });
  const link = await new Promise<string>((done, fail) => {
    child.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
      try {
        done((JSON.parse(out) as { link: string }).link);
      } catch {
        // Not all of it yet.
      }
    });
    child.on('exit', (code) => fail(new Error(`clara serve stopped (${code}):\n${err}${out}`)));
  });
  return { child, link };
}

/** A folder holding a platform launcher for the fake agent, to put first on the PATH. */
function fakeClaudeOnPath(folder: Folder): string {
  const bin = join(folder.root, 'bin');
  mkdirSync(bin, { recursive: true });
  if (process.platform === 'win32') {
    // The conductor deliberately starts .cmd agents through its escaped cmd.exe launcher.
    // Use that same supported path here instead of a POSIX-only shim so process/E2E journeys
    // can run on Windows without weakening the production no-shell spawn contract.
    const batchPath = (path: string) => path.replace(/%/g, '%%');
    writeFileSync(
      join(bin, 'claude.cmd'),
      `@echo off\r\n"${batchPath(process.execPath)}" "${batchPath(FAKE_AGENT)}" %*\r\nexit /b %ERRORLEVEL%\r\n`,
    );
  } else {
    writeFileSync(
      join(bin, 'claude'),
      `#!/bin/sh\nexec "${process.execPath}" "${FAKE_AGENT}" "$@"\n`,
      { mode: 0o755 },
    );
  }
  return bin;
}

function planned(folder: Folder, idea: string): string {
  const file = join(folder.root, 'idea.md');
  writeFileSync(file, idea);
  clara(folder, ME, ['idea', '--from', file, '--quiet']);
  clara(folder, ME, ['trust', '--yes']);
  const path = `${fakeClaudeOnPath(folder)}${delimiter}${environment(folder, ME).PATH ?? ''}`;
  return run(folder, ME, process.execPath, [CLI, 'plan'], {
    PATH: path,
    FAKE_PLAN_MODE: 'propose',
  });
}

function started(folder: Folder, ticket: string, mode: string) {
  const env = environment(folder, ME);
  const child = spawn(process.execPath, [CLI, 'start', ticket], {
    cwd: folder.board,
    env: {
      ...env,
      PATH: `${fakeClaudeOnPath(folder)}${delimiter}${env.PATH ?? ''}`,
      FAKE_AGENT_MODE: mode,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  const take = (chunk: Buffer) => {
    out += chunk.toString('utf8');
  };
  child.stdout?.on('data', take);
  child.stderr?.on('data', take);
  const ended = new Promise<{ code: number | null; out: string }>((done) => {
    child.on('exit', (code) => done({ code, out }));
  });
  return { child, ended };
}

function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return Promise.resolve();
  return new Promise((done) => {
    child.on('exit', () => done());
    child.kill('SIGINT');
  });
}

export const test = base.extend<{ board: Board }, { seeded: Folder }>({
  seeded: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the fixtures a fixture needs from this.
    async ({}, use) => {
      const folder = seed();
      await use(folder);
      rmSync(folder.root, { recursive: true, force: true });
    },
    { scope: 'worker' },
  ],
  board: async ({ seeded }, use) => {
    const folder = makeFolder('clara-e2e-');
    cpSync(seeded.board, folder.board, { recursive: true });
    const { child, link } = await serve(folder);
    const agents: ChildProcess[] = [];
    await use({
      dir: folder.board,
      link,
      clara: (args, as = ME) => clara(folder, as, args),
      git: (args) => git(folder, args),
      start(ticket, mode) {
        const run = started(folder, ticket, mode);
        agents.push(run.child);
        return run.ended;
      },
      plan: (idea) => planned(folder, idea),
      another(key, name) {
        const dir = join(folder.root, key.toLowerCase());
        mkdirSync(dir, { recursive: true });
        execFileSync(process.execPath, [CLI, 'init', '--yes', '--key', key, '--name', name], {
          cwd: dir,
          env: environment(folder, ME),
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        return dir;
      },
      async open(page, route) {
        await page.goto(link);
        // Live means the page has the board and its listeners: Preact attaches them after a
        // paint, so a key pressed the moment the board shows could land before them. On a
        // phone the word sits in the menu, so this waits for it there too.
        await expect(page.locator('.connection-live')).toBeAttached();
        if (route !== undefined) {
          await page.evaluate((hash) => {
            location.hash = hash;
          }, `#/${route}`);
          await expect(page).toHaveURL(new RegExp(`#/${route.replace(/[?]/g, '\\?')}$`));
        }
      },
    });
    // A run a test left going is stopped as a person would, with Ctrl-C, before its folder goes.
    await Promise.all([...agents, child].map(stop));
    rmSync(folder.root, { recursive: true, force: true });
  },
});

export { expect };

/** `clara demo` as a person starts it, with a stand-in for the system's browser. */
export interface Demo {
  /** The link the demo printed, which opens its board. */
  link: string;
  /** What the demo asked the system's browser to open. */
  opened(): string[];
  /** The demo's folders still in its temporary folder. */
  left(): string[];
  /** Ctrl-C, as a person stops it, then how it ended and what it printed. */
  stop(): Promise<{ code: number | null; out: string }>;
  /** Removes what the journey made, once the demo has stopped. */
  remove(): void;
}

/**
 * Starts Demo 1 as `clara demo --port 0 --json`, with its temporary folder and the person's
 * home apart from this machine's. `open` and `xdg-open` come first on the PATH and only note
 * what they were given, so no browser of this machine opens: the journey opens the link itself.
 */
export async function startDemo(): Promise<Demo> {
  const folder = makeFolder('clara-e2e-demo-');
  const tmp = join(folder.root, 'tmp');
  const bin = join(folder.root, 'bin');
  const asked = join(folder.root, 'opened.txt');
  for (const each of [tmp, bin, folder.home]) mkdirSync(each, { recursive: true });
  for (const name of ['open', 'xdg-open']) {
    writeFileSync(join(bin, name), `#!/bin/sh\nprintf '%s\\n' "$1" >> "${asked}"\n`, {
      mode: 0o755,
    });
  }
  // The demo is the lead's, whoever runs it: no actor is set, as on a person's machine.
  const { CLARA_ACTOR: _actor, ...env } = environment(folder, ME);
  const child = spawn(process.execPath, [CLI, 'demo', '--port', '0', '--json'], {
    cwd: folder.root,
    env: { ...env, PATH: `${bin}${delimiter}${env.PATH ?? ''}`, TMPDIR: tmp },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    err += chunk.toString('utf8');
  });
  const ended = new Promise<{ code: number | null; out: string }>((done) => {
    child.on('exit', (code) => done({ code, out: `${out}${err}` }));
  });
  // With --json, the board's JSON is what it prints while it runs.
  const link = await new Promise<string>((done, fail) => {
    child.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
      try {
        done((JSON.parse(out) as { link: string }).link);
      } catch {
        // Not all of it yet.
      }
    });
    void ended.then(({ code }) => fail(new Error(`clara demo stopped (${code}):\n${err}${out}`)));
  });
  return {
    link,
    opened: () =>
      existsSync(asked) ? readFileSync(asked, 'utf8').split('\n').filter(Boolean) : [],
    left: () => readdirSync(tmp).filter((name) => name.startsWith('clara-demo-')),
    async stop() {
      await stop(child);
      return ended;
    },
    remove: () => rmSync(folder.root, { recursive: true, force: true }),
  };
}

/** The check a run must pass to be handed in: the agent's work file must not say "broken". */
const RUN_CHECK = `import { readFileSync } from 'node:fs';
const text = readFileSync('work/' + process.env.CLARA_TICKET + '.txt', 'utf8');
if (text.includes('broken')) process.exit(1);
console.log('1 passed');
`;

/**
 * Makes the board ready for `board.start`: one check in the repository, every ticket routed
 * to claude, and the check trusted, as a person would in a terminal.
 */
export function readyForRuns(board: Board): void {
  writeFileSync(join(board.dir, 'check.mjs'), RUN_CHECK);
  board.git(['add', 'check.mjs']);
  board.git(['commit', '-q', '-m', 'Check the work']);
  board.clara(['config', 'routing', JSON.stringify([{ agent: 'claude' }])]);
  board.clara([
    'config',
    'checks',
    JSON.stringify([{ name: 'test', run: `"${process.execPath}" check.mjs` }]),
  ]);
  board.clara(['trust', '--yes']);
}

/** Where the page says what it did, with Undo when it can be undone. */
// Exact, as Settings has a section named "Browser notifications" too.
export const toasts = (page: Page) =>
  page.getByRole('region', { name: 'Notifications', exact: true });

/** A card's face on the board, which takes the keyboard and the pointer. */
export const card = (page: Page, id: string) => page.locator(`[data-card-face="${id}"]`);

/** A column of the board, by status. */
export const column = (page: Page, status: string) => page.locator(`ul[data-column="${status}"]`);

/** A ticket as the CLI shows it, read from disk. */
export function ticketOnDisk(board: Board, id: string): Record<string, unknown> {
  return (JSON.parse(board.clara(['show', id, '--json'])) as { ticket: Record<string, unknown> })
    .ticket;
}

/** The serious and critical axe violations on the page as it is, as lines to read. */
export async function seriousViolations(page: Page): Promise<string[]> {
  // Contrast is measured where things come to rest: a dialog part-way through fading in reads
  // as faint text. Only animations that end are waited for; a busy pulse never does.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
  const result = await new AxeBuilder({ page }).analyze();
  return result.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map(
      (violation) =>
        `${violation.id}: ${violation.help} (${violation.nodes.map((node) => `${node.target.join(' ')}: ${node.failureSummary ?? 'no failure summary'}`).join(', ')})`,
    );
}

/** Two repositories whose boards are one workspace's projects, served from the first. */
export interface Workspace {
  /** The link `clara serve` printed in the web repository. */
  link: string;
  /** Stops the server and removes the folders. */
  remove(): Promise<void>;
}

/**
 * Makes a workspace as a team would (D-141): `boards/`, a git repository of its own, and two
 * code repositories, `web` and `api`, each joined to it with `clara init --workspace`. WEB-1 is
 * in progress, and API-1 blocked on a question for the person serving the board. Serves the web
 * repository's board, the WEB project.
 */
export async function startWorkspace(): Promise<Workspace> {
  const root = mkdtempSync(join(tmpdir(), 'clara-e2e-workspace-'));
  writeFileSync(join(root, 'gitconfig'), '[user]\n\tname = Ada\n\temail = ada@example.com\n');
  const boards = join(root, 'boards');
  const repo = (name: string): Folder => {
    const board = join(root, name);
    mkdirSync(board);
    return { root, board, home: join(root, 'home') };
  };
  const web = repo('web');
  const api = repo('api');
  mkdirSync(boards);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: boards, env: environment(web, ME) });
  for (const [folder, key] of [
    [web, 'WEB'],
    [api, 'API'],
  ] as const) {
    git(folder, ['init', '-q', '-b', 'main']);
    clara(folder, ME, ['init', '--yes', '--workspace', '../boards', '--key', key]);
  }
  clara(web, ME, ['add', 'Send sign-in links by email']);
  clara(web, ME, ['move', 'WEB-1', 'in_progress']);
  clara(api, ME, ['add', 'Rate-limit the token endpoint']);
  clara(api, ME, ['claim', 'API-1']);
  clara(api, ME, [
    'block',
    'API-1',
    'The limit is not decided',
    '--question',
    'How many a minute?',
  ]);
  const { child, link } = await serve(web);
  return {
    link,
    async remove() {
      await stop(child);
      rmSync(root, { recursive: true, force: true });
    },
  };
}
