/**
 * The commands that are more than one operation: the home screen, `init`, `doctor`,
 * `config`, `board`, `standup`, `search`, `open`, `release show`, `list --view` and
 * `completion`, from `gates.ts`, `trust` and `verify`, and `setup`, `mcp`, `serve`, `start`,
 * `top` and `board --watch`, which load their own modules. Each still changes the board only
 * through `execute`, so every rule holds; `setup` writes an agent's settings, never the board.
 * `idea` reads a file into the idea, `attach` reads an image file into a ticket's attachments,
 * and `plan` loads the planner.
 * Each one's `uses` in `commands.ts` names the operations it runs.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { REMOTE } from '../library/conductor/land.js';
import { fence } from '../library/context/fence.js';
import { oneLine } from '../library/context/render.js';
import { closest, fail, isClaraError } from '../library/errors.js';
import { getSection, HANDOFF_TITLE, parseCriteria } from '../library/format/body.js';
import { ARCHIVE_DIR, TICKETS_DIR } from '../library/format/paths.js';
import { hasRemote } from '../library/git/branch.js';
import { ATTACHMENT_LIMIT } from '../library/model/attachments.js';
import { assertKey, tryParseActor } from '../library/model/ids.js';
import {
  CHAT_AGENTS,
  type Config,
  type Release,
  type Ticket,
  type View,
} from '../library/model/types.js';
import {
  ensureWorkspace,
  LINK_FILE,
  readWorkspace,
  type Workspace,
  writeLink,
} from '../library/node/workspace.js';
import { cutText } from '../library/ops/context.js';
import { type AnyOperation, findOperation } from '../library/ops/registry.js';
import { calculateProgramProgress, formatProgramProgress } from '../library/program/progress.js';
import type { ProgramProjection } from '../library/program/projection.js';
import {
  formatProgramQueryUnknown,
  programQueryError,
  selectProgramItems,
} from '../library/program/query.js';
import { PROGRAM_TABLE_SORT_KEYS, type ProgramTableSortKey } from '../library/program/view.js';
import { assertRealFolder } from '../library/storage/fs.js';
import { boardColumns, boardSections } from './board-view.js';
import { findCommand } from './commands.js';
import type { FoundExport } from './detect.js';
import { fitSections } from './live.js';
import { readable } from './output.js';
import { colourStatus, heading, plural, table, ticketTable } from './print.js';
import { keepPrivate, keptLines } from './private.js';
import type { CallOptions, Context } from './run.js';
import { boardCheckout } from './where.js';

export type Custom = (context: Context, input: Record<string, unknown>) => Promise<number>;

type Value = Record<string, unknown>;

function op(name: string): AnyOperation {
  return findOperation(name) as AnyOperation;
}

async function value<T = Value>(
  context: Context,
  name: string,
  input: Value = {},
  options: CallOptions = {},
): Promise<T> {
  return (await context.call<T>(op(name), input, options)).value;
}

const listOf = async (context: Context, query: string, archived = false, options?: CallOptions) =>
  value<{ tickets: Ticket[]; count: number }>(context, 'ticket.list', { query, archived }, options);

/** A value written into a query as one quoted term, whatever it holds. */
export function quoted(text: string): string {
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\*/g, '\\*')}"`;
}

// ------------------------------------------------------------------------------------------
// The home screen: `clara` on its own
// ------------------------------------------------------------------------------------------

const home: Custom = async (context) => {
  const p = context.printer.paint;
  if (context.place.problem !== undefined) throw context.place.problem;
  if (!context.place.exists) {
    if (context.globals.json) {
      context.json({ board: null });
      return 0;
    }
    if (context.place.worktree !== undefined) {
      // init refuses here (D-055), so offering to run it would only lead to that refusal.
      context.out([
        `This is a git worktree of ${context.place.root}, which has no Clara board yet.`,
        `Set one up there with ${p.bold('clara init')}; this worktree will use it.`,
      ]);
      return 0;
    }
    const ask = context.io.ask;
    if (ask !== undefined && context.io.isTTY) {
      context.out(['There is no Clara board here.']);
      const answer = (await ask('Set one up now? [Y/n] ')) ?? 'n';
      if (/^(y|yes|)$/i.test(answer.trim())) return init(context, {});
      return 0;
    }
    context.out([
      'There is no Clara board here.',
      `Set one up with ${p.bold('clara init')}, or see every command with ${p.bold('clara help')}.`,
      `${p.bold('clara projects')} lists every Clara project on this machine.`,
    ]);
    return 0;
  }
  const show = await value(context, 'project.show');
  // The screen ends by saying how many files cannot be read, so the warnings that the
  // tickets it lists are short of them would say it twice.
  const silent = { silent: true };
  const inbox = await value<{ blocked: Ticket[]; review: Ticket[]; mentions: Value[] }>(
    context,
    'activity.inbox',
    {},
    silent,
  );
  const progress = await listOf(context, 'status:in_progress', false, silent);
  const next = await value<{ tickets: Ticket[]; ready: number }>(
    context,
    'ticket.next',
    { limit: 5 },
    silent,
  );
  if (context.globals.json) {
    // Everything the screen shows, so a script sees what a person sees (D-049).
    context.json({
      board: { key: show.key, name: show.name },
      active_sprint: show.active_sprint ?? null,
      needs_you: inbox,
      in_progress: progress.tickets,
      ready: next.tickets,
      ready_count: next.ready,
      problems: show.problems,
    });
    return 0;
  }
  const pr = context.printer;
  const sprint = show.active_sprint as { id: string; name: string; end?: string } | undefined;
  const lines = [
    `${p.bold(show.name as string)} ${p.dim(`(${show.key as string})`)}${sprint ? p.dim(` · sprint ${sprint.id} ${sprint.name}${sprint.end ? `, ends ${sprint.end}` : ''}`) : ''}`,
  ];
  const needs = inbox.blocked.length + inbox.review.length + inbox.mentions.length;
  lines.push('', heading(p, 'Needs you', needs));
  if (needs === 0) lines.push(p.dim('  Nothing.'));
  for (const ticket of inbox.blocked) {
    lines.push(
      `  ${p.bold(ticket.id)}  ${colourStatus(p, 'blocked')}  ${ticket.blocked_question ?? ticket.blocked_reason ?? ticket.title}`,
    );
  }
  for (const ticket of inbox.review) {
    lines.push(`  ${p.bold(ticket.id)}  ${colourStatus(p, 'in_review')}  ${ticket.title}`);
  }
  for (const mention of inbox.mentions) {
    const ticket = mention.ticket as Ticket;
    const event = mention.event as { actor: string };
    lines.push(`  ${p.bold(ticket.id)}  ${event.actor} mentioned you  ${p.dim(ticket.title)}`);
  }
  lines.push('', heading(p, 'In progress', progress.count));
  lines.push(
    ...(progress.count === 0 ? [p.dim('  Nothing.')] : indented(ticketTable(pr, progress.tickets))),
  );
  lines.push('', heading(p, 'Ready', next.ready));
  lines.push(
    ...(next.tickets.length === 0
      ? [p.dim('  Nothing is ready to pick up.')]
      : indented(ticketTable(pr, next.tickets))),
  );
  if (!context.globals.quiet) {
    const problems = show.problems as unknown[];
    if (problems.length > 0) {
      lines.push(
        '',
        p.yellow(`${plural(problems.length, 'file')} cannot be read. Run clara doctor.`),
      );
    }
    lines.push('', p.dim(`${p.bold('clara help')} shows every command.`));
  }
  context.out(lines);
  return 0;
};

const indented = (lines: string[]): string[] => lines.map((line) => `  ${line}`);

// ------------------------------------------------------------------------------------------
// Setup
// ------------------------------------------------------------------------------------------

const init: Custom = async (context, input) => {
  const p = context.printer.paint;
  const root = context.place.root;
  if (context.place.problem !== undefined) throw context.place.problem;
  // A `.clara` that is a link, even a broken one, is refused as every other command refuses
  // it, rather than read as a board that is already there or written through.
  if (context.place.workspace === undefined) assertRealFolder(context.place.dir);
  if (context.place.exists) {
    throw fail(
      'BOARD_EXISTS',
      `There is a board here already: ${context.place.dir}.`,
      'Run `clara` to see it, or `clara doctor` if it seems broken.',
    );
  }
  if (context.place.worktree !== undefined) {
    // A worktree shares the main checkout's board (D-055). Made from here, the board would
    // land in that checkout, on whatever branch it has, while this one reads "Created".
    throw fail(
      'NO_BOARD',
      `This is a git worktree of ${root}, which has no Clara board yet.`,
      `Run \`clara init\` in the main checkout, ${root}; this worktree will use that board.`,
    );
  }
  const { findAgentCommands, findExports, proposeChecks, proposeKey, proposeSetup } = await import(
    './detect.js'
  );
  const folder = basename(root);
  let key = typeof input.key === 'string' ? input.key : proposeKey(folder);
  let name = typeof input.name === 'string' ? input.name : folder;
  // Workspace mode (D13, 2): the board goes in the workspace's folder for this key, and the
  // repository gets a `.clara.json` that points there. A link already here names both.
  let workspace: Workspace | undefined = context.place.workspace?.workspace;
  if (context.place.workspace !== undefined) {
    if (
      typeof input.workspace === 'string' &&
      resolve(context.io.cwd, input.workspace) !== workspace?.dir
    ) {
      throw fail(
        'BOARD_EXISTS',
        `This repository's ${LINK_FILE} already points at the workspace ${workspace?.dir}.`,
        `Edit or remove ${LINK_FILE} to use another.`,
      );
    }
    key = context.place.workspace.project;
  } else if (typeof input.workspace === 'string') {
    if (existsSync(join(root, '.clara'))) {
      throw fail(
        'BOARD_EXISTS',
        `This repository has a board of its own in ${join(root, '.clara')}.`,
        'A repository keeps its board in .clara or in a workspace, not both.',
      );
    }
    const at = resolve(context.io.cwd, input.workspace);
    workspace = ensureWorkspace(at, basename(at)).workspace;
  }
  const joins = (wanted: string): boolean =>
    workspace !== undefined && existsSync(join(workspace.dir, assertKey(wanted), 'config.json'));
  // A project the workspace already has is joined only under a key the person named: a key
  // Clara proposed from the folder's name could be another repository's project.
  const named = typeof input.key === 'string' || context.place.workspace !== undefined;
  if (workspace !== undefined && named && joins(key)) return linkTo(context, workspace, key);
  const ask = context.io.ask;
  const interactive =
    input.yes !== true && ask !== undefined && context.io.isTTY && !context.globals.json;
  if (workspace !== undefined && !interactive && joins(key)) {
    throw fail(
      'BOARD_EXISTS',
      `The workspace ${workspace.name} already has a project ${key}, which may be another repository's.`,
      `Join it with \`clara init --workspace ${input.workspace ?? workspace.dir} --key ${key}\`, or give this repository a key of its own with \`--key\`.`,
    );
  }
  let checks = proposeChecks(root);
  let setup = proposeSetup(root);
  const agents = findAgentCommands(context.io.env);
  // Tickets nobody is assigned go to an agent found here, Claude Code first, so `clara start`
  // works on the first ticket. It is one routing rule in config.json, changed like any other.
  const agent = agents.includes('claude') ? 'claude' : agents[0];
  if (interactive && ask !== undefined) {
    if (typeof input.name !== 'string')
      name = ((await ask(`Project name [${name}]: `)) ?? '').trim() || name;
    if (!named) {
      key = ((await ask(`Ticket prefix [${key}]: `)) ?? '').trim() || key;
      if (workspace !== undefined && joins(key)) return linkTo(context, workspace, key);
    }
    if (checks.length > 0) {
      context.out([
        'Checks that must pass before work is reviewed:',
        ...checks.map((check) => `  ${check.name}: ${check.run}`),
      ]);
      const keep = ((await ask('Use these checks? [Y/n] ')) ?? '').trim();
      if (/^(n|no)$/i.test(keep)) checks = [];
    }
    if (setup.length > 0) {
      context.out([
        'Setup commands, run first in the worktree of each agent run:',
        ...setup.map((command) => `  ${command}`),
      ]);
      const keep = ((await ask('Use these setup commands? [Y/n] ')) ?? '').trim();
      if (/^(n|no)$/i.test(keep)) setup = [];
    }
  }
  if (workspace !== undefined) {
    if (joins(key)) return linkTo(context, workspace, key);
    // The board is made in the workspace: the session, opened from here on, reads there.
    Object.assign(context.place, { dir: join(workspace.dir, key) });
  }
  const actor = await context.actor();
  const people = actor.startsWith('agent:') ? [] : [actor];
  const template = typeof input.template === 'string' ? input.template : undefined;
  const result = await context.call<{
    config: Config;
    templates: string[];
    views: string[];
    tickets: string[];
  }>(
    op('project.init'),
    {
      key,
      name,
      people,
      checks,
      setup,
      ...(template !== undefined && { template }),
      ...(agent !== undefined && { agent }),
      ...(input.private === true && { private: true }),
      // Approval opens a pull request by default; with no origin to push to, it merges here.
      ...(!hasRemote(root, REMOTE) && { on_approve: 'merge' as const }),
    },
    { creating: true },
  );
  // A link that was already here named this project; it is kept as its author wrote it.
  const linked =
    workspace === undefined || context.place.workspace !== undefined
      ? undefined
      : writeLink(root, workspace, key);
  // Another tool's board in the repository (D14): offered at a terminal, named otherwise. Its
  // tickets are made only when someone says so, as `clara import` makes them only with --apply.
  const exports = findExports(root);
  // A private board is left out of git by the repository's .gitignore. A workspace's board is
  // in no checkout's folder, so there is nothing to leave out.
  const kept =
    input.private === true && workspace === undefined
      ? keepPrivate(root, boardCheckout(context.place)?.board ?? '.clara', true)
      : undefined;
  if (context.globals.json) {
    context.json({
      ...result.value,
      agents,
      exports,
      ...(workspace !== undefined && { workspace: { dir: workspace.dir, name: workspace.name } }),
    });
    return 0;
  }
  const { config, templates, views, tickets } = result.value;
  // What a project template laid down, in the same table as what was found.
  const limits = Object.entries(config.wip_limits).map(([status, limit]) => `${status} ${limit}`);
  const started: string[][] =
    template === undefined
      ? []
      : [
          ['  Template', `${template}, with work-in-progress limits ${limits.join(', ')}`],
          ['  Ticket templates', `${templates.join(', ')}, in .clara/templates`],
          ...(views.length > 0 ? [['  Views', views.join(', ')]] : []),
          ...(tickets.length > 0
            ? [['  Tickets', `${tickets.length}, ${tickets[0]} to ${tickets.at(-1)}`]]
            : []),
        ];
  const lines = [
    `Created a board for ${p.bold(config.name)} ${p.dim(`(${config.key})`)} in ${
      workspace === undefined ? '.clara/' : `the workspace ${workspace.name}, ${context.place.dir}`
    }`,
  ];
  if (linked !== undefined) lines.push(`Linked this repository to it with ${LINK_FILE}.`);
  if (kept !== undefined) lines.push(...keptLines(kept, '.clara', true));
  if (context.globals.quiet) {
    context.out(lines);
    return 0;
  }
  lines.push(
    '',
    ...table(
      [
        [
          '  Checks',
          config.checks.length > 0
            ? config.checks.map((check) => `${check.name} (${check.run})`).join(', ')
            : p.dim(
                'none found. Add them later with clara config checks \'[{"name":"test","run":"npm test"}]\'',
              ),
        ],
        [
          '  Setup',
          config.conductor.setup.length > 0
            ? config.conductor.setup.join(', ')
            : p.dim('none. Add them later with clara config conductor.setup \'["npm ci"]\''),
        ],
        [
          '  Approval',
          config.conductor.on_approve === 'merge'
            ? 'merges the work into this checkout, since there is no origin to open a pull request on'
            : config.conductor.on_approve === 'pr'
              ? 'opens a pull request on origin'
              : 'lands nothing',
        ],
        [
          '  Agents',
          agents.length > 0
            ? `${agents.join(', ')} found on this machine; tickets nobody is assigned go to ${config.routing[0]?.agent ?? agent}`
            : p.dim('none found on this machine'),
        ],
        ['  People', config.people.length > 0 ? config.people.join(', ') : p.dim('none yet')],
        ...started,
      ],
      context.printer.columns,
      1,
    ),
    '',
    p.bold('Next'),
    `  clara serve --open  ${p.dim('(the board in your browser, with what to do first)')}`,
    tickets.length > 0
      ? `  clara list epic:${tickets[0]}`
      : templates.includes('feature')
        ? `  clara add "The first thing to do" --template feature`
        : `  clara add "The first thing to do"`,
    kept !== undefined
      ? `  git add .gitignore && git commit -m "chore: keep the Clara board on this machine"`
      : workspace === undefined
        ? '  git add .clara && git commit -m "chore: set up Clara"'
        : `  git add ${LINK_FILE} && git commit -m "chore: keep the board in a Clara workspace"`,
  );
  const offered: FoundExport[] = [];
  for (const found of exports) {
    const command = `clara import ${found.source} ${found.path}`;
    if (!interactive) {
      lines.push(`  ${command} ${p.dim(`(${found.name} keeps its tickets here)`)}`);
    } else offered.push(found);
  }
  context.out(lines);
  for (const found of offered) {
    const name = found.name;
    const keep = (
      (await ask?.(`Import the ${name} tickets in ${found.path}? [y/N] `)) ?? ''
    ).trim();
    if (!/^(y|yes)$/i.test(keep)) {
      context.out([
        `Left ${found.path} alone. Import it later with clara import ${found.source} ${found.path}.`,
      ]);
      continue;
    }
    const { importBoard } = await import('./import.js');
    await importBoard(context, { source: found.source, path: join(root, found.path), apply: true });
  }
  return 0;
};

/** Joins a project the workspace already has: only `.clara.json` is written. */
async function linkTo(context: Context, workspace: Workspace, key: string): Promise<number> {
  const p = context.printer.paint;
  const fresh = readWorkspace(workspace.dir);
  const file = writeLink(context.place.root, fresh, key);
  if (context.globals.json) {
    context.json({ linked: key, workspace: { dir: fresh.dir, name: fresh.name }, file });
    return 0;
  }
  context.out([
    `Linked this repository to ${p.bold(key)} in the workspace ${p.bold(fresh.name)} (${fresh.dir}) with ${LINK_FILE}.`,
    ...(context.globals.quiet
      ? []
      : [
          '',
          p.bold('Next'),
          '  clara',
          `  git add ${LINK_FILE} && git commit -m "chore: keep the board in a Clara workspace"`,
        ]),
  ]);
  return 0;
}

interface Finding {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  hint: string;
  fix?: string;
}

const doctor: Custom = async (context, input) => {
  const p = context.printer.paint;
  const line = (finding: Finding): string[] => [
    `${finding.severity === 'error' ? p.red('error  ') : p.yellow('warning')}  ${finding.message}`,
    ...(finding.hint ? [`         ${p.dim(finding.hint)}`] : []),
  ];
  if (input.fix === true) {
    const result = await value<{ fixed: { message: string }[]; left: Finding[] }>(
      context,
      'doctor.fix',
    );
    const errors = result.left.filter((finding) => finding.severity === 'error').length;
    if (context.globals.json) {
      context.json(result);
      return errors > 0 ? 1 : 0;
    }
    const lines: string[] = [];
    if (result.fixed.length === 0) lines.push('There was nothing to fix.');
    else {
      lines.push(heading(p, 'Fixed', result.fixed.length));
      lines.push(...result.fixed.map((fixed) => `  ${p.green('fixed')}  ${fixed.message}`));
    }
    if (result.left.length > 0) {
      lines.push('', heading(p, 'Left for a person', result.left.length));
      lines.push(...result.left.flatMap(line));
    } else if (result.fixed.length > 0) {
      lines.push('', 'The board is healthy now. Commit the fix so everyone gets it.');
    }
    context.out(lines);
    return errors > 0 ? 1 : 0;
  }
  const result = await value<{
    findings: Finding[];
    errors: number;
    warnings: number;
    fixable: number;
  }>(context, 'doctor.check');
  if (context.globals.json) {
    context.json(result);
    return result.errors > 0 ? 1 : 0;
  }
  if (result.findings.length === 0) {
    context.out(['The board is healthy.']);
    return 0;
  }
  const counts = [
    ...(result.errors > 0 ? [plural(result.errors, 'error')] : []),
    ...(result.warnings > 0 ? [plural(result.warnings, 'warning')] : []),
  ].join(' and ');
  const lines = [...result.findings.flatMap(line), ''];
  lines.push(
    result.fixable > 0
      ? `${counts}. ${p.bold('clara doctor --fix')} can fix ${result.fixable === result.findings.length ? (result.fixable === 1 ? 'it' : 'all of them') : `${result.fixable} of them`}.`
      : `${counts}. None of them can be fixed for you; each says what to do.`,
  );
  context.out(lines);
  return result.errors > 0 ? 1 : 0;
};

/** Every setting as `dotted.key = value`, the way `clara config <key> <value>` writes it. */
export function flattenConfig(config: Value): [string, unknown][] {
  const rows: [string, unknown][] = [];
  const walk = (prefix: string, node: unknown) => {
    if (
      node !== null &&
      typeof node === 'object' &&
      !Array.isArray(node) &&
      Object.keys(node).length > 0
    ) {
      for (const [key, child] of Object.entries(node))
        walk(prefix === '' ? key : `${prefix}.${key}`, child);
    } else rows.push([prefix, node]);
  };
  const { extra, ...known } = config;
  walk('', known);
  if (extra !== null && typeof extra === 'object') walk('', extra);
  return rows;
}

const shown = (setting: unknown): string =>
  typeof setting === 'string' ? setting : JSON.stringify(setting);

/** What a value typed on the command line means: JSON when it reads as JSON, else text. */
function settingValue(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

const config: Custom = async (context, input) => {
  const p = context.printer.paint;
  const key = input.key as string | undefined;
  const raw = input.value as string | undefined;
  if (key === undefined) {
    const result = await value<{ config: Value }>(context, 'config.get');
    if (context.globals.json) context.json(result);
    else {
      const rows = flattenConfig(result.config).map(([name, setting]) => [
        p.bold(name),
        shown(setting),
      ]);
      context.out(table(rows, context.printer.columns, 1));
    }
    return 0;
  }
  if (raw !== undefined && input.unset === true) {
    throw fail(
      'INVALID_INPUT',
      'Give a value or --unset, not both.',
      `Write \`clara config ${key} <value>\` to change it, or \`clara config ${key} --unset\` to remove it.`,
    );
  }
  if (raw === undefined && input.unset !== true) {
    const result = await value<{ config: Value }>(context, 'config.get');
    const { extra, ...known } = result.config;
    let node: unknown = { ...(extra as Value | undefined), ...known };
    for (const part of key.split('.')) {
      node =
        node !== null && typeof node === 'object' && !Array.isArray(node)
          ? (node as Value)[part]
          : undefined;
    }
    if (node === undefined) {
      const names = flattenConfig(result.config).map(([name]) => name);
      const near = closest(key, names);
      throw fail(
        'NOT_FOUND',
        `There is no setting "${key}".`,
        near !== undefined
          ? `Did you mean ${near}? Run \`clara config\` to see them all.`
          : 'Run `clara config` to see every setting.',
      );
    }
    if (context.globals.json) context.json({ key, value: node });
    else
      context.out([
        typeof node === 'object' && node !== null ? JSON.stringify(node, null, 2) : shown(node),
      ]);
    return 0;
  }
  const change =
    input.unset === true ? { key, unset: true } : { key, value: settingValue(raw as string) };
  const result = await value<{ config: Value }>(context, 'config.set', change);
  // brain.private is kept by the repository's .gitignore, which Clara edits as it is switched.
  const checkout = key === 'brain.private' ? boardCheckout(context.place) : undefined;
  const on = (result.config.brain as Value | undefined)?.private === true;
  const kept =
    checkout === undefined || context.place.workspace !== undefined
      ? undefined
      : keepPrivate(checkout.root, checkout.board, on);
  if (context.globals.json) context.json(result);
  else
    context.out([
      input.unset === true
        ? `Removed ${p.bold(key)}.`
        : `Set ${p.bold(key)} to ${shown(settingValue(raw as string))}.`,
      ...(kept === undefined || checkout === undefined ? [] : keptLines(kept, checkout.board, on)),
    ]);
  return 0;
};

const completion: Custom = async (context, input) => {
  const { completionScript, SHELLS } = await import('./completion.js');
  const shell = String(input.shell);
  if (!(SHELLS as readonly string[]).includes(shell)) {
    const near = closest(shell, [...SHELLS]);
    throw fail(
      'INVALID_INPUT',
      `There is no completion for "${shell}".`,
      `${near !== undefined ? `Did you mean ${near}? ` : ''}Clara has completions for ${SHELLS.join(', ')}.`,
    );
  }
  context.io.stdout(completionScript(shell as (typeof SHELLS)[number]));
  return 0;
};

// ------------------------------------------------------------------------------------------
// Tickets
// ------------------------------------------------------------------------------------------

/** The program a person edits files with, and its own arguments, from VISUAL or EDITOR. */
export function editorOf(
  env: Record<string, string | undefined>,
  platform = process.platform,
): string[] {
  const text = (env.VISUAL ?? env.EDITOR ?? '').trim();
  if (text === '') return [platform === 'win32' ? 'notepad' : 'vi'];
  return text.split(/\s+/);
}

function launchProgram(command: string, args: string[]): number {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error !== undefined) {
    throw fail(
      'INVALID_INPUT',
      `Could not start the editor "${command}": ${result.error.message}`,
      'Set EDITOR to the program you edit files with, such as EDITOR="code --wait".',
    );
  }
  return result.status ?? 1;
}

/** Where the file of a ticket that cannot be read is, from the refusal that says so. */
function unreadableFile(error: unknown): string | undefined {
  if (!isClaraError(error) || error.code !== 'PARSE_ERROR') return undefined;
  const path = error.details?.path;
  return typeof path === 'string' && /^(tickets|archive)\/[^/\\]+\.md$/.test(path)
    ? path
    : undefined;
}

const open: Custom = async (context, input) => {
  let path: string;
  try {
    const got = await value<{ ticket: Ticket; archived: boolean }>(context, 'ticket.get', {
      id: input.id,
    });
    path = join(context.place.dir, got.archived ? ARCHIVE_DIR : TICKETS_DIR, `${got.ticket.id}.md`);
  } catch (error) {
    // Editing the file is how a ticket that cannot be read gets fixed, so it opens anyway.
    const broken = unreadableFile(error);
    if (broken === undefined) throw error;
    path = join(context.place.dir, broken);
    context.warn(
      `${(error as Error).message} Fix it in the file, then run \`clara doctor\` to check.`,
    );
  }
  // An editor needs a terminal. Without one, as in a script, an agent or a pipe, Clara
  // says where the file is instead of starting a program nobody can see.
  if (!context.io.isTTY || context.globals.json) {
    if (context.globals.json) context.json({ path, opened: false });
    else context.out([path]);
    return 0;
  }
  const [command, ...args] = editorOf(context.io.env);
  const launch = context.io.launch ?? launchProgram;
  const code = launch(command as string, [...args, path]);
  return code === 0 ? 0 : 1;
};

const list: Custom = async (context, input) => {
  const spec = findCommand('list');
  let query = typeof input.query === 'string' ? input.query : '';
  if (typeof input.view === 'string') {
    const views = (await value<{ views: View[] }>(context, 'view.list')).views;
    const view = views.find((candidate) => candidate.name === input.view);
    if (view === undefined) {
      const near = closest(
        input.view,
        views.map((candidate) => candidate.name),
      );
      throw fail(
        'NOT_FOUND',
        `There is no saved view "${input.view}".`,
        near !== undefined
          ? `Did you mean ${near}? Run \`clara view list\` to see them all.`
          : 'Run `clara view list` to see the saved views.',
      );
    }
    query = query === '' ? view.query : `(${view.query}) ${query}`;
  }
  const result = await listOf(context, query, input.archived === true);
  if (context.globals.json) context.json(result);
  else if (spec !== undefined) context.out(readable(context, spec, { ...input, query }, result));
  return 0;
};

const search: Custom = async (context, input) => {
  const text = String(input.text).trim();
  // Each word on its own, so `search sign links` finds "Send sign-in links".
  const words = text.split(/\s+/).filter((word) => word !== '');
  const query = words.map((word) => `text:${quoted(word)}`).join(' ');
  const result = await listOf(context, query, input.archived === true);
  if (context.globals.json) {
    context.json(result);
    return 0;
  }
  if (result.count === 0) {
    context.out([`No ticket mentions "${text}".`]);
    return 0;
  }
  context.out([
    ...ticketTable(context.printer, result.tickets),
    ...(context.globals.quiet ? [] : [context.printer.paint.dim(plural(result.count, 'ticket'))]),
  ]);
  return 0;
};

const PROGRAM_SEARCH_DEFAULT_LIMIT = 50;
const PROGRAM_SEARCH_MAX_LIMIT = 200;

const programSearch: Custom = async (context, input) => {
  let query = typeof input.query === 'string' ? input.query : '';
  const requestedView = typeof input.view === 'string' ? input.view.trim() : '';
  let selectedView:
    | {
        name: string;
        observed_at: string;
        sort?: { key: string; direction: 'asc' | 'desc' };
      }
    | undefined;
  if (requestedView !== '') {
    if (query.trim() !== '') {
      throw fail(
        'INVALID_INPUT',
        'Choose either a Program query or --view, not both.',
        'Remove the positional query or --view and retry.',
      );
    }
    const listed = await value<{
      views: Array<{
        view: { name: string; query: string; sort?: { key: string; direction: 'asc' | 'desc' } };
        tag: string;
      }>;
      diagnostics: Array<{ file_name: string; state: string; message: string }>;
      observed_at: string;
    }>(context, 'program.view.list', { name: requestedView });
    const entry = listed.views.find((candidate) => candidate.view.name === requestedView);
    if (entry === undefined) {
      const diagnostic = listed.diagnostics.find(
        (candidate) => candidate.file_name === `${requestedView}.json`,
      );
      if (diagnostic?.state === 'unsupported_version') {
        throw fail(
          'UNSUPPORTED_VERSION',
          diagnostic.message,
          'Upgrade Clara before using this Program view.',
        );
      }
      if (diagnostic?.state === 'invalid_query') {
        throw fail(
          'INVALID_QUERY',
          diagnostic.message,
          'Repair the saved Program view before using it.',
        );
      }
      if (diagnostic !== undefined) {
        throw fail(
          'PARSE_ERROR',
          diagnostic.message,
          'Repair the saved Program view before using it.',
        );
      }
      throw fail(
        'NOT_FOUND',
        `There is no readable saved Program view named ${requestedView}.`,
        'Run `clara program view list` to see available Program presets.',
      );
    }
    query = entry.view.query;
    selectedView = {
      name: entry.view.name,
      observed_at: listed.observed_at,
      ...(entry.view.sort === undefined ? {} : { sort: entry.view.sort }),
    };
  }
  if (query.trim() === '' && selectedView === undefined) {
    throw fail(
      'INVALID_QUERY',
      'Program search needs a nonempty query.',
      'Add a search term or use `--view <name>` to run a saved Program preset.',
    );
  }
  const queryError = programQueryError(query);
  if (queryError !== undefined) {
    throw fail(
      'INVALID_QUERY',
      queryError,
      'Correct the query and try again. Program search uses the field list shown by `clara program search --help`.',
    );
  }
  const limit = input.limit ?? PROGRAM_SEARCH_DEFAULT_LIMIT;
  if (
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > PROGRAM_SEARCH_MAX_LIMIT
  ) {
    throw fail(
      'INVALID_INPUT',
      `--limit must be a whole number from 1 to ${PROGRAM_SEARCH_MAX_LIMIT}.`,
      `Choose --limit between 1 and ${PROGRAM_SEARCH_MAX_LIMIT}; the default is ${PROGRAM_SEARCH_DEFAULT_LIMIT}.`,
    );
  }

  // One operation supplies both the complete recorded Program and its bounded selected-board
  // ticket projection, so query results share one observed board/file revision.
  const projection = await value<ProgramProjection>(context, 'program.project');
  const selection = selectProgramItems({
    program: projection.program,
    projection: projection.items,
    query,
  });
  if (!selection.valid) {
    // The preflight above should make this unreachable; never use the Web fallback as CLI output.
    throw fail(
      'INVALID_QUERY',
      selection.error ?? 'Program query is invalid.',
      'Correct the query and retry.',
    );
  }
  const projectionByItem = new Map(projection.items.map((item) => [item.item_id, item]));
  const progressByItem = calculateProgramProgress(projection.program);
  const toRow = (item: ProgramProjection['program']['items'][number]) => {
    const link = projectionByItem.get(item.id);
    const ticket = link?.ticket;
    const progress = progressByItem[item.id];
    return {
      item_id: item.id,
      matched_by: (['program', 'ticket'] as const).filter((source) =>
        selection.matchSources.get(item.id)?.has(source),
      ),
      title: ticket === undefined ? item.title : ticket.title,
      title_source:
        ticket !== undefined
          ? 'selected_board_ticket'
          : item.ticket_id
            ? 'recorded_snapshot'
            : 'program_record',
      kind: item.kind,
      program_status_recorded: item.status ?? null,
      program_owner_recorded: item.owner ?? null,
      progress: {
        value: progress?.value ?? null,
        display: formatProgramProgress(progress),
        reason: progress?.reason ?? 'missing_progress',
      },
      progress_recorded: item.progress ?? null,
      ticket_id: item.ticket_id ?? null,
      ticket_state: link?.state ?? (item.ticket_id ? 'not_projected' : 'unlinked'),
      ticket: ticket ?? null,
      snapshot_diff: link?.snapshot_diff ?? [],
    };
  };
  const knownRows = selection.matches.map(toRow);
  const unknownItems = projection.program.items.filter((item) => selection.unknownIds.has(item.id));
  const shownMatches = knownRows.slice(0, limit);
  const shownUnknown = unknownItems.slice(0, limit).map((item) => ({
    item_id: item.id,
    recorded_title: item.title,
    ticket_id: item.ticket_id ?? null,
    reasons: selection.unknownReasons.get(item.id) ?? [],
    reason_text: (selection.unknownReasons.get(item.id) ?? []).map(formatProgramQueryUnknown),
  }));
  const output = {
    query,
    ...(selectedView === undefined
      ? {}
      : {
          saved_view: {
            name: selectedView.name,
            observed_at: selectedView.observed_at,
            sort: selectedView.sort ?? null,
            sort_applied: false,
          },
        }),
    board: {
      key: projection.board_key,
      identity_state: projection.board_identity_state,
      version: projection.board_version,
      portfolio_file_tag: projection.portfolio_file_tag,
      observed_at: projection.observed_at,
    },
    portfolio: {
      exists: projection.exists,
      total_items: projection.total_items,
      projected_items: projection.projected_items,
      omitted_items: projection.omitted_items,
      all_recorded_items_projected: projection.all_recorded_items_projected,
    },
    results: {
      known_matches: knownRows.length,
      displayed_matches: shownMatches.length,
      omitted_matches: knownRows.length - shownMatches.length,
      unknown_candidates: unknownItems.length,
      displayed_unknown: shownUnknown.length,
      omitted_unknown: unknownItems.length - shownUnknown.length,
      display_limit: limit,
    },
    matches: shownMatches,
    unknown_items: shownUnknown,
  };

  if (context.globals.json) {
    context.json(output);
    return 0;
  }
  const lines = [
    ...(selectedView === undefined
      ? []
      : [
          `Using saved Program view ${oneLine(selectedView.name)} as read at ${oneLine(selectedView.observed_at)}; the current Program projection is read separately${selectedView.sort === undefined ? '' : `; stored Table sort ${selectedView.sort.key}:${selectedView.sort.direction} is not applied in CLI output`}.`,
        ]),
    `Program search on ${oneLine(projection.board_key)} at board revision ${oneLine(projection.board_version)}; observed ${oneLine(projection.observed_at)}.`,
    `${knownRows.length} confirmed matches (${shownMatches.length} shown, ${knownRows.length - shownMatches.length} omitted); ${unknownItems.length} unknown candidates (${shownUnknown.length} shown, ${unknownItems.length - shownUnknown.length} omitted).`,
    `${projection.total_items} recorded items; ${projection.projected_items} included in the ticket projection; ${projection.omitted_items} outside its 200-item bound.`,
  ];
  if (!projection.exists) {
    lines.push('No Program portfolio file exists on this board; the inventory is unknown.');
  } else if (projection.total_items === 0) {
    lines.push('The portfolio file has no recorded items; inventory completeness is unknown.');
  }
  if (projection.omitted_items > 0) {
    lines.push(
      'Program-owned fields searched all loaded records; live ticket facts outside the projection remain unknown.',
    );
  }
  if (knownRows.length === 0 && unknownItems.length > 0) {
    lines.push(`No confirmed matches; ${unknownItems.length} items could not be evaluated.`);
  } else if (knownRows.length === 0 && projection.exists && projection.total_items > 0) {
    lines.push('No recorded items match this Program query.');
  }
  for (const row of shownMatches) {
    const title = `${row.title_source === 'recorded_snapshot' ? 'Recorded snapshot: ' : ''}${oneLine(row.title)}`;
    const progress = oneLine(row.progress.display);
    const ticket =
      row.ticket === null
        ? row.ticket_id === null
          ? `Program status ${oneLine(row.program_status_recorded ?? 'unknown')}; owner ${oneLine(row.program_owner_recorded ?? 'unknown')}`
          : `ticket ${oneLine(row.ticket_state)}; recorded fields are not verified`
        : `ticket ${oneLine(row.ticket.id)}${row.ticket.archived ? ' [archived]' : ''} ${oneLine(row.ticket.status)}; assignee ${oneLine(row.ticket.assignee ?? 'unassigned')}`;
    lines.push(
      `  ${oneLine(row.item_id)} · ${title} · ${oneLine(row.kind)} · ${progress} · ${ticket}`,
    );
  }
  if (shownUnknown.length > 0) {
    lines.push('Unknown candidates:');
    for (const row of shownUnknown) {
      lines.push(
        `  ${oneLine(row.item_id)} · ${oneLine(row.recorded_title)} · ${row.reason_text.map(oneLine).join('; ')}`,
      );
    }
  }
  if (context.globals.quiet) {
    context.out([
      ...shownMatches.map((row) => oneLine(row.item_id)),
      ...(unknownItems.length > 0
        ? [
            `${unknownItems.length} unknown candidate${unknownItems.length === 1 ? '' : 's'}; see full output for reasons.`,
          ]
        : []),
      ...(knownRows.length > shownMatches.length
        ? [`${knownRows.length - shownMatches.length} matches omitted by --limit.`]
        : []),
    ]);
  } else {
    context.out(lines);
  }
  return 0;
};

const programViewSave: Custom = async (context, input) => {
  const rawSort = typeof input.sort === 'string' ? input.sort.trim() : '';
  let sort: { key: ProgramTableSortKey; direction: 'asc' | 'desc' } | undefined;
  if (rawSort !== '') {
    const match = /^([a-z]+)(?::(asc|desc))?$/.exec(rawSort);
    const key = match?.[1];
    const direction = match?.[2] ?? 'asc';
    if (
      key === undefined ||
      !(PROGRAM_TABLE_SORT_KEYS as readonly string[]).includes(key) ||
      (direction !== 'asc' && direction !== 'desc')
    ) {
      throw fail(
        'INVALID_INPUT',
        'Use --sort key[:asc|desc] with title, kind, status, progress, owner or ticket.',
        'For example: `clara program view save payments ticket.status:active --sort progress:desc`.',
      );
    }
    sort = { key: key as ProgramTableSortKey, direction };
  }
  const command = findCommand('program view save');
  if (command === undefined) {
    throw fail(
      'INTERNAL',
      'The Program view command is not registered.',
      'This is a command registry bug.',
    );
  }
  const result = await context.call(op('program.view.save'), {
    name: input.name,
    query: typeof input.query === 'string' ? input.query : '',
    ...(sort === undefined ? {} : { sort }),
  });
  if (context.globals.json) {
    context.json(result.value);
    return 0;
  }
  context.out(readable(context, command, input, result.value as Value, result.changed));
  return 0;
};

// ------------------------------------------------------------------------------------------
// Flow
// ------------------------------------------------------------------------------------------

const board: Custom = async (context, input) => {
  const query = typeof input.query === 'string' ? input.query : '';
  if (input.watch === true) {
    if (input.at !== undefined) {
      throw fail(
        'INVALID_INPUT',
        '--watch follows the board as it is now, and --at shows a past one, which does not change.',
        'Use one of them: `clara board --watch` or `clara board --at <when>`.',
      );
    }
    return (await import('./board-view.js')).watchBoard(context, query);
  }
  if (input.at !== undefined) return (await import('./insights.js')).pastBoard(context, input);
  const result = await listOf(context, query === '' ? 'sort:rank' : query);
  const columns = boardColumns(result.tickets);
  if (context.globals.json) {
    context.json({
      columns: columns.map((column) => ({ ...column, count: column.tickets.length })),
    });
    return 0;
  }
  const { columns: width } = context.printer;
  context.out(
    fitSections(boardSections(context.printer, columns, query, width), Number.POSITIVE_INFINITY),
  );
  return 0;
};

const standup: Custom = async (context, input) => {
  const since = typeof input.since === 'string' ? input.since : '24h';
  if (!/^[1-9][0-9]{0,5}[mhdw]$/.test(since)) {
    throw fail(
      'INVALID_INPUT',
      `--since takes a duration such as 24h or 3d, not "${since}".`,
      'Write a whole number and m, h, d or w: 90m, 24h, 3d, 1w.',
    );
  }
  const report = await value<{
    since: string;
    done: Ticket[];
    in_review: Ticket[];
    in_progress: Ticket[];
    blocked: Ticket[];
    stale: string[];
  }>(context, 'project.standup', { since });
  let saved: { path: string; created: boolean } | undefined;
  if (input.save === true) {
    saved = await value<{ path: string; created: boolean }>(context, 'brain.capture', {
      kind: 'daily',
      text: standupNote(since, report),
    });
  }
  if (context.globals.json) {
    context.json(saved === undefined ? report : { ...report, saved: saved.path });
    return 0;
  }
  const stale = new Set(report.stale);
  const p = context.printer.paint;
  const pr = context.printer;
  const section = (
    title: string,
    tickets: Ticket[],
    note?: (ticket: Ticket) => string | undefined,
  ): string[] => {
    const rows = tickets.map((ticket) => [
      `  ${p.bold(ticket.id)}`,
      ticket.title,
      ticket.assignee ?? '',
      note?.(ticket) ?? '',
    ]);
    return [
      '',
      heading(p, title, tickets.length),
      ...(tickets.length === 0 ? [p.dim('  Nothing.')] : table(rows, pr.columns, 1)),
    ];
  };
  const lines = [p.bold(`Standup: the last ${since}`)];
  lines.push(...section('Done', report.done));
  lines.push(...section('Waiting for review', report.in_review));
  lines.push(
    ...section('In progress', report.in_progress, (ticket) =>
      stale.has(ticket.id) ? p.yellow('no news for a while') : undefined,
    ),
  );
  lines.push(
    ...section('Blocked', report.blocked, (ticket) =>
      ticket.blocked_question ? p.dim(ticket.blocked_question) : undefined,
    ),
  );
  if (saved !== undefined) {
    lines.push('', `${saved.created ? 'Wrote' : 'Added to'} .clara/${saved.path}.`);
  }
  context.out(lines);
  return 0;
};

/** The standup as Markdown for the daily note, each ticket a link. */
function standupNote(
  since: string,
  report: {
    done: Ticket[];
    in_review: Ticket[];
    in_progress: Ticket[];
    blocked: Ticket[];
    stale: string[];
  },
): string {
  const stale = new Set(report.stale);
  const part = (title: string, tickets: Ticket[], note?: (ticket: Ticket) => string) => [
    `### ${title}`,
    '',
    ...(tickets.length === 0
      ? ['Nothing.']
      : tickets.map((ticket) => {
          const who = ticket.assignee === undefined ? '' : `, ${ticket.assignee}`;
          return `- [[${ticket.id}]] ${ticket.title}${who}${note?.(ticket) ?? ''}`;
        })),
    '',
  ];
  return [
    `## Standup, the last ${since}`,
    '',
    ...part('Done', report.done),
    ...part('Waiting for review', report.in_review),
    ...part('In progress', report.in_progress, (ticket) =>
      stale.has(ticket.id) ? ' (no news for a while)' : '',
    ),
    ...part('Blocked', report.blocked, (ticket) =>
      ticket.blocked_question === undefined ? '' : `: ${ticket.blocked_question}`,
    ),
  ]
    .join('\n')
    .trim();
}

// ------------------------------------------------------------------------------------------
// Releases
// ------------------------------------------------------------------------------------------

const releaseShow: Custom = async (context, input) => {
  const wanted = String(input.id);
  const releases = (
    await value<{ releases: (Release & { tickets: number; done: number })[] }>(
      context,
      'release.list',
    )
  ).releases;
  const release = releases.find((candidate) => candidate.id.toLowerCase() === wanted.toLowerCase());
  if (release === undefined) {
    const near = closest(
      wanted,
      releases.map((candidate) => candidate.id),
    );
    throw fail(
      'NOT_FOUND',
      `There is no release "${wanted}".`,
      near !== undefined
        ? `Did you mean ${near}? Run \`clara release list\` to see them all.`
        : 'Run `clara release list` to see the releases.',
    );
  }
  const tickets = (await listOf(context, `release:${quoted(release.id)}`)).tickets;
  const { tickets: count, done, ...record } = release;
  if (context.globals.json) {
    context.json({ release: record, tickets, done });
    return 0;
  }
  const p = context.printer.paint;
  const when =
    release.status === 'released'
      ? `released${release.released ? ` ${release.released}` : ''}`
      : release.date
        ? `planned for ${release.date}`
        : 'planned, no date set';
  const lines = [
    `${p.bold(release.id)}${release.name ? ` ${release.name}` : ''} ${p.dim(`(${when})`)}`,
  ];
  lines.push(
    count === 0
      ? `No tickets in it yet. Add one with: clara edit <id> --release ${release.id}`
      : `${done} of ${plural(count, 'ticket')} done`,
  );
  if (tickets.length > 0) lines.push('', ...ticketTable(context.printer, tickets));
  context.out(lines);
  return 0;
};

// ------------------------------------------------------------------------------------------
// `resume`: where the last session stopped
// ------------------------------------------------------------------------------------------

/** How much of each handoff note `resume` prints. `clara context` has the whole of it. */
export const RESUME_NOTE_LIMIT = 1_200;

/** One ticket the actor holds in progress, as `resume` reports it. */
export interface HeldTicket {
  id: string;
  title: string;
  updated: string;
  criteria: { met: number; total: number };
  handoff: string | null;
}

/**
 * Each ticket the actor holds in progress, newest first, with its last handoff note. Written
 * for an agent as much as for a person: the Claude Code plugin runs it when a session starts.
 * The title and the note come from the board, so they are fenced as information.
 */
const resume: Custom = async (context) => {
  const actor = await context.actor();
  const { tickets } = await listOf(context, 'is:mine status:in_progress sort:-updated');
  const held: HeldTicket[] = tickets.map((ticket) => {
    const criteria = parseCriteria(ticket.body);
    const handoff = getSection(ticket.body, HANDOFF_TITLE) ?? '';
    return {
      id: ticket.id,
      title: ticket.title,
      updated: ticket.updated,
      criteria: { met: criteria.filter((item) => item.done).length, total: criteria.length },
      handoff: handoff === '' ? null : handoff,
    };
  });
  if (context.globals.json) {
    context.json({ actor, tickets: held });
    return 0;
  }
  if (held.length === 0) {
    if (!context.globals.quiet) {
      context.out([`${actor} holds no work in progress. \`clara next\` suggests what to pick up.`]);
    }
    return 0;
  }
  context.out(resumeNote(actor, held));
  return 0;
};

/** The note `resume` prints: what was in progress, and the last handoff of each. */
export function resumeNote(actor: string, held: readonly HeldTicket[]): string[] {
  // An agent reads the board through its tools; a person through the command line.
  const context = (id: string) =>
    actor.startsWith('agent:') ? `\`clara_context\` on ${id}` : `\`clara context ${id}\``;
  const [first] = held;
  const lines = [
    held.length === 1 && first !== undefined
      ? `You were working on ${first.id} on this repository's Clara board, as ${actor}.`
      : `You were working on ${held.length} tickets on this repository's Clara board, as ${actor}, the most recent first.`,
  ];
  for (const ticket of held) {
    const { met, total } = ticket.criteria;
    const progress =
      total === 0 ? 'no acceptance criteria' : `${met} of ${total} acceptance criteria met`;
    const what =
      ticket.handoff === null
        ? 'No handoff note yet. Its title:'
        : 'Its title and last handoff note:';
    const text =
      ticket.handoff === null
        ? ticket.title
        : `${ticket.title}\n\n${cutText(ticket.handoff, RESUME_NOTE_LIMIT)}`;
    lines.push(
      '',
      `${ticket.id} is in progress, ${progress}, last changed ${ticket.updated.slice(0, 10)}. ${what}`,
      fence(ticket.id, text),
    );
  }
  lines.push(
    '',
    held.length === 1 && first !== undefined
      ? `Carry on from there: ${context(first.id)} shows where it stands. Checkpoint as you go.`
      : `Carry on with one of them: ${context('its id')} shows where it stands. Checkpoint as you go.`,
  );
  return lines;
}

const setup: Custom = async (context, input) => {
  // Loaded when used: it carries the skill and the agreement, which no other command needs.
  const { runSetup } = await import('./setup.js');
  return runSetup(context, input);
};

const mcp: Custom = async (context) => {
  // `--as` is asked for by name, so a person there is refused rather than passed over.
  const as = context.globals.as;
  if (as !== undefined && as !== '' && tryParseActor(as)?.kind !== 'agent') {
    throw fail(
      'INVALID_INPUT',
      `--as ${as} does not name an agent, and over MCP Clara acts only for agents.`,
      'Use --as agent:<name>, such as --as agent:claude, or leave it out.',
    );
  }
  const streams = context.io.streams?.();
  if (streams === undefined) {
    throw fail(
      'INVALID_INPUT',
      '`clara mcp` needs standard input and output to speak MCP on.',
      "Start it from a coding agent's MCP settings, which run `clara mcp` for you.",
    );
  }
  if (streams.interactive) {
    context.io.stderr(
      'clara mcp speaks the Model Context Protocol on standard input and output, for a coding agent to start. Press Ctrl-D to stop.\n',
    );
  }
  const { serveMcp } = await import('../mcp/stdio.js');
  await serveMcp({
    cwd: resolve(context.io.cwd, context.globals.dir ?? '.'),
    env: context.io.env,
    actor: as,
    stdin: streams.stdin,
    stdout: streams.stdout,
    warn: (text) => context.io.stderr(`${text}\n`),
  });
  return 0;
};

const start: Custom = async (context, input) => {
  // At a terminal the ticket becomes a chat, on Claude Code or another agent that has one
  // (D-158, D-169); anywhere else, or when asked, an agent runs it to the end without one.
  const agent = input.agent;
  // --dry-run prints a chat's command, so with --headless it is refused below, not ignored.
  const chat =
    input.headless !== true &&
    (input.dry_run === true ||
      (!context.globals.json &&
        context.io.ask !== undefined &&
        (agent === undefined || (CHAT_AGENTS as readonly unknown[]).includes(agent))));
  if (chat) {
    const { runChat } = await import('./chat.js');
    return runChat(context, input);
  }
  for (const flag of ['effort', 'here', 'new', 'dry_run'] as const) {
    if (input[flag] !== undefined && input[flag] !== false) {
      throw fail(
        'INVALID_INPUT',
        `--${flag.replace('_', '-')} is for a chat, and this start runs the agent without one.`,
        'Leave it out, or run clara start at a terminal without --headless or --json.',
      );
    }
  }
  // Loaded when used: it carries the conductor, which no other command here needs.
  const { runStart } = await import('./start.js');
  return runStart(context, input);
};

const chatHook: Custom = async (context, input) => {
  const { runChatHook } = await import('./chat.js');
  return runChatHook(context, input);
};

const agents: Custom = async (context) => {
  // Loaded when used: it carries the adapters, which no other command here needs.
  const { runAgents } = await import('./agents.js');
  return runAgents(context);
};

const runs: Custom = async (context, input) => {
  const { runRuns } = await import('./runs.js');
  return runRuns(context, input);
};

const chats: Custom = async (context, input) => {
  const { runChats } = await import('./chats.js');
  return runChats(context, input);
};

const prs: Custom = async (context) => {
  const { runPrs } = await import('./prs.js');
  return runPrs(context);
};

const top: Custom = async (context) => {
  const { runTop } = await import('./top.js');
  return runTop(context);
};

const logs: Custom = async (context, input) => {
  const { runLogs } = await import('./runs.js');
  return runLogs(context, input);
};

const review: Custom = async (context, input) => {
  const { runReview } = await import('./review.js');
  return runReview(context, input);
};

const approve: Custom = async (context, input) => {
  const { runApprove } = await import('./review.js');
  return runApprove(context, input);
};

const landCommand: Custom = async (context, input) => {
  const { runLand } = await import('./review.js');
  return runLand(context, input);
};

const reject: Custom = async (context, input) => {
  const { runReject } = await import('./review.js');
  return runReject(context, input);
};

const stop: Custom = async (context, input) => {
  const { runStop } = await import('./runs.js');
  return runStop(context, input);
};

const allow: Custom = async (context, input) => {
  const { runAnswer } = await import('./asks.js');
  return runAnswer(context, input, true);
};

const deny: Custom = async (context, input) => {
  const { runAnswer } = await import('./asks.js');
  return runAnswer(context, input, false);
};

const work: Custom = async (context, input) => {
  // Loaded when used: it carries the conductor, which no other command here needs.
  const { runWork } = await import('./work.js');
  return runWork(context, input);
};

const serve: Custom = async (context, input) => {
  // Loaded when used: it carries the HTTP server, which no other command needs.
  const { runServe } = await import('./serve.js');
  return runServe(context, input);
};

const projects: Custom = async (context, input) => {
  // Loaded when used: `--open` brings the HTTP server with it.
  const { runProjects } = await import('./projects.js');
  return runProjects(context, input);
};

const demo: Custom = async (context, input) => {
  // Loaded when used: it carries the conductor and the HTTP server.
  const { runDemo } = await import('./demo.js');
  return runDemo(context, input);
};

// ------------------------------------------------------------------------------------------
// The idea, and asking an agent for a plan from it
// ------------------------------------------------------------------------------------------

/** The most `clara idea --from` reads: far past any idea, short of filling memory. */
const IDEA_BYTES = 1_000_000;

/** The text of a Markdown file, or of standard input with `-`, for a command's --from. */
async function readText(
  context: Context,
  from: string,
  what = 'the idea',
  example = 'clara idea --from idea-draft.md',
  tooLong = 'An idea says what the project is for in a few paragraphs; keep the detail in docs.',
): Promise<string> {
  const What = `${what.charAt(0).toUpperCase()}${what.slice(1)}`;
  if (from === '-') {
    const streams = context.io.streams?.();
    if (streams === undefined) {
      throw fail(
        'INVALID_INPUT',
        `There is no standard input to read ${what} from.`,
        `Name a file instead: ${example}.`,
      );
    }
    if (streams.interactive) context.io.stderr(`Type ${what}, then press Ctrl-D.\n`);
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of streams.stdin) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      size += bytes.length;
      if (size > IDEA_BYTES) {
        throw fail(
          'INVALID_INPUT',
          `${What} on standard input is longer than a megabyte.`,
          tooLong,
        );
      }
      chunks.push(bytes);
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  const path = resolve(context.io.cwd, from);
  try {
    const info = await stat(path);
    if (!info.isFile())
      throw fail('INVALID_INPUT', `${from} is not a file.`, 'Name a Markdown file.');
    if (info.size > IDEA_BYTES) {
      throw fail('INVALID_INPUT', `${from} is longer than a megabyte.`, tooLong);
    }
    return await readFile(path, 'utf8');
  } catch (error) {
    if (isClaraError(error)) throw error;
    throw fail('NOT_FOUND', `Could not read ${from}.`, 'Check the path, from where you are.', {
      path: from,
    });
  }
}

const idea: Custom = async (context, input) => {
  const p = context.printer.paint;
  if (typeof input.from !== 'string') {
    const found = await value<{ text: string; exists: boolean }>(context, 'idea.get');
    if (context.globals.json) {
      context.json(found);
      return 0;
    }
    if (found.text.trim() === '') {
      context.out([
        'The idea is empty.',
        p.dim(
          'Write what the project is for, who it is for and what it must do in .clara/idea.md, or save a file as the idea with clara idea --from <file>. Then clara plan asks an agent for a plan from it.',
        ),
      ]);
      return 0;
    }
    context.out(found.text.trimEnd().split('\n'));
    return 0;
  }
  const text = await readText(context, input.from);
  const saved = await value<{ text: string; exists: boolean; changed: boolean }>(
    context,
    'idea.update',
    { text },
  );
  if (context.globals.json) context.json(saved);
  else if (!saved.changed) context.out(['The idea is already this text, so nothing changed.']);
  else if (!context.globals.quiet) {
    context.out([
      `Saved the idea: ${plural(saved.text.split('\n').filter((line) => line.trim() !== '').length, 'line')} in .clara/idea.md.`,
      p.dim('Run clara plan, and an agent proposes a plan from it.'),
    ]);
  }
  return 0;
};

// ------------------------------------------------------------------------------------------
// `clara meeting`: what a meeting said, into the brain
// ------------------------------------------------------------------------------------------

const meeting: Custom = async (context, input) => {
  const text =
    typeof input.from === 'string'
      ? await readText(
          context,
          input.from,
          'the meeting notes',
          'clara meeting "Sprint 2 planning" --from notes.md',
          'Keep the notes of one meeting to a megabyte; split a longer record.',
        )
      : input.text;
  const saved = await value<{ path: string; created: boolean }>(context, 'brain.capture', {
    kind: 'meeting',
    title: input.title,
    text,
    ...(input.type === undefined ? {} : { type: input.type }),
    ...(input.with === undefined ? {} : { people: input.with }),
    ...(input.tickets === undefined ? {} : { tickets: input.tickets }),
    ...(input.date === undefined ? {} : { date: input.date }),
  });
  if (context.globals.json) context.json(saved);
  else if (!context.globals.quiet) {
    context.out([
      `${saved.created ? 'Wrote' : 'Added to'} .clara/${saved.path}.`,
      context.printer.paint.dim(
        'Every chat on the board can read it now; open it in the brain with clara serve.',
      ),
    ]);
  }
  return 0;
};

// ------------------------------------------------------------------------------------------
// `clara attach`: an image file into a ticket's attachments
// ------------------------------------------------------------------------------------------

/** The bytes of an image file, refused before reading when it is over the limit. */
async function readImage(context: Context, from: string): Promise<Buffer> {
  const path = resolve(context.io.cwd, from);
  try {
    const info = await stat(path);
    if (!info.isFile()) {
      throw fail('INVALID_INPUT', `${from} is not a file.`, 'Name a PNG, JPEG, GIF or WebP image.');
    }
    if (info.size > ATTACHMENT_LIMIT) {
      throw fail(
        'INVALID_INPUT',
        `${from} is ${(info.size / 1024 / 1024).toFixed(1)} MB, and an attachment can be at most ${ATTACHMENT_LIMIT / 1024 / 1024} MB.`,
        'Make it smaller, such as by cropping it or saving it as a JPEG, and attach it again.',
        { path: from, size: info.size, limit: ATTACHMENT_LIMIT },
      );
    }
    return await readFile(path);
  } catch (error) {
    if (isClaraError(error)) throw error;
    throw fail('NOT_FOUND', `Could not read ${from}.`, 'Check the path, from where you are.', {
      path: from,
    });
  }
}

const attach: Custom = async (context, input) => {
  const from = String(input.file);
  const bytes = await readImage(context, from);
  const added = await value<{ path: string; markdown: string }>(context, 'attachment.add', {
    id: input.id,
    name: basename(from),
    data: bytes.toString('base64'),
  });
  if (context.globals.json) {
    context.json(added);
    return 0;
  }
  // The Markdown goes to standard output on its own line, so `clara attach … | pbcopy` copies
  // just that; what to do with it is said only when someone is reading.
  context.out([added.markdown]);
  if (!context.globals.quiet) {
    context.io.stderr(
      `Saved .clara/${added.path}. Put the line above in the ticket's description or a comment to show it.\n`,
    );
  }
  return 0;
};

// The rarer commands load their code when run, so `clara list` does not compile it (D-123).
const trust: Custom = async (context, input) => (await import('./gates.js')).trust(context, input);
const notifyTest: Custom = async (context, input) =>
  (await import('./notify.js')).notifyTest(context, input);
const verify: Custom = async (context, input) =>
  (await import('./gates.js')).verify(context, input);
const stats: Custom = async (context, input) =>
  (await import('./insights.js')).stats(context, input);
const forecast: Custom = async (context, input) =>
  (await import('./insights.js')).forecast(context, input);
const retro: Custom = async (context, input) =>
  (await import('./insights.js')).retro(context, input);

const scorecard: Custom = async (context, input) =>
  (await import('./insights.js')).scorecard(context, input);

const sync: Custom = async (context, input) => (await import('./sync.js')).sync(context, input);
const badge: Custom = async (context, input) => (await import('./badge.js')).badge(context, input);
const exportBoard: Custom = async (context, input) =>
  (await import('./export.js')).exportBoard(context, input);
const importBoard: Custom = async (context, input) =>
  (await import('./import.js')).importBoard(context, input);
const scan: Custom = async (context, input) => (await import('./scan.js')).scan(context, input);
const hooksInstall: Custom = async (context, input) =>
  (await import('./hooks.js')).hooksInstall(context, input);
const hooksRemove: Custom = async (context, input) =>
  (await import('./hooks.js')).hooksRemove(context, input);
const githubSetup: Custom = async (context, input) =>
  (await import('./github/setup.js')).githubSetup(context, input);

const githubAction: Custom = async (context, input) =>
  (await import('./github/action.js')).githubAction(context, input);

const plan: Custom = async (context, input) => {
  // Loaded when used: it carries the conductor, which no other command here needs.
  const { runPlan } = await import('./plan.js');
  return runPlan(context, input);
};

const split: Custom = async (context, input) => {
  const { runSplit } = await import('./plan.js');
  return runSplit(context, input);
};

const estimate: Custom = async (context, input) => {
  const { runEstimate } = await import('./plan.js');
  return runEstimate(context, input);
};

const refine: Custom = async (context, input) => {
  const { runRefine } = await import('./plan.js');
  return runRefine(context, input);
};

const ask: Custom = async (context, input) => {
  const { runAsk } = await import('./plan.js');
  return runAsk(context, input);
};

const doTask: Custom = async (context, input) => {
  // Loaded when used, as `clara start` is: it carries the conductor.
  const { runDo } = await import('./do.js');
  return runDo(context, input);
};

/** The commands that run their own code, by name. */
/** `clara workspace`: every project of the workspace, from a linked repository or the folder. */
const workspaceView: Custom = async (context) => {
  const p = context.printer.paint;
  if (context.place.problem !== undefined) throw context.place.problem;
  const { workspaceAt, workspaceHome } = await import('./workspace.js');
  const found = context.place.workspace?.workspace ?? workspaceAt(context.io.cwd);
  if (found === undefined) {
    throw fail(
      'NO_BOARD',
      'This is not a Clara workspace, and no repository here is linked to one.',
      'Run it in a repository with a `.clara.json`, or in the workspace folder. `clara init --workspace <folder>` makes one.',
    );
  }
  const { systemEnv } = await import('../library/env.js');
  const home = await workspaceHome(
    found,
    await context.actor(),
    context.io.clock ?? systemEnv(),
    context.place.workspace?.project,
  );
  if (context.globals.json) {
    context.json(home);
    return 0;
  }
  const lines = [`${p.bold(home.workspace.name)} ${p.dim(home.workspace.dir)}`];
  if (home.projects.length === 0) {
    lines.push(
      '',
      p.dim('No projects yet. Add one with `clara init --workspace <folder>` in a repository.'),
    );
  }
  const shown = (items: readonly { id: string; title: string; assignee: string | null }[]) =>
    items
      .slice(0, 5)
      .map(
        (item) =>
          `${item.id} ${item.title}${item.assignee !== null ? p.dim(` @${item.assignee}`) : ''}`,
      )
      .concat(items.length > 5 ? [p.dim(`and ${items.length - 5} more`)] : []);
  for (const project of home.projects) {
    lines.push(
      '',
      `${p.bold(project.key)}  ${project.name}${project.current ? p.dim('  (this repository)') : ''}`,
    );
    if (project.problem !== undefined) {
      lines.push(
        `  ${p.red('cannot be read')}  ${project.problem.message}`,
        `  ${p.dim(project.problem.hint)}`,
      );
      continue;
    }
    const rows: [string, string[]][] = [
      ['In progress', shown(project.in_progress)],
      ['Blocked', shown(project.blocked)],
      ['Needs you', shown(project.needs_you)],
    ];
    const any = rows.some(([, items]) => items.length > 0);
    if (!any) {
      lines.push(p.dim('  Nothing in progress, blocked or waiting on you.'));
      continue;
    }
    for (const [label, items] of rows) {
      if (items.length === 0) continue;
      lines.push(
        `  ${label.padEnd(12)}${items[0]}`,
        ...items.slice(1).map((text) => `  ${' '.repeat(12)}${text}`),
      );
    }
  }
  context.out(lines);
  return 0;
};

export const CUSTOM: Record<string, Custom> = {
  home,
  demo,
  init,
  workspace: workspaceView,
  projects,
  doctor,
  config,
  completion,
  open,
  list,
  search,
  board,
  standup,
  stats,
  retro,
  forecast,
  scorecard,
  resume,
  'release show': releaseShow,
  'program search': programSearch,
  'program view save': programViewSave,
  trust,
  verify,
  'notify test': notifyTest,
  sync,
  'hooks install': hooksInstall,
  'hooks remove': hooksRemove,
  badge,
  export: exportBoard,
  import: importBoard,
  scan,
  'github setup': githubSetup,
  'github action': githubAction,
  setup,
  mcp,
  serve,
  agents,
  ask,
  do: doTask,
  start,
  'chat-hook': chatHook,
  work,
  runs,
  chats,
  prs,
  top,
  logs,
  stop,
  allow,
  deny,
  review,
  approve,
  land: landCommand,
  reject,
  idea,
  meeting,
  plan,
  attach,
  split,
  estimate,
  refine,
};
