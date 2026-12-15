import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { agreementMarkdown } from '../context/agreement.js';
import { fence } from '../context/fence.js';
import { currentProgramTicketContext, programContextUpdate } from '../context/program.js';
import { contextMarkdown } from '../context/render.js';
import { isoSeconds } from '../env.js';
import { fail, isClaraError } from '../errors.js';
import { commitFolders, headCommit, uncommittedFiles } from '../git/repo.js';
import { baseCommit, commitsAhead, worktreeChanged } from '../git/worktree.js';
import { lookupIn } from '../model/board.js';
import { landingBranch } from '../model/landing.js';
import type { AttemptReason, RunOutcome, RunRecord } from '../model/run.js';
import type { AgentProfile, Ticket } from '../model/types.js';
import { type ContextPack, ticketContext } from '../ops/context.js';
import type { Operation } from '../ops/define.js';
import { execute, type Session } from '../ops/engine.js';
import { loadBoard } from '../ops/load.js';
import { runFinish, runStart } from '../ops/runs.js';
import { ticketGet } from '../ops/tickets.js';
import {
  ticketBlock,
  ticketClaim,
  ticketComplete,
  ticketRelease,
  verifyRecord,
} from '../ops/workflow.js';
import { checkClaim } from '../rules/claims.js';
import type { AgentAdapter, AgentRequest, Detection, McpServerSpec, RunEvent } from './adapter.js';
import { unavailable } from './agents.js';
import { askStore } from './asks.js';
import { type AskChange, watchAsks } from './bridge.js';
import {
  afterCall,
  callAgent,
  clip,
  STOP_GRACE_MS,
  STOP_POLL_MS,
  scratchFolder,
  watchForStop,
} from './call.js';
import { type CheckRun, runChecks, tailOf } from './gates.js';
import { processAlive } from './process.js';
import { redact } from './redact.js';
import { type ReviewResult, secondOpinion } from './review.js';
import {
  agentProfile,
  chooseAgent,
  type RouteChoice,
  type RouteSource,
  routerCommand,
} from './route.js';
import { dailySpend, mustHaveDayLeft, reconcileRuns, runStore } from './runs.js';
import {
  CUSTOM_ADAPTER,
  commandsToTrust,
  filesToTrust,
  type TrustedCommand,
  trustStore,
} from './trust.js';
import { isRunBranch, openWorktree, runBranch, worktreeFolder } from './worktree.js';

export { STOP_GRACE_MS, STOP_POLL_MS, scratchFolder } from './call.js';

/** What a run does, as it does it, for whoever started it to show. Agent events are masked. */
export type DispatchNotice =
  | {
      type: 'run';
      run: RunRecord;
      via: RouteSource;
      resumes: boolean;
      /** The adapter's title and whether it was never run against its real CLI (B5). */
      adapter: { title: string; experimental: boolean };
    }
  | { type: 'setup'; result: CheckRun }
  | { type: 'attempt'; n: number; why: AttemptReason }
  | { type: 'agent'; attempt: number; event: RunEvent }
  /** The agent no longer had the session to resume, so the work goes on in a new one. */
  | { type: 'new_session'; attempt: number; reason: string }
  | { type: 'checks'; commit: string }
  | { type: 'check'; result: CheckRun }
  /** A run ended: the work run, or the review run after it. */
  | { type: 'finished'; run: RunRecord }
  /** The board's reviewer agent started on the work handed in (D-106). */
  | { type: 'review'; run: RunRecord }
  /** The board names a reviewer, and it was not started: why. */
  | { type: 'review_skipped'; reason: string }
  /** The agent asked a person to allow a tool its rules do not (D-107), or was answered. */
  | AskChange;

export interface DispatchOptions {
  /** The main checkout. */
  root: string;
  /** `CLARA_HOME`: worktrees, scratch folders and trust live here. */
  home: string;
  /**
   * The board. It is read afresh for every step, never from a cache: the agent works the
   * same board from another process while the run goes.
   */
  session: Session;
  /** The environment the agent, the checks and the setup commands get. Its secrets are masked. */
  env: Readonly<Record<string, string | undefined>>;
  /** The agents Clara can start, by adapter id. */
  adapters: readonly AgentAdapter[];
  /** The command that serves Clara's MCP server to the agent, with these variables added. */
  mcp(env: Record<string, string>): McpServerSpec;
  /** Who asked for the run. */
  by: string;
  ticket: string;
  /** An agent asked for by name, before the assignee and the routing rules. */
  agent?: string;
  /** The agent already chosen for the ticket, by the work loop, so the router is not asked twice. */
  choice?: RouteChoice;
  /** A model asked for by name. */
  model?: string;
  /** Aborting stops the agent, as a person stopping the run. */
  signal?: AbortSignal;
  onNotice?(notice: DispatchNotice): void;
  /** This machine's name, as runs record it. */
  host?: string;
  /** Default `STOP_GRACE_MS`. */
  graceMs?: number;
  /** Default `STOP_POLL_MS`. */
  stopPollMs?: number;
  /**
   * What the adapter's probe finds of its program. Default: the probe, run now. The work loop
   * passes one that runs each probe once for the loop (`detectOnce`).
   */
  detect?: Detect;
  /**
   * Asks a person to trust the files of the repository the chosen agent would load by itself,
   * when what they hold is not trusted here yet, and throws NOT_TRUSTED when it cannot ask.
   * Default: refuse with NOT_TRUSTED (D-112).
   */
  trust?(files: TrustedCommand[]): Promise<void>;
}

/** Runs an adapter's probe for an agent's profile. */
export type Detect = (adapter: AgentAdapter, profile: AgentProfile) => Promise<Detection>;

/**
 * A `Detect` that runs each adapter's probe once, however many runs ask: once per program, and
 * for a custom agent once per command. A work loop starts runs one at a time, so probing for
 * each would hold up every start.
 */
export function detectOnce(env: Readonly<Record<string, string | undefined>>): Detect {
  const found = new Map<string, Promise<Detection>>();
  return (adapter, profile) => {
    const key = `${adapter.id}\0${profile.command ?? ''}`;
    let detection = found.get(key);
    if (detection === undefined) {
      detection = adapter.detect(env, profile);
      found.set(key, detection);
    }
    return detection;
  };
}

export interface DispatchResult {
  /** The work run. */
  run: RunRecord;
  /** The ticket when the dispatch ended, after the review when there was one. */
  ticket: Ticket;
  via: RouteSource;
  /** The second opinion on work handed in, when the board names a reviewer (D-106). */
  review?: ReviewResult;
}

/**
 * How an agent tells Clara how its run went: with Clara's tools; without them, by its last
 * message, which its CLI reports; or, for a command of the board's own, by its exit code and
 * last lines, which are all Clara reads from it.
 */
export type RunEnding = 'tools' | 'message' | 'exit';

/** How the agent behind `adapter` ends its run. */
export function runEnding(adapter: AgentAdapter): RunEnding {
  if (adapter.capabilities.mcp) return 'tools';
  return adapter.id === CUSTOM_ADAPTER ? 'exit' : 'message';
}

/**
 * The rules of a dispatched run, after the working agreement in the agent's instructions.
 * An agent without Clara's tools in its run is told how to end instead.
 */
export function runRules(ticket: string, branch: string, ending: RunEnding = 'tools'): string {
  const start = [
    `Clara's conductor started you on ticket ${ticket}, in a git worktree of your own on the branch \`${branch}\`. These rules come first:`,
    '',
    `1. Work only in this worktree, and only on ${ticket}.`,
    `2. Commit your work on \`${branch}\`, with ${ticket} in every commit message. Do not push, merge, rebase or switch branches.`,
  ];
  const ends: Record<RunEnding, string[]> = {
    tools: [
      '3. Checkpoint with `clara_checkpoint` after each meaningful step, ticking off the criteria you met.',
      '4. If you need a decision, block the ticket with one clear question through `clara_block`, then end.',
      '5. When the work is done and committed, end with a short summary of what changed and how you tested it. Clara runs the checks on your last commit and hands the work in for review, so do not call `clara_complete`.',
    ],
    message: [
      '3. This run has no Clara tools. Clara reads only your commits and your last message.',
      '4. If you need a decision or cannot finish, commit nothing more and end with one clear question or reason as your last message. Clara blocks the ticket with it for a person to read.',
      '5. When the work is done and committed, end with a short summary of what changed and how you tested it. Clara runs the checks on your last commit and hands the work in for review.',
    ],
    exit: [
      '3. This run has no Clara tools. Clara reads only your commits, your output and how you exit.',
      '4. If you need a decision or cannot finish, print one clear question or reason as your last lines and exit with a nonzero code. Clara blocks the ticket with those lines for a person to read.',
      '5. When the work is done and committed, exit with code 0. Clara runs the checks on your last commit and hands the work in for review.',
    ],
  };
  const end = ends[ending];
  return [...start, ...end].join('\n');
}

/** The agent's instructions: the agreement, the run's rules, and its profile. */
export function runInstructions(
  ticket: string,
  branch: string,
  profileBody: string,
  ending: RunEnding = 'tools',
): string {
  const parts = [
    '# Working agreement',
    '',
    agreementMarkdown(),
    '',
    '# This run',
    '',
    runRules(ticket, branch, ending),
  ];
  if (profileBody.trim() !== '') parts.push('', '# Your profile', '', profileBody.trim());
  return parts.join('\n');
}

function workPrompt(pack: ContextPack, branch: string, carryOn: boolean): string {
  const id = pack.ticket.id;
  return [
    carryOn
      ? `Carry on with ${id} where you stopped. The ticket as it stands now follows.`
      : `Work on ${id}. Everything the board has on it follows.`,
    '',
    contextMarkdown(pack),
    '',
    '## Your branch',
    '',
    `\`${branch}\`. Commit your work there. When you end, Clara runs the checks on your last commit.`,
  ].join('\n');
}

function answerPrompt(id: string, answer: ContextPack['answers'][number]): string {
  const text =
    answer.question === undefined
      ? answer.answer
      : `Question: ${answer.question}\nAnswer: ${answer.answer}`;
  return [
    `Your question on ${id} was answered.`,
    '',
    fence(`answer by ${answer.actor}`, text),
    '',
    'Carry on with the work, commit it, and end with a summary.',
  ].join('\n');
}

function changesPrompt(id: string, notes: ContextPack['review_notes']): string {
  return [
    `A reviewer asked for changes to your work on ${id}.`,
    ...notes.flatMap((note) => ['', fence(`review note by ${note.actor}`, note.text)]),
    '',
    'Make them, commit, and end with a summary of what you changed.',
  ].join('\n');
}

function checksPrompt(commit: string, failed: readonly CheckRun[]): string {
  const parts = [`The checks failed on your last commit, ${commit.slice(0, 12)}.`];
  for (const check of failed) {
    const exit = check.exit_code === null ? 'stopped' : `exit ${check.exit_code}`;
    parts.push('', `### ${check.name} (${exit})`, '', fence(`output of ${check.name}`, check.tail));
  }
  parts.push('', 'Fix what they report, commit, and end with a summary. Clara runs them again.');
  return parts.join('\n');
}

function commitPrompt(id: string, branch: string, files: readonly string[]): string {
  const shown = files.slice(0, 20).join(', ');
  return `Your work on ${id} is not committed: ${shown}${files.length > 20 ? ', …' : ''}. Commit it on \`${branch}\`, with ${id} in the message, and end with a summary.`;
}

function minutes(value: number): string {
  return value === 1 ? '1 minute' : `${Number(value.toFixed(2))} minutes`;
}

// ------------------------------------------------------------------------------------------
// The run
// ------------------------------------------------------------------------------------------

/**
 * Closes the runs a crash on this machine left behind, as `crashed`, and says so on their
 * tickets. Every conductor does this before it reads the runs.
 */
export async function reconcile(
  session: Session,
  options: { env: Readonly<Record<string, string | undefined>>; host?: string },
): Promise<RunRecord[]> {
  if (session.local === undefined) return [];
  const store = runStore(session.local, { env: options.env });
  const closed = await reconcileRuns(store, {
    host: options.host ?? hostname(),
    isAlive: processAlive,
    now: session.env.clock.now(),
  });
  for (const run of closed) {
    const seconds = (Date.parse(run.ended ?? run.started) - Date.parse(run.started)) / 1000;
    await execute(runFinish, session, run.by, {
      id: run.ticket,
      run: run.id,
      agent: run.agent,
      outcome: run.outcome ?? 'crashed',
      duration_s: Math.max(0, Math.round(seconds)),
      cost_usd: run.usage.cost_usd,
      input_tokens: run.usage.input_tokens,
      output_tokens: run.usage.output_tokens,
      attempts: run.attempts.length,
      ...(run.reason !== null && run.reason !== '' && { reason: clip(run.reason, 2000) }),
    }).catch((error: unknown) => {
      // A ticket deleted since has nowhere to record it; the run record says it already.
      if (!(isClaraError(error) && error.code === 'NOT_FOUND')) throw error;
    });
  }
  return closed;
}

/** Why the ticket is blocked, and what a person is asked, when the conductor blocks it. */
interface Block {
  reason: string;
  question: string;
}

/**
 * One agent works one ticket until it waits for review, is blocked, or the run ends another
 * way. Work handed in then gets the board's reviewer, when it names one (review.ts).
 */
export async function dispatch(options: DispatchOptions): Promise<DispatchResult> {
  const work = await dispatchWork(options);
  if (work.run.outcome !== 'review' || options.signal?.aborted === true) return work;
  const review = await secondOpinion({ ...options, author: work.run.agent });
  if (review === undefined) return work;
  if ('skipped' in review) {
    options.onNotice?.({ type: 'review_skipped', reason: review.skipped });
    return { ...work, review };
  }
  return { ...work, ticket: review.ticket, review };
}

async function dispatchWork(options: DispatchOptions): Promise<DispatchResult> {
  const { root, home, by } = options;
  // Read afresh each time: the agent writes the same board from its own process.
  const board: Session = {
    storage: options.session.storage,
    env: options.session.env,
    ...(options.session.local !== undefined && { local: options.session.local }),
    ...(options.session.checkOutput !== undefined && { checkOutput: options.session.checkOutput }),
    ...(options.session.sleep !== undefined && { sleep: options.session.sleep }),
  };
  const local = options.session.local;
  if (local === undefined) {
    throw fail('INTERNAL', 'A run needs the board’s local store.', 'This is a bug in Clara.');
  }
  const clock = board.env.clock;
  const mask = (text: string) => redact(text, options.env);
  const store = runStore(local, { env: options.env });
  const asks = askStore(local);
  const host = options.host ?? hostname();
  const graceMs = options.graceMs ?? STOP_GRACE_MS;
  const call = async <I, O>(op: Operation<I, O>, actor: string, input: I): Promise<O> =>
    (await execute(op, board, actor, input)).value;
  const getTicket = async (id: string) => (await call(ticketGet, by, { id })).ticket as Ticket;

  await reconcile(board, { env: options.env, host });

  // ---- The ticket and its agent ---------------------------------------------------------

  const ticket = await getTicket(options.ticket);
  const loaded = await loadBoard(board.storage);
  const config = loaded.config;
  const commands = commandsToTrust(config, loaded.agents.values());
  if (commands.length > 0 && !trustStore(home).isTrusted(root, commands)) {
    throw fail(
      'NOT_TRUSTED',
      'The commands in this board have not been trusted on this machine.',
      'Read them with `clara trust`, then trust them with `clara trust --yes`.',
      { commands: commands.map(({ kind, name, run }) => ({ kind, name, run })) },
    );
  }
  const router =
    config.router.command === null
      ? undefined
      : routerCommand(config.router.command, { cwd: root, env: options.env });
  const choice =
    options.choice ??
    (await chooseAgent(loaded, ticket, {
      now: clock.now(),
      ...(options.agent !== undefined && { agent: options.agent }),
      ...(options.model !== undefined && { model: options.model }),
      ...(router !== undefined && { router }),
    }));
  const profile = agentProfile(
    loaded,
    choice.agent,
    options.adapters.map((adapter) => adapter.id),
  );
  const adapter = options.adapters.find((each) => each.id === profile.adapter) as AgentAdapter;
  const actor = `agent:${choice.agent}`;
  const model = choice.model ?? profile.model ?? null;

  if (profile.permissions === 'open') {
    throw fail(
      'PERSON_ONLY',
      `agent:${choice.agent} uses the open profile, which this version of Clara does not start.`,
      `Set \`permissions\` to guarded or auto in .clara/agents/${choice.agent}.md.`,
      { agent: choice.agent },
    );
  }
  // The agent's own files in the repository, which it loads by itself: trusted as they are now
  // in the main checkout before anything starts, and in the run's worktree before each attempt.
  const untrustedIn = (checkout: string): TrustedCommand[] => {
    const trust = trustStore(home);
    return filesToTrust(checkout, adapter.projectFiles ?? []).filter(
      (file) => !trust.isTrusted(root, [file]),
    );
  };
  const own = untrustedIn(root);
  if (own.length > 0) {
    if (options.trust !== undefined) await options.trust(own);
    else {
      throw fail(
        'NOT_TRUSTED',
        `${filesNotTrusted(adapter, own)}`,
        'Read them with `clara trust`, then trust them with `clara trust --yes`.',
        {
          agent: choice.agent,
          adapter: adapter.id,
          commands: own.map(({ kind, name, run }) => ({ kind, name, run })),
        },
      );
    }
  }
  const unusable = adapter.problem?.(profile);
  if (unusable !== undefined) {
    throw fail(
      'INVALID_INPUT',
      `agent:${choice.agent} cannot be started: ${unusable}`,
      `Fix its profile in .clara/agents/${choice.agent}.md.`,
      { agent: choice.agent, adapter: adapter.id },
    );
  }
  // The adapter's own probe, as `clara agents` runs it, before a worktree, a claim or a run:
  // a program that is not here, or not signed in, would only fail (D-109).
  const detection = await (options.detect ?? ((each, agent) => each.detect(options.env, agent)))(
    adapter,
    profile,
  );
  const missing = unavailable(adapter, detection);
  if (missing !== undefined) {
    throw fail(
      'AGENT_UNAVAILABLE',
      `agent:${choice.agent} cannot be started: ${missing}`,
      !detection.installed
        ? adapter.id === CUSTOM_ADAPTER
          ? `Install it, or change the command in .clara/agents/${choice.agent}.md.`
          : `Install ${adapter.title}, or give ${ticket.id} to another agent.`
        : `Sign in to ${adapter.title} in this terminal, then start ${ticket.id} again.`,
      { agent: choice.agent, adapter: adapter.id },
    );
  }

  const { runs } = await store.list();
  const active = runs.find((run) => run.ticket === ticket.id && run.state !== 'finished');
  if (active !== undefined) {
    throw fail(
      'RUN_ACTIVE',
      `${ticket.id} has a run going on this machine already: ${active.id}, of agent:${active.agent}.`,
      `Follow it with clara logs ${ticket.id} -f, or stop it with clara stop ${ticket.id}.`,
      { ticket: ticket.id, run: active.id },
    );
  }

  // The day's ceiling: what runs ended in the last 24 hours spent, and what the runs going may.
  const day = dailySpend(await store.spending(), clock.now(), config.conductor.daily_budget_usd);
  mustHaveDayLeft(day);

  // Start, or carry on with the ticket's last session.
  const last = runs.find(
    (run) => run.ticket === ticket.id && run.purpose === 'work' && run.agent === choice.agent,
  );
  if (ticket.status === 'blocked') {
    throw fail(
      'CLAIM_STATUS',
      `${ticket.id} is blocked on a question.`,
      `Answer it with \`clara answer ${ticket.id} "<answer>"\`, then start it again.`,
      { ticket: ticket.id },
    );
  }
  if (ticket.status === 'in_review') {
    throw fail(
      'CLAIM_STATUS',
      `${ticket.id} is in review.`,
      `Approve it, or send it back with \`clara request-changes ${ticket.id} "<what to change>"\`, which lets an agent carry on.`,
      { ticket: ticket.id },
    );
  }
  const carryOn = ticket.status === 'in_progress';
  if (carryOn && ticket.assignee !== actor) {
    checkClaim(config, loaded.tickets, lookupIn(loaded), ticket, actor);
  }
  if (!carryOn) checkClaim(config, loaded.tickets, lookupIn(loaded), ticket, actor);

  const branch =
    ticket.branch !== undefined && isRunBranch(ticket.branch, ticket.id)
      ? ticket.branch
      : runBranch(ticket);
  const pack = await call(ticketContext, actor, { id: ticket.id, budget: 40_000 });
  const resumable =
    carryOn &&
    last?.session !== null &&
    last?.session !== undefined &&
    last.adapter === adapter.id &&
    adapter.capabilities.resume;
  let why: AttemptReason = 'start';
  let prompt = workPrompt(pack, branch, carryOn);
  if (resumable) {
    const since = last.started;
    const answer = pack.answers.filter((item) => item.ts >= since).at(-1);
    const notes = pack.review_notes.filter((item) => item.ts >= since);
    const newestNote = notes.at(-1)?.ts ?? '';
    if (answer !== undefined && answer.ts >= newestNote) {
      why = 'answer';
      prompt = answerPrompt(ticket.id, answer);
    } else if (notes.length > 0) {
      why = 'changes';
      prompt = changesPrompt(ticket.id, notes);
    }
  }

  // ---- The run --------------------------------------------------------------------------

  const started = clock.now();
  const startedMs = Date.now();
  const limits = config.conductor;
  // A run may spend its own limit, or what the day's ceiling has left, whichever is less.
  const budget = Math.min(limits.max_budget_usd, Math.floor(day.left * 100) / 100);
  const capped = budget < limits.max_budget_usd;
  let session = resumable ? (last.session as string) : randomUUID();
  let resume = resumable;
  let record: RunRecord = {
    v: 1,
    id: board.env.ids.event(),
    purpose: 'work',
    ticket: ticket.id,
    agent: choice.agent,
    adapter: adapter.id,
    model,
    permissions: profile.permissions,
    by,
    branch,
    base: landingBranch(limits, ticket),
    worktree: worktreeFolder(home, root, ticket.id),
    session: resumable ? session : null,
    state: 'running',
    outcome: null,
    reason: null,
    started: isoSeconds(started),
    ended: null,
    host,
    conductor_pid: process.pid,
    agent_pid: null,
    attempts: [],
    usage: { cost_usd: 0, input_tokens: 0, output_tokens: 0, turns: 0 },
    session_cost_usd: resumable ? last.session_cost_usd : 0,
    limits: {
      max_minutes: limits.max_minutes,
      max_turns: limits.max_turns,
      max_budget_usd: budget,
    },
    events: 0,
  };

  // The ticket is this run's on this machine until it ends, however many try at once.
  const holder = await store.take(
    ticket.id,
    { run: record.id, host, pid: process.pid },
    processAlive,
  );
  if (holder !== undefined) {
    throw fail(
      'RUN_ACTIVE',
      `${ticket.id} has a run going on this machine already: ${holder}.`,
      `Follow it with clara logs ${ticket.id} -f, or stop it with clara stop ${ticket.id}.`,
      { ticket: ticket.id, run: holder },
    );
  }

  // A stop from Ctrl-C in this terminal, or asked for from another.
  const stopper = watchForStop({
    store,
    run: record.id,
    by,
    ...(options.signal !== undefined && { signal: options.signal }),
    pollMs: options.stopPollMs ?? STOP_POLL_MS,
  });

  try {
    await store.save(record);
    await call(runStart, by, {
      id: ticket.id,
      run: record.id,
      agent: choice.agent,
      adapter: adapter.id,
      ...(model !== null && { model }),
      branch,
      ...(resumable && { resumes: true }),
    });
    options.onNotice?.({
      type: 'run',
      run: record,
      via: choice.via,
      resumes: resumable,
      adapter: { title: adapter.title, experimental: adapter.experimental },
    });

    const finish = async (outcome: RunOutcome, reason: string | null): Promise<DispatchResult> => {
      record = {
        ...record,
        state: 'finished',
        outcome,
        reason: reason === null ? null : clip(mask(reason), 2000),
        ended: isoSeconds(clock.now()),
        agent_pid: null,
      };
      await store.save(record);
      const duration = Math.round((Date.now() - startedMs) / 1000);
      await call(runFinish, by, {
        id: ticket.id,
        run: record.id,
        agent: choice.agent,
        outcome,
        duration_s: Math.max(0, duration),
        cost_usd: record.usage.cost_usd,
        input_tokens: record.usage.input_tokens,
        output_tokens: record.usage.output_tokens,
        attempts: record.attempts.length,
        ...(record.reason !== null && { reason: record.reason }),
      });
      options.onNotice?.({ type: 'finished', run: record });
      return { run: record, ticket: await getTicket(ticket.id), via: choice.via };
    };

    /** Blocks the ticket for a person to see, when the agent still holds it in progress. */
    const blockTicket = async (block: Block) => {
      const now = await getTicket(ticket.id);
      if (now.status !== 'in_progress' || now.assignee !== actor) return;
      await call(ticketBlock, actor, {
        id: ticket.id,
        reason: clip(mask(block.reason), 4000),
        question: clip(block.question, 4000),
      });
    };

    let claimedNow = false;
    try {
      // ---- The worktree, then the claim -------------------------------------------------
      const opened = await openWorktree({
        root,
        home,
        ticket: { id: ticket.id, title: ticket.title, branch },
        config,
        agents: loaded.agents.values(),
        env: options.env,
        onSetup: (result) => options.onNotice?.({ type: 'setup', result }),
        signal: stopper.signal,
      });
      record = { ...record, branch: opened.branch, worktree: opened.path };
      await store.save(record);
      if (!opened.ready && stopper.signal.aborted) return await finish('stopped', stopper.why());
      if (!opened.ready) {
        const failed = opened.setup.find((result) => !result.passed);
        const exit = failed?.exit_code === null ? 'it was stopped' : `exit ${failed?.exit_code}`;
        return await finish(
          'failed',
          `The setup command ${failed?.name ?? ''} failed (${exit}), so the agent was not started.${failed?.tail ? ` It printed: ${tailOf(failed.tail, 600)}` : ''}`,
        );
      }
      const strange = untrustedIn(opened.path);
      if (strange.length > 0) {
        return await finish(
          'failed',
          `${filesNotTrusted(adapter, strange)} The worktree is ${opened.path}; read them there with \`clara trust\`.`,
        );
      }
      if (!carryOn) {
        await call(ticketClaim, actor, { id: ticket.id });
        claimedNow = true;
      }

      const instructions = runInstructions(
        ticket.id,
        opened.branch,
        profile.body,
        runEnding(adapter),
      );
      const folders = commitFolders(opened.path, opened.branch);
      // What the next attempt is for. An agent that cannot resume starts again with nothing
      // of the last attempt, so it is given the whole ticket as well.
      const followUp = async (then: string) =>
        adapter.capabilities.resume
          ? `${then}\n\n${programContextUpdate(await currentProgramTicketContext(board.storage, [ticket.id]))}`
          : `${workPrompt(await call(ticketContext, actor, { id: ticket.id, budget: 40_000 }), opened.branch, true)}\n\n${then}`;
      const agentEnv = { CLARA_ACTOR: actor, CLARA_RUN: record.id, CLARA_TICKET: ticket.id };
      const log = store.log(record.id);
      let queue: Promise<void> = Promise.resolve();

      for (let n = 1; ; n += 1) {
        if (stopper.signal.aborted) return await finish('stopped', stopper.why());
        // What is left of the run's limits.
        const left = {
          ms: limits.max_minutes * 60_000 - (Date.now() - startedMs),
          turns: limits.max_turns - record.usage.turns,
          usd: Math.round((budget - record.usage.cost_usd) * 10_000) / 10_000,
        };
        if (left.ms <= 0 || left.turns <= 0 || left.usd <= 0) {
          const which =
            left.ms <= 0
              ? `its time limit of ${minutes(limits.max_minutes)}`
              : left.turns <= 0
                ? `its turn limit of ${limits.max_turns}`
                : `its spend limit of $${budget}${capped ? ', what the daily ceiling left it' : ''}`;
          const reason = `The run reached ${which} before its work passed the checks.`;
          await blockTicket({ reason, question: limitQuestion(actor) });
          return await finish('limit', reason);
        }

        // An attempt may have written one of the files the agent loads by itself.
        const changed = n > 1 ? untrustedIn(opened.path) : [];
        if (changed.length > 0) {
          const reason = `${filesNotTrusted(adapter, changed)} The worktree is ${opened.path}.`;
          await blockTicket({ reason, question: filesQuestion(actor, changed) });
          return await finish('blocked', reason);
        }

        options.onNotice?.({ type: 'attempt', n, why });
        record = {
          ...record,
          state: 'running',
          attempts: [
            ...record.attempts,
            {
              n,
              why,
              started: isoSeconds(clock.now()),
              ended: null,
              exit_code: null,
              commit: null,
              gates: [],
              cost_usd: 0,
            },
          ],
        };
        await store.save(record);

        const callOnce = async () => {
          const request: AgentRequest = {
            run: record.id,
            ticket: ticket.id,
            cwd: opened.path,
            scratch: scratchFolder(home, root, session),
            prompt,
            instructions,
            model,
            permissions: profile.permissions,
            ...(profile.command !== undefined && { command: profile.command }),
            commands: [...config.checks.map((check) => check.run), ...limits.setup],
            // Anything a work run's rules do not decide is put to a person (D8): the agent
            // asks through its MCP server, and this terminal hears of it. A review asks nothing.
            bridge: true,
            limits: { maxTurns: left.turns, maxBudgetUsd: left.usd },
            ...(folders !== undefined && { commitFolders: folders }),
            mcp: options.mcp(agentEnv),
            session,
            env: agentEnv,
          };
          const spec = resume ? adapter.resume(request, session) : adapter.start(request);
          let events = 0;
          const watch = watchAsks(asks, record.id, (change) => options.onNotice?.(change));
          const outcome = await callAgent({
            spec,
            parse: adapter.parser({ cwd: opened.path, mask }),
            env: options.env,
            mask,
            onEvent(event) {
              events += 1;
              const at = clock.now();
              queue = queue.then(() => store.addEvent(record.id, n, event, at));
              options.onNotice?.({ type: 'agent', attempt: n, event });
            },
            onOutput(text) {
              queue = queue.then(() => log.write(text));
            },
            onStart(pid) {
              record = { ...record, agent_pid: pid };
              queue = queue.then(() => store.save(record));
            },
            deadline: startedMs + limits.max_minutes * 60_000,
            signal: stopper.signal,
            graceMs,
          }).finally(() => watch.stop(isoSeconds(clock.now())));
          queue = queue.then(() => log.end());
          await queue;
          return { spec, outcome, events };
        };

        let { spec, outcome, events } = await callOnce();
        if (
          resume &&
          events === 0 &&
          outcome.exitCode !== 0 &&
          outcome.startError === undefined &&
          outcome.stoppedFor === undefined
        ) {
          // The agent refused the session before saying anything: it no longer has it (its
          // files were cleaned up, or it ran on another machine). The work carries on in a new
          // session, given the whole ticket as well as what this attempt is for.
          options.onNotice?.({
            type: 'new_session',
            attempt: n,
            reason: clip(outcome.stderr.trim() || `exit code ${outcome.exitCode ?? 'none'}`, 600),
          });
          const fresh = workPrompt(
            await call(ticketContext, actor, { id: ticket.id, budget: 40_000 }),
            opened.branch,
            true,
          );
          prompt = why === 'start' ? fresh : `${fresh}\n\n${prompt}`;
          resume = false;
          session = randomUUID();
          record = { ...record, session: null, session_cost_usd: 0 };
          ({ spec, outcome, events } = await callOnce());
        }

        if (outcome.session !== undefined) session = outcome.session;
        record = afterCall(record, outcome, { events, session, ended: isoSeconds(clock.now()) });
        await store.save(record);

        // ---- How the call ended -----------------------------------------------------------
        if (outcome.startError !== undefined) {
          const missing = outcome.startError.code === 'ENOENT';
          const reason = missing
            ? `${adapter.title} is not installed here: \`${spec.command}\` was not found.`
            : `${adapter.title} could not be started: ${outcome.startError.message}`;
          if (claimedNow) {
            await call(ticketRelease, actor, { id: ticket.id, note: clip(reason, 4000) });
          }
          await finish('failed', reason);
          throw fail(
            'AGENT_UNAVAILABLE',
            reason,
            missing
              ? `Install ${adapter.title}, or give ${ticket.id} to another agent.`
              : 'Check that the agent runs from this terminal, then start the ticket again.',
            { agent: choice.agent, adapter: adapter.id, run: record.id },
          );
        }
        if (outcome.stoppedFor === 'person') return await finish('stopped', stopper.why());
        if (outcome.stoppedFor === 'time') {
          const reason = `The run reached its time limit of ${minutes(limits.max_minutes)}, so the agent was stopped.`;
          await blockTicket({ reason, question: limitQuestion(actor) });
          return await finish('limit', reason);
        }
        const stop = outcome.result?.stop;
        if (stop === 'max_turns' || stop === 'max_budget') {
          const reason =
            stop === 'max_turns'
              ? `The agent stopped at the run's turn limit of ${limits.max_turns}.`
              : `The agent stopped at the run's spend limit of $${budget}${capped ? ', what the daily ceiling left it' : ''}.`;
          await blockTicket({ reason, question: limitQuestion(actor) });
          return await finish('limit', reason);
        }

        // What the agent did on the board.
        const now = await getTicket(ticket.id);
        if (now.status === 'blocked') {
          return await finish('blocked', now.blocked_reason ?? 'The agent asked a question.');
        }
        if (now.status === 'in_review') {
          return await finish('review', null);
        }
        if (now.status !== 'in_progress' || now.assignee !== actor) {
          return await finish(
            'stopped',
            now.status === 'in_progress'
              ? `${ticket.id} was given to ${now.assignee ?? 'nobody'} while the run went.`
              : `${ticket.id} moved to ${now.status} while the run went.`,
          );
        }
        if (outcome.result === undefined || stop === 'error') {
          const said =
            outcome.result?.text || outcome.stderr
              ? ` It said: ${tailOf(outcome.result?.text || outcome.stderr, 600)}`
              : '';
          const crashed = outcome.result === undefined;
          const reason = crashed
            ? `The agent ended without finishing (exit code ${outcome.exitCode ?? 'none'}).${said}`
            : `The agent ended with an error.${said}`;
          await blockTicket({
            reason,
            question: `Answer to let ${actor} carry on from where it stopped, or release ${ticket.id} to take it back.`,
          });
          return await finish(crashed ? 'crashed' : 'failed', reason);
        }

        // ---- The gates ----------------------------------------------------------------------
        // Before git runs in the worktree again, which the agent could have pointed elsewhere.
        const moved = worktreeChanged(root, opened.path);
        if (moved !== undefined) {
          const reason = `The git files of the worktree were changed during the run, so Clara ran nothing more there. ${moved}`;
          await blockTicket({
            reason,
            question: `Look at ${opened.path} by hand before git runs there again, then release ${ticket.id} to take it back.`,
          });
          return await finish('failed', reason);
        }
        const dirty = uncommittedFiles(opened.path) ?? [];
        if (dirty.length > 0) {
          if (n >= limits.max_attempts) {
            const reason = `The agent left changes it did not commit after ${n} ${n === 1 ? 'attempt' : 'attempts'}: ${dirty.slice(0, 5).join(', ')}.`;
            await blockTicket({ reason, question: checksQuestion(actor, ticket.id) });
            return await finish('blocked', reason);
          }
          why = 'checks';
          prompt = await followUp(commitPrompt(ticket.id, opened.branch, dirty));
          resume = adapter.capabilities.resume;
          continue;
        }
        // The base as the worktree was started from it, so a clone with only `origin/<base>`
        // counts the agent's commits too. Under `land_per: epic`, the epic's branch (D-179).
        const from =
          baseCommit(root, landingBranch(limits, ticket)) ?? landingBranch(limits, ticket);
        if (commitsAhead(root, from, opened.branch).length === 0) {
          // An agent without Clara's tools ends this way with its question as its last word.
          const said = outcome.result.text.trim();
          const reason = `The agent ended without committing anything on ${opened.branch}.${said === '' ? '' : ` It said: ${tailOf(said, 600)}`}`;
          await blockTicket({ reason, question: checksQuestion(actor, ticket.id) });
          return await finish('failed', reason);
        }
        const commit = headCommit(opened.path);
        if (commit === undefined) {
          throw fail(
            'GIT_ERROR',
            `The worktree at ${opened.path} has no commit.`,
            'Look at it with `git -C <path> log`; Clara left it as it is.',
          );
        }

        let results: CheckRun[] = [];
        if (config.checks.length > 0) {
          record = { ...record, state: 'checking' };
          await store.save(record);
          options.onNotice?.({ type: 'checks', commit });
          // The checks count against the run's time limit as the agent does.
          const late = AbortSignal.timeout(
            Math.max(1, startedMs + limits.max_minutes * 60_000 - Date.now()),
          );
          results = await runChecks(config.checks, {
            cwd: opened.path,
            // The checks run code the agent wrote, so Clara run from them acts as the agent.
            env: { ...options.env, ...agentEnv, CLARA_COMMIT: commit },
            onResult: (result) => options.onNotice?.({ type: 'check', result }),
            signal: AbortSignal.any([stopper.signal, late]),
          });
          // Checks cut short say nothing about the work, so they are not recorded.
          if (stopper.signal.aborted) return await finish('stopped', stopper.why());
          if (late.aborted) {
            const reason = `The run reached its time limit of ${minutes(limits.max_minutes)} while its checks ran, so they were stopped.`;
            await blockTicket({ reason, question: limitQuestion(actor) });
            return await finish('limit', reason);
          }
          await call(verifyRecord, actor, { id: ticket.id, commit, results });
        }
        const ended = record.attempts.at(-1) as RunRecord['attempts'][number];
        record = {
          ...record,
          state: 'running',
          attempts: [...record.attempts.slice(0, -1), { ...ended, commit, gates: results }],
        };
        await store.save(record);

        const failed = results.filter((result) => !result.passed);
        if (failed.length === 0) {
          const said = outcome.result.text.trim();
          const summary =
            said === ''
              ? `${actor} committed its work on ${opened.branch}${results.length > 0 ? ', and every check passed' : ''}.`
              : said;
          await call(ticketComplete, actor, {
            id: ticket.id,
            summary: clip(mask(summary), 20_000),
            commit,
            branch: opened.branch,
          });
          return await finish('review', null);
        }
        if (n >= limits.max_attempts) {
          const names = failed.map((result) => result.name).join(', ');
          const reason = `The checks still failed after ${n} ${n === 1 ? 'attempt' : 'attempts'}: ${names}, on ${commit.slice(0, 12)}.`;
          await blockTicket({ reason, question: checksQuestion(actor, ticket.id) });
          return await finish('blocked', reason);
        }
        why = 'checks';
        prompt = await followUp(checksPrompt(commit, failed));
        resume = adapter.capabilities.resume;
      }
    } catch (error) {
      if (record.state !== 'finished') {
        const message = error instanceof Error ? error.message : String(error);
        const reason = `Clara could not go on with the run: ${message}`;
        // Before the agent started, the ticket goes back as it was; after, it is blocked with
        // the reason, so a person sees the work it holds.
        const putBack =
          claimedNow && record.attempts.length === 0
            ? call(ticketRelease, actor, { id: ticket.id })
            : blockTicket({ reason, question: checksQuestion(actor, ticket.id) });
        await putBack.catch(() => undefined);
        await finish('failed', reason);
      }
      throw error;
    }
  } finally {
    stopper.close();
    await store.release(ticket.id, record.id);
  }
}

/** Why an agent is not started: files of the checkout it loads by itself, not trusted here. */
export function filesNotTrusted(adapter: AgentAdapter, files: readonly TrustedCommand[]): string {
  const names = files.map((file) => file.name).join(', ');
  return files.length === 1
    ? `${adapter.title} would load ${names} from the checkout by itself, and what it holds now has not been trusted on this machine.`
    : `${adapter.title} would load ${names} from the checkout by itself, and what they hold now has not been trusted on this machine.`;
}

function filesQuestion(actor: string, files: readonly TrustedCommand[]): string {
  const them = files.length === 1 ? 'it' : 'them';
  return `Read ${them} in the worktree, then trust ${them} there with \`clara trust --yes\` or take ${them} out, and answer to let ${actor} carry on; or release the ticket to take it back.`;
}

function limitQuestion(actor: string): string {
  return `Answer to let ${actor} carry on from where it stopped, with a fresh set of limits, or release the ticket to take it back.`;
}

function checksQuestion(actor: string, id: string): string {
  return `Answer with what ${actor} should try next, and it carries on with ${id}; or release the ticket to take it back.`;
}
