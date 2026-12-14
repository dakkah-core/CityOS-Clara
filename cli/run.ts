/**
 * The command line: from words to an operation and back to text. It owns nothing a rule
 * depends on. Every change goes through the library's `execute`, so the CLI, the MCP
 * server and the web board agree by construction.
 *
 *   clara [global flags] <command> [arguments] [flags]
 *
 * Global flags may come anywhere before `--`. Exit codes: 0 success, 1 error, 2 bad usage,
 * 3 refused by a rule.
 */
import { execFile } from 'node:child_process';
import { hostname, userInfo } from 'node:os';
import { resolve } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import type { AgentAdapter } from '../library/conductor/adapter.js';
import { processAlive } from '../library/conductor/process.js';
import { type Env, systemEnv } from '../library/env.js';
import { type ClaraError, closest, fail, isClaraError, toClaraError } from '../library/errors.js';
import { gitRepoReader } from '../library/git/reader.js';
import { describeIssues, type SchemaIssue } from '../library/model/schemas.js';
import { isBranchName } from '../library/model/values.js';
import { claraHome } from '../library/node/home.js';
import { execute, type Result, type Session } from '../library/ops/engine.js';
import { loadBoard } from '../library/ops/load.js';
import { type AnyOperation, findOperation } from '../library/ops/registry.js';
import { diskLocalStore, diskStorage } from '../library/storage/fs.js';
import { VERSION } from '../library/version.js';
import { namedActor, resolveActor } from './actor.js';
import { flagName, type Positional, placePositionals, type TakenFlag, tokenize } from './args.js';
import { type KeptCache, markProject, openCache, saveCache } from './cache.js';
import type { ChatSpawn } from './chat.js';
import { forTerminal, jsonForTerminal, paint, wantsColour } from './colour.js';
import { COMMANDS, type CommandSpec, findCommand, PARENTS } from './commands.js';
import { CUSTOM, type Custom } from './custom.js';
import { commandFlags } from './flags.js';
import { commandHelp, groupHelp, mainHelp, synopsis } from './help.js';
import type { Notifier, NotifierOptions } from './notify.js';
import { readable } from './output.js';
import type { Printer } from './print.js';
import { type BoardPlace, findBoard, noBoard } from './where.js';

/** Everything the CLI touches in the outside world, so tests can drive it in-process. */
export interface CliIO {
  stdout(text: string): void;
  stderr(text: string): void;
  env: Record<string, string | undefined>;
  cwd: string;
  isTTY: boolean;
  /** The terminal width. Default 100. */
  columns?: number;
  /** The clock, ids and randomness. Tests pass a fixed one. Default: the system's. */
  clock?: Env;
  /** `git config user.name`. Tests pass their own. */
  gitName?: () => string | undefined;
  /** The login name of the machine. Tests pass their own. */
  loginName?: () => string | undefined;
  /** Runs a program with the terminal attached and returns its exit code, for `clara open`. */
  launch?: (command: string, args: string[]) => number;
  /**
   * Runs Claude Code in this terminal for `clara start` and resolves with its exit code. Tests
   * pass their own. Default: the program itself, with the terminal attached.
   */
  chat?: (spec: ChatSpawn) => Promise<number>;
  /**
   * Asks the person a question and returns the line they type, or nothing when input has
   * ended. Only set when both input and output are a terminal; without it Clara never asks.
   */
  ask?: (question: string) => Promise<string | undefined>;
  /** The process's own input and output, for `clara mcp`, which speaks a protocol on them. */
  streams?: () => { stdin: Readable; stdout: Writable; interactive: boolean };
  /** Resolves when the person asks a long-running command to stop, as with Ctrl-C. */
  until?: () => Promise<void>;
  /**
   * The folder of the built web app, for `clara export --static`. Tests pass a small one.
   * Default: the build that ships with Clara, or this checkout's `dist/web`.
   */
  webBuild?: () => string | undefined;
  /** Opens a link in a browser, for `clara serve --open`. Default: the system's browser. */
  browse?: (url: string) => Promise<void>;
  /** The agents `clara start` can start. Tests pass the fake agent. Default: Clara's adapters. */
  agents?: () => readonly AgentAdapter[];
  /** GitHub's `gh`, for landing approved work as a pull request. Tests pass a fake one. Default: `gh` from the PATH. */
  gh?: () => { command: string; args: string[] };
  /**
   * How to start this same `clara` again. The agent a run starts reaches the board through
   * it, as `clara mcp`, so the server it talks to is this version of Clara.
   */
  self?: () => { command: string; args: string[] };
  /** How to start `clara demo`'s scripted agent, and where its template is. */
  demo?: () => { agent: { command: string; args: string[] }; template: string };
  /** The folder of the workflow templates `clara github setup` writes from. */
  workflows?: () => string;
}

export interface Globals {
  json: boolean;
  quiet: boolean;
  colour?: boolean;
  as?: string;
  dir?: string;
  help: boolean;
}

export interface CallOptions {
  /** The operation creates the board, so there need not be one yet. */
  creating?: boolean;
  /** The command says what the operation's warnings say in its own words, so they are not printed. */
  silent?: boolean;
}

/** One run of one command: where, who, and how to print. */
export interface Context {
  io: CliIO;
  globals: Globals;
  printer: Printer;
  place: BoardPlace;
  /**
   * The session on the board, opened on first use. Fails with NO_BOARD when there is none,
   * unless `creating`: `clara init` opens a session on the folder it is about to create.
   */
  session(creating?: boolean): Session;
  /** Who is running the command. Looking it up may ask git, so it is a promise. */
  actor(): Promise<string>;
  /**
   * The person at this machine, from git's user name or the login, whoever `--as` or
   * `CLARA_ACTOR` names: for the one thing an agent starts on a person's behalf, the board's
   * page in their browser (D-156).
   */
  person(): Promise<string>;
  /** Runs an operation and prints its warnings. */
  call<O>(op: AnyOperation, input: unknown, options?: CallOptions): Promise<Result<O>>;
  /** Prints a warning to stderr, once per command however many operations give it. */
  warn(text: string): void;
  out(lines: readonly string[]): void;
  json(value: unknown): void;
  /**
   * Waits for the webhooks the command's changes started (SPEC D14), each a few seconds at
   * most, then keeps what the command learned about the board for the next one (D-042).
   */
  finish(): Promise<void>;
}

/** Takes the global flags out of the words, wherever they are before `--`. */
export function splitGlobals(argv: readonly string[]): {
  globals: Globals;
  rest: string[];
  /** Each global flag taken out, by the index in `rest` of the word it stood before. */
  taken: TakenFlag[];
} {
  const globals: Globals = { json: false, quiet: false, help: false };
  const rest: string[] = [];
  const taken: TakenFlag[] = [];
  const value = (i: number, name: string): string => {
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('-')) {
      throw fail('INVALID_INPUT', `${name} needs a value.`, `Write ${name} <value>.`);
    }
    return next;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const word = argv[i] as string;
    if (word === '--') {
      rest.push(...argv.slice(i));
      break;
    }
    if (word === '--json') globals.json = true;
    else if (word === '--quiet' || word === '-q') globals.quiet = true;
    else if (word === '--no-color' || word === '--no-colour') globals.colour = false;
    else if (word === '--color' || word === '--colour') globals.colour = true;
    else if (word === '--help' || word === '-h') globals.help = true;
    else if (word === '--as') {
      globals.as = value(i, '--as');
      i += 1;
    } else if (word.startsWith('--as=')) globals.as = word.slice(5);
    else if (word === '-C') {
      globals.dir = value(i, '-C');
      i += 1;
    } else {
      rest.push(word);
      continue;
    }
    taken.push({ word, at: rest.length });
  }
  return { globals, rest, taken };
}

/** `git config user.name` in `cwd`, or nothing when git or the setting is missing. */
function gitUserName(cwd: string): Promise<string | undefined> {
  return new Promise((done) => {
    execFile(
      'git',
      ['config', 'user.name'],
      { cwd, encoding: 'utf8', timeout: 2000, windowsHide: true },
      (error, stdout) => {
        const name = error ? '' : stdout.trim();
        done(name === '' ? undefined : name);
      },
    );
  });
}

function machineLogin(): string | undefined {
  try {
    return userInfo().username;
  } catch {
    return undefined;
  }
}

/**
 * The board's webhooks, with `./notify.js` loaded only when a committed change has a webhook to
 * meet: most commands commit nothing, and most boards have none, so `clara list` does not load
 * the webhooks' code and what it brings (D-071's budget). Changes reach the notifier in the
 * order they were committed, and `settle` waits for the load as well as the sending.
 */
function lazyNotifier(options: NotifierOptions): Notifier {
  let loaded: Promise<Notifier> | undefined;
  let queue: Promise<void> = Promise.resolve();
  let said = false;
  const report = (text: string): void => {
    if (said) return;
    said = true;
    options.report(text);
  };
  return {
    committed(change) {
      if (change.config.notify.length === 0) return;
      loaded ??= import('./notify.js').then(({ notifier }) => notifier(options));
      const ready = loaded;
      queue = queue
        .then(() => ready)
        .then(
          (sending) => sending.committed(change),
          () => report('The webhooks were not sent: their code could not be loaded.'),
        )
        // As the engine does with any listener: the change is saved whatever this does.
        .catch(() => {});
    },
    async settle() {
      await queue;
      await (await loaded?.catch(() => undefined))?.settle();
    },
  };
}

/** The run Clara started that this command runs in, from the environment it gave the agent. */
function runOf(env: Readonly<Record<string, string | undefined>>): { run?: string } {
  const run = env.CLARA_RUN || env.CLARA_PLAN_RUN;
  return run === undefined || run === '' ? {} : { run };
}

/**
 * A context like `context`, for the board of another folder: for `clara serve`, which serves
 * another of the person's projects when its page asks (D-166). Its caller finishes it.
 */
export function contextIn(context: Context, folder: string): Context {
  const { dir: _dir, ...globals } = context.globals;
  return makeContext({ ...context.io, cwd: folder }, globals);
}

function makeContext(io: CliIO, globals: Globals): Context {
  const place = findBoard(globals.dir === undefined ? io.cwd : resolve(io.cwd, globals.dir));
  const on = wantsColour(io.env, io.isTTY, globals.colour);
  let session: Session | undefined;
  let kept: KeptCache | undefined;
  let sending: Notifier | undefined;
  let actor: Promise<string> | undefined;
  // Set while the actor is being looked up with git, which takes tens of milliseconds.
  let lookingUp = false;
  // A command that runs several operations, like \`clara board\`, says each warning once.
  const warned = new Set<string>();
  const context: Context = {
    io,
    globals,
    place,
    printer: { paint: paint(on), columns: io.columns ?? 100 },
    session(creating = false) {
      if (session !== undefined) return session;
      if (place.problem !== undefined) throw place.problem;
      if (!place.exists && !creating) throw noBoard(place);
      kept = openCache(io.env, place.dir);
      // The board's webhooks, sent after each change any command here commits, `clara serve`'s
      // included; a problem with one is a warning, said once however many changes meet it.
      sending = lazyNotifier({
        root: place.root,
        home: claraHome(io.env),
        env: io.env,
        report: (text) => context.warn(text),
      });
      session = {
        storage: diskStorage(place.dir),
        local: diskLocalStore(place.dir),
        repo: gitRepoReader(place.root, place.dir),
        machine: { host: hostname(), alive: processAlive },
        env: io.clock ?? systemEnv(),
        cache: kept.cache,
        committed: sending.committed,
        ...runOf(io.env),
      };
      return session;
    },
    actor() {
      if (actor !== undefined) return actor;
      const sources = { flag: globals.as, env: io.env, loginName: io.loginName ?? machineLogin };
      if (namedActor(sources) !== undefined || io.gitName !== undefined) {
        actor = Promise.resolve().then(() => resolveActor({ ...sources, gitName: io.gitName }));
      } else {
        lookingUp = true;
        actor = gitUserName(place.root)
          .then((name) => resolveActor({ ...sources, gitName: () => name }))
          .finally(() => {
            lookingUp = false;
          });
      }
      actor.then(
        (name) => {
          context.printer.actor = name;
        },
        () => undefined,
      );
      return actor;
    },
    async person() {
      const name = io.gitName !== undefined ? io.gitName() : await gitUserName(place.root);
      return resolveActor({
        env: {},
        gitName: () => name,
        loginName: io.loginName ?? machineLogin,
      });
    },
    async call<O>(op: AnyOperation, input: unknown, options: CallOptions = {}): Promise<Result<O>> {
      const opened = context.session(options.creating === true);
      const asking = context.actor();
      // While git says who is asking, read the board into the session's cache, so the two
      // overlap instead of adding up. Anything wrong with the board is reported by the
      // operation itself, which reads it again from the cache.
      if (lookingUp && place.exists) await loadBoard(opened.storage, opened.cache).catch(() => {});
      const result = (await execute(op, opened, await asking, input)) as Result<O>;
      if (options.silent !== true) for (const warning of result.warnings) context.warn(warning);
      return result;
    },
    warn(text) {
      if (globals.quiet || warned.has(text)) return;
      warned.add(text);
      io.stderr(forTerminal(`warning: ${text}\n`));
    },
    // Everything Clara prints for people goes through forTerminal, and JSON through
    // jsonForTerminal: what the board holds is shown, never obeyed by the terminal.
    out(lines) {
      if (lines.length > 0) io.stdout(forTerminal(`${lines.join('\n')}\n`));
    },
    json(value) {
      io.stdout(jsonForTerminal(`${JSON.stringify(value, null, 2)}\n`));
    },
    async finish() {
      await sending?.settle();
      if (kept !== undefined) {
        saveCache(io.env, kept);
        markProject(io.env, kept.board);
      }
    },
  };
  return context;
}

/** Every name a command can be typed as, for "did you mean". */
function commandWords(): string[] {
  const words = new Set<string>(['help']);
  for (const command of COMMANDS) {
    words.add(command.name.split(' ')[0] as string);
    for (const alias of command.aliases ?? []) words.add(alias);
  }
  return [...words];
}

/**
 * Finds the command the words name, and the words left for it. Throws `UNKNOWN_COMMAND` for
 * words that name none. Exported so a test can hold every `clara …` hint to it.
 */
export function pick(words: readonly string[]): {
  spec?: CommandSpec;
  parent?: string;
  rest: string[];
} {
  const [first] = words;
  if (first === undefined) return { rest: [] };
  const command = COMMANDS.filter((candidate) => {
    const parts = candidate.name.split(' ');
    return (
      parts.length <= words.length &&
      (parts.length > 1 ||
        words.length === parts.length ||
        (candidate.args?.length ?? 0) > 0 ||
        words[parts.length]?.startsWith('-') === true) &&
      parts.every((part, index) => part === words[index])
    );
  }).sort((left, right) => right.name.split(' ').length - left.name.split(' ').length)[0];
  if (command !== undefined) {
    return { spec: command, rest: words.slice(command.name.split(' ').length) };
  }

  const parent = PARENTS.filter((candidate) => {
    const parts = candidate.split(' ');
    return parts.length <= words.length && parts.every((part, index) => part === words[index]);
  }).sort((left, right) => right.split(' ').length - left.split(' ').length)[0];
  if (parent !== undefined) {
    const parentLength = parent.split(' ').length;
    if (parentLength === words.length) return { parent, rest: [] };
    const subs = COMMANDS.filter((candidate) => candidate.name.startsWith(`${parent} `));
    const next = words[parentLength] as string;
    const own = findCommand(parent);
    const ownArgs = own?.args ?? [];
    // A top-level command can also own positional values that look like subcommands (for
    // example `release <ticket-id>`). Prefer its own command when no nested name is near.
    if (
      own !== undefined &&
      ownArgs.length > 0 &&
      !next.startsWith('-') &&
      !/^[a-z-]+$/.test(next)
    ) {
      return { spec: own, rest: words.slice(parentLength) };
    }
    const tails = subs.map((candidate) => candidate.name.slice(parent.length + 1));
    const near = closest(
      next,
      tails.map((value) => value.split(' ')[0] as string),
    );
    throw fail(
      'UNKNOWN_COMMAND',
      `Unknown command "${words.slice(0, parentLength + 1).join(' ')}".`,
      near !== undefined
        ? `Did you mean \`clara ${parent} ${near}\`? Run \`clara ${parent} --help\` to see them all.`
        : `Run \`clara ${parent} --help\` to see what it can do.`,
    );
  }
  const alias = findCommand(first);
  if (alias !== undefined) return { spec: alias, rest: words.slice(1) };
  if (first.startsWith('-')) {
    throw fail(
      'INVALID_INPUT',
      `Unknown flag ${first}.`,
      'Run `clara --help` to see the flags every command takes.',
    );
  }
  const near = closest(first, commandWords());
  throw fail(
    'UNKNOWN_COMMAND',
    `Unknown command "${first}".`,
    near !== undefined
      ? `Did you mean \`clara ${near}\`? Run \`clara --help\` to see every command.`
      : 'Run `clara --help` to see every command.',
  );
}

/**
 * Reads the words after a command into its input. `taken` are the global flags already taken
 * out of those words, by the index of the word each stood before.
 */
export function parseCommand(
  spec: CommandSpec,
  words: readonly string[],
  taken: readonly TakenFlag[] = [],
): Record<string, unknown> {
  const flags = commandFlags(spec);
  const args = spec.args ?? [];
  // The words of a query are not text: flags among them are flags.
  const from = args.findIndex((arg) => arg.rest === true && arg.key !== 'query');
  const parsed = tokenize(words, flags, spec.name, {
    query: args.some((arg) => arg.key === 'query'),
    taken,
    ...(from === -1 ? {} : { text: { key: (args[from] as Positional).key, from } }),
  });
  return placePositionals(parsed, spec.args ?? [], flags, spec.name, synopsis(spec));
}

/** Runs one command and returns its exit code: 0 success, 1 error, 2 bad usage, 3 refused. */
export async function run(argv: string[], io: CliIO): Promise<number> {
  if (argv[0] === '__complete') return await complete(argv.slice(1), io);
  const state: { globals: Globals; context?: Context } = {
    globals: { json: argv.includes('--json'), quiet: false, help: false },
  };
  let code: number;
  try {
    code = await command(argv, io, state);
  } catch (error) {
    code = report(io, state.globals, error);
  }
  try {
    // After a failed command too: what it read of the board is still true.
    await state.context?.finish();
  } catch (error) {
    return report(io, state.globals, error);
  }
  return code;
}

async function command(
  argv: string[],
  io: CliIO,
  state: { globals: Globals; context?: Context },
): Promise<number> {
  const { globals, rest: words, taken } = splitGlobals(argv);
  state.globals = globals;
  if (words[0] === '--version' || words[0] === '-v' || words[0] === '-V') {
    io.stdout(globals.json ? `${JSON.stringify({ version: VERSION })}\n` : `${VERSION}\n`);
    return 0;
  }
  const context = makeContext(io, globals);
  state.context = context;
  if (words[0] === 'help') return help(context, words.slice(1));
  if (words.length === 0) {
    if (globals.help) return help(context, []);
    return await (CUSTOM.home as Custom)(context, {});
  }
  const { spec, parent, rest } = pick(words);
  if (spec === undefined) {
    context.out(groupHelp(context.printer.paint, parent as string));
    return 0;
  }
  if (globals.help) {
    context.out(commandHelp(context.printer.paint, spec));
    return 0;
  }
  // The command's own words come off the front, so the places of global flags move with them.
  const offset = words.length - rest.length;
  const input = parseCommand(
    spec,
    rest,
    taken.map((flag) => ({ word: flag.word, at: flag.at - offset })).filter((flag) => flag.at > 0),
  );
  const custom = CUSTOM[spec.name];
  try {
    if (custom !== undefined) return await custom(context, input);
    return await runOperation(context, spec, input);
  } catch (error) {
    throw inCommandTerms(error, spec, input);
  }
}

/**
 * The command's operation refusing its input, said in the command's words: `--due` and
 * `<title>` where the operation says `due` and `title`, with the command's help as the next
 * step. Only fields the person typed are renamed, and only for the command's own operation; a
 * refusal of anything else is passed on as it is. The details keep the operation's names.
 */
export function inCommandTerms(
  error: unknown,
  spec: CommandSpec,
  input: Record<string, unknown>,
): unknown {
  if (!isClaraError(error) || error.code !== 'INVALID_INPUT' || spec.op === undefined) {
    return error;
  }
  const issues = error.details?.issues;
  if (error.details?.operation !== spec.op || !Array.isArray(issues)) return error;
  const flags = new Map(commandFlags(spec).map((flag) => [flag.key, flag.name]));
  const positionals = new Set((spec.args ?? []).map((arg) => arg.key));
  let renamed = false;
  const named = (issues as SchemaIssue[]).map((issue) => {
    const [top = '', ...inner] = issue.path.split('.');
    if (!Object.hasOwn(input, top)) return issue;
    const flag = flags.get(top);
    const name = positionals.has(top)
      ? `<${flagName(top)}>`
      : flag === undefined
        ? undefined
        : `--${flag}`;
    if (name === undefined) return issue;
    renamed = true;
    // `labels.2` is the third label given.
    const where =
      inner.length === 0
        ? name
        : inner.length === 1 && /^\d+$/.test(inner[0] as string)
          ? `${name}, value ${Number(inner[0]) + 1}`
          : `${name} ${inner.join('.')}`;
    return { path: where, message: issue.message };
  });
  if (!renamed) return error;
  return fail(
    'INVALID_INPUT',
    `${describeIssues(named)}.`,
    `\`clara ${spec.name} --help\` says what each takes.`,
    error.details,
  );
}

async function runOperation(
  context: Context,
  spec: CommandSpec,
  input: Record<string, unknown>,
): Promise<number> {
  const op = findOperation(spec.op as string) as AnyOperation;
  // `clara complete` hands in the commit the checkout is on, the one `clara verify` checked,
  // and the branch it is on, so approving has the branch to land. The base branch is not one.
  if (op.name === 'ticket.complete' && context.place.exists) {
    const { checkoutOf, currentCommit } = await import('./gates.js');
    if (input.commit === undefined) {
      const commit = currentCommit(context);
      if (commit !== undefined) input.commit = commit;
    }
    if (input.branch === undefined) {
      const { currentBranch } = await import('../library/git/repo.js');
      const branch = currentBranch(checkoutOf(context));
      const base = (await loadBoard(context.session().storage)).config.conductor.base_branch;
      if (branch !== undefined && branch !== base && isBranchName(branch)) input.branch = branch;
    }
  }
  const result = await context.call<Record<string, unknown>>(op, input);
  if (context.globals.json) {
    context.json(result.value);
    return 0;
  }
  context.out(readable(context, spec, input, result.value, op.readOnly || result.changed));
  return 0;
}

/**
 * `clara __complete <words...>`: what the completion scripts call on every Tab. Prints one
 * candidate per line, and nothing at all when anything goes wrong.
 */
async function complete(words: readonly string[], io: CliIO): Promise<number> {
  try {
    const { completeWords } = await import('./completion.js');
    const at = words.indexOf('-C');
    const folder =
      at >= 0 && at < words.length - 2 ? resolve(io.cwd, words[at + 1] as string) : io.cwd;
    const place = findBoard(folder);
    const candidates = completeWords(words, place.exists ? place.dir : undefined);
    if (candidates.length > 0) io.stdout(`${candidates.join('\n')}\n`);
  } catch {
    // A completion that fails offers nothing rather than printing an error into the prompt.
  }
  return 0;
}

function help(context: Context, words: readonly string[]): number {
  const p = context.printer.paint;
  if (words.length === 0) {
    context.out(mainHelp(p));
    return 0;
  }
  const { spec, parent } = pick(words);
  context.out(spec === undefined ? groupHelp(p, parent as string) : commandHelp(p, spec));
  return 0;
}

/** Prints an error to stderr and returns its exit code. */
export function report(io: CliIO, globals: Globals, raw: unknown): number {
  const error: ClaraError = isClaraError(raw) ? raw : toClaraError(raw);
  if (globals.json) {
    io.stderr(jsonForTerminal(`${JSON.stringify({ error: error.toJSON() })}\n`));
    return error.exitCode;
  }
  const p = paint(wantsColour(io.env, io.isTTY, globals.colour));
  const label = error.kind === 'refused' ? 'refused' : 'error';
  const lines = [`${p.red(p.bold(`${label}:`))} ${error.message}`];
  if (error.hint) lines.push(p.dim(error.hint));
  if (!isClaraError(raw)) {
    lines.push(
      p.dim('This is a bug in Clara. Please report it, with the command you ran:'),
      p.dim('https://github.com/sherwinvishesh/clara/issues'),
    );
    if (io.env.CLARA_DEBUG && raw instanceof Error && raw.stack) lines.push(raw.stack);
  }
  io.stderr(forTerminal(`${lines.join('\n')}\n`));
  return error.exitCode;
}
