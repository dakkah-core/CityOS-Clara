/**
 * The board as a whole: setting it up, reading its state, upgrading its format, its
 * settings and its saved views.
 */
import { z } from 'zod';
import { fail, isClaraError } from '../errors.js';
import {
  parseConfig,
  serializeConfig,
  type UnknownSetting,
  unknownSetting,
  unknownSettings,
} from '../format/config.js';
import { applyMigration, planMigration } from '../format/migrate.js';
import {
  ACTIVITY_DIR,
  CONFIG_PATH,
  GITATTRIBUTES_PATH,
  GITATTRIBUTES_TEXT,
  GITIGNORE_PATH,
  GITIGNORE_TEXT,
  templatePath,
} from '../format/paths.js';
import { serializeTemplate } from '../format/template.js';
import { activeSprintOf } from '../model/board.js';
import { defaultConfig } from '../model/defaults.js';
import {
  agentNameSchema,
  checkSchema,
  personNameSchema,
  slugSchema,
  titleSchema,
  viewSchema,
} from '../model/schemas.js';
import type { Config, Status, View } from '../model/types.js';
import { ON_APPROVE, STATUSES } from '../model/types.js';
import { PROTOTYPE_KEYS } from '../model/values.js';
import { mustParseQuery } from '../query/parser.js';
import {
  PROJECT_TEMPLATE_NAMES,
  PROJECT_TEMPLATES,
  type ProjectTemplate,
} from '../templates/project.js';
import { configOut, queryTickets, sprintOut, ticketOut } from './common.js';
import { defineOperation } from './define.js';
import { ticketCreate } from './tickets.js';
import type { Transaction } from './tx.js';

const PEOPLE_AND_AGENTS = ['person', 'agent'] as const;
const EVERY_DOOR = ['cli', 'mcp', 'rest', 'sdk'] as const;
const NO_MCP = ['cli', 'rest', 'sdk'] as const;

const keyIn = z
  .string()
  .trim()
  .transform((key) => key.toUpperCase())
  .pipe(z.string().regex(/^[A-Z][A-Z0-9]{1,7}$/, 'must be 2 to 8 letters or digits, such as GEN'));

// -----------------------------------------------------------------------------------------
// Init and show
// -----------------------------------------------------------------------------------------

const initInput = z.strictObject({
  key: keyIn,
  name: titleSchema,
  people: z.array(personNameSchema).max(200).default([]),
  checks: z
    .array(checkSchema)
    .max(50)
    .default([])
    .refine(
      (checks) => new Set(checks.map((check) => check.name)).size === checks.length,
      'must have a different name for each check',
    ),
  setup: z.array(z.string().trim().min(1).max(2000)).max(20).default([]),
  template: z.enum(PROJECT_TEMPLATE_NAMES).optional(),
  /** The agent every ticket goes to when nobody is assigned: one routing rule, with no `when`. */
  agent: agentNameSchema.optional(),
  /** What approval lands: `merge` for a repository with nowhere to open a pull request. */
  on_approve: z.enum(ON_APPROVE).optional(),
  /** Keeps the board on this machine: `brain.private`, which the CLI adds to `.gitignore`. */
  private: z.boolean().optional(),
});

/**
 * Lays down what a project template brings: its ticket templates, its views and its starter
 * work. The tickets go through `ticket.create`, so they are numbered, ranked and logged as any
 * other ticket is, and the epic exists before the stories that name it.
 */
async function applyTemplate(tx: Transaction, template: ProjectTemplate) {
  for (const ticketTemplate of template.templates) {
    tx.writeFile(templatePath(ticketTemplate.name), serializeTemplate(ticketTemplate), null);
  }
  for (const view of template.views) tx.saveView(view.name, { ...view });
  const tickets: string[] = [];
  if (template.starter === undefined) return tickets;
  const { epic, stories } = template.starter;
  const create = async (fields: Record<string, unknown>) =>
    (await ticketCreate.run(tx, ticketCreate.input.parse({ status: 'todo', ...fields }))).ticket.id;
  const epicId = await create({ ...epic });
  tickets.push(epicId);
  const ids: string[] = [];
  for (const story of stories) {
    const id = await create({
      ...story,
      epic: epicId,
      depends_on: story.depends_on.map((index) => ids[index]),
    });
    ids.push(id);
    tickets.push(id);
  }
  return tickets;
}

export const projectInit = defineOperation({
  name: 'project.init',
  title: 'Set up a board',
  description:
    'Creates `.clara/` with its settings (the checks, and the setup commands a run makes in its worktree first), a `.gitignore` for the machine-local folders, and a `.gitattributes` line so the activity log merges cleanly. A project template adds starting settings, ticket templates, views and, for a hackathon, the work itself.',
  input: initInput,
  output: z.object({
    config: configOut,
    /** What a project template wrote, by name: empty without one. */
    templates: z.array(z.string()),
    views: z.array(z.string()),
    tickets: z.array(z.string()),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: ['cli', 'sdk'],
  readOnly: false,
  undoable: false,
  createsBoard(input: z.infer<typeof initInput>): Config {
    const config = defaultConfig(input.key, input.name, [...new Set(input.people)]);
    const template = input.template === undefined ? undefined : PROJECT_TEMPLATES[input.template];
    return {
      ...config,
      ...template?.config,
      checks: input.checks,
      conductor: { ...config.conductor, setup: input.setup },
      ...(input.agent !== undefined && { routing: [{ agent: input.agent }] }),
      ...(input.on_approve !== undefined && {
        conductor: { ...config.conductor, setup: input.setup, on_approve: input.on_approve },
      }),
      ...(input.private === true && { brain: { ...config.brain, private: true } }),
    };
  },
  async run(tx, input) {
    const config = tx.config;
    tx.writeFile(CONFIG_PATH, serializeConfig(config), null);
    tx.writeFile(GITIGNORE_PATH, GITIGNORE_TEXT, null);
    tx.writeFile(GITATTRIBUTES_PATH, GITATTRIBUTES_TEXT, null);
    const data: Record<string, unknown> = { key: config.key, name: config.name };
    if (input.template !== undefined) data.template = input.template;
    tx.emit('board_created', { data });
    const template = input.template === undefined ? undefined : PROJECT_TEMPLATES[input.template];
    if (template === undefined) return { config, templates: [], views: [], tickets: [] };
    const tickets = await applyTemplate(tx, template);
    return {
      config,
      templates: template.templates.map((item) => item.name),
      views: template.views.map((view) => view.name),
      tickets,
    };
  },
});

export const projectShow = defineOperation({
  name: 'project.show',
  title: 'Show the board',
  description:
    'The board at a glance: its name and key, how many tickets are in each status, the active sprint, the review mode, and any files that could not be read.',
  input: z.strictObject({}),
  output: z.object({
    key: z.string(),
    name: z.string(),
    people: z.array(z.string()),
    review: z.object({ mode: z.string(), reviewer: z.string().nullable() }),
    checks: z.array(z.string()),
    counts: z.record(z.string(), z.number()),
    tickets: z.number(),
    archived: z.number(),
    active_sprint: sprintOut.optional(),
    problems: z.array(z.object({ path: z.string(), message: z.string(), hint: z.string() })),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: true,
  run(tx) {
    const counts = Object.fromEntries(STATUSES.map((status) => [status, 0])) as Record<
      Status,
      number
    >;
    for (const ticket of tx.liveTickets().values()) counts[ticket.status] += 1;
    const config = tx.config;
    const active = activeSprintOf(tx.sprints().values());
    const result = {
      key: config.key,
      name: config.name,
      people: config.people,
      review: config.review,
      checks: config.checks.map((check) => check.name),
      counts,
      tickets: tx.liveTickets().size,
      archived: tx.archivedTickets().size,
      problems: [...tx.board.problems],
    };
    return active === undefined ? result : { ...result, active_sprint: active };
  },
});

// -----------------------------------------------------------------------------------------
// Standup
// -----------------------------------------------------------------------------------------

/** A span of time back from now: a whole number and m, h, d or w, such as 90m, 24h or 3d. */
export const DURATION = /^[1-9][0-9]{0,5}[mhdw]$/;

export const projectStandup = defineOperation({
  name: 'project.standup',
  title: 'Report what moved',
  description:
    'What was finished in a recent span of time, newest first, and what is waiting for review, in progress or blocked now. In-progress tickets with no news for a while are listed as stale.',
  input: z.strictObject({
    since: z
      .string()
      .regex(DURATION, 'must be a whole number and m, h, d or w, such as 24h or 3d')
      .default('24h'),
  }),
  output: z.object({
    since: z.string(),
    done: z.array(ticketOut),
    in_review: z.array(ticketOut),
    in_progress: z.array(ticketOut),
    blocked: z.array(ticketOut),
    stale: z.array(z.string()),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: true,
  run(tx, input) {
    tx.warnUnreadable();
    return {
      since: input.since,
      done: queryTickets(tx, `status:done completed<=${input.since} sort:-completed`),
      in_review: queryTickets(tx, 'status:in_review sort:-updated'),
      in_progress: queryTickets(tx, 'status:in_progress'),
      blocked: queryTickets(tx, 'status:blocked'),
      stale: queryTickets(tx, 'is:stale')
        .map((ticket) => ticket.id)
        .sort(),
    };
  },
});

// -----------------------------------------------------------------------------------------
// Migrate
// -----------------------------------------------------------------------------------------

export const projectMigrate = defineOperation({
  name: 'project.migrate',
  title: 'Upgrade the board format',
  description:
    'Rewrites a board made by an older Clara in the current format, one version at a time, and records what changed. Commit before running it, so the change is easy to review.',
  input: z.strictObject({ dry_run: z.boolean().default(false) }),
  output: z.object({
    from: z.number(),
    to: z.number(),
    steps: z.array(z.string()),
    files: z.array(z.string()),
  }),
  callers: PEOPLE_AND_AGENTS,
  doors: ['cli', 'sdk'],
  readOnly: false,
  undoable: false,
  migratesBoard: true,
  async run(tx, input) {
    const from = tx.config.version;
    const steps = planMigration(from);
    const to = from + steps.length;
    const summary = { from, to, steps: steps.map((step) => step.description) };
    if (steps.length === 0) return { ...summary, files: [] };

    const entries = (await tx.storage.list('')).filter(
      (entry) =>
        !entry.path.startsWith(`${ACTIVITY_DIR}/`) &&
        !entry.path.startsWith('.cache/') &&
        !entry.path.startsWith('.local/'),
    );
    const files = new Map<string, string>();
    const tags = new Map<string, string>();
    for (const entry of entries) {
      const file = await tx.storage.read(entry.path);
      if (file === null) continue;
      files.set(entry.path, file.content);
      tags.set(entry.path, file.tag);
    }
    const changes = applyMigration(files, steps);

    // The version is the runner's to set, once every step has run.
    const configText = changes.get(CONFIG_PATH) ?? files.get(CONFIG_PATH);
    if (configText === undefined || configText === null) {
      throw fail('INTERNAL', 'A migration step removed config.json.', 'This is a bug in Clara.');
    }
    const raw = JSON.parse(configText) as Record<string, unknown>;
    raw.version = to;
    let upgraded: Config;
    try {
      upgraded = parseConfig(JSON.stringify(raw));
    } catch (error) {
      if (!isClaraError(error)) throw error;
      throw fail(
        'INTERNAL',
        `The upgraded config.json is not valid: ${error.message}`,
        'This is a bug in Clara. Nothing was written.',
      );
    }
    changes.set(CONFIG_PATH, serializeConfig(upgraded));
    const paths = [...changes.keys()].sort();
    if (input.dry_run) return { ...summary, files: paths };

    for (const path of paths) {
      tx.writeFile(path, changes.get(path) ?? null, tags.get(path) ?? null);
    }
    tx.emit('migrated', {
      data: { from_version: from, to_version: to, steps: summary.steps, files: paths },
    });
    return { ...summary, files: paths };
  },
});

// -----------------------------------------------------------------------------------------
// Settings
// -----------------------------------------------------------------------------------------

export const configGet = defineOperation({
  name: 'config.get',
  title: 'Show the settings',
  description: 'Every setting in `.clara/config.json`, with defaults filled in.',
  input: z.strictObject({}),
  output: z.object({ config: configOut }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: true,
  run(tx) {
    return { config: tx.config };
  },
});

const SEGMENT = /^(?:[a-z_][a-z0-9_]{0,40}|\d{1,3})$/;
const FIXED = new Set(['version', 'key']);

function settingPath(key: string): string[] {
  const parts = key.split('.');
  if (parts.some((part) => !SEGMENT.test(part) || PROTOTYPE_KEYS.has(part))) {
    throw fail(
      'INVALID_INPUT',
      `${JSON.stringify(key)} is not a setting.`,
      'Name a setting with dots, such as review.mode or wip_limits.in_progress.',
    );
  }
  if (FIXED.has(parts[0] as string)) {
    throw fail(
      'INVALID_INPUT',
      `${parts[0]} cannot be changed with \`clara config\`.`,
      parts[0] === 'key'
        ? 'Every ticket id, link and branch name carries the key, so it stays as it is. `clara config` shows the settings you can change.'
        : '`clara migrate` sets the format version.',
    );
  }
  return parts;
}

type Json = Record<string, unknown> | unknown[];

/**
 * A setting name this Clara does not know, refused before it is written: in a loose section it
 * would be kept and never read, so a typo such as `revew.mode` would do nothing, silently.
 */
function noSuchSetting(unknown: UnknownSetting, key: string): never {
  throw fail(
    'INVALID_INPUT',
    `There is no setting "${unknown.name}".`,
    unknown.meant !== undefined
      ? `Did you mean ${unknown.meant}? Run \`clara config\` to see them all.`
      : unknown.list !== undefined
        ? `${unknown.list} is a list: name an item by its number, from 0, as in ${unknown.list}.0.`
        : 'Run `clara config` to see every setting.',
    { key },
  );
}

function container(value: unknown): Json | undefined {
  return value !== null && typeof value === 'object' ? (value as Json) : undefined;
}

/**
 * An agent changes any setting but the ones that decide how work is approved (D-157): who
 * approves is `review`, and while the checks approve (`review.mode: gates`), so do `checks`.
 * Approving stays a person's, so a person sets those.
 */
function agentMaySet(tx: Transaction, first: string | undefined): void {
  const approves = first === 'review' || (first === 'checks' && tx.config.review.mode === 'gates');
  if (!approves) return;
  throw fail(
    'PERSON_ONLY',
    first === 'review'
      ? 'Only a person changes `review`, which decides who approves work.'
      : 'Only a person changes `checks` while they approve work (`review.mode: gates`).',
    'Approving work is a person’s. Leave a comment asking for the change, or ask the person you are working with to run the command.',
    { key: first },
  );
}

export const configSet = defineOperation({
  name: 'config.set',
  title: 'Change a setting',
  description:
    'Sets one setting by its dotted name, such as `review.mode` or `wip_limits.in_progress`, or removes it with `unset`. A name that is not a setting is refused with the one most likely meant; `unset` removes any key. The whole file is checked before it is written. When supplied, `expected_version` refuses a change if the Clara storage version has changed since it was read. This does not fence independent external file edits.',
  input: z
    .strictObject({
      key: z.string().min(1).max(200),
      value: z.unknown().optional(),
      unset: z.boolean().default(false),
      expected_version: z.string().min(1).max(512).optional(),
    })
    .refine(
      (input) => input.unset !== (input.value !== undefined),
      'give a value, or unset, but not both',
    ),
  output: z.object({ config: configOut }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: false,
  run(tx, input) {
    const parts = settingPath(input.key);
    tx.refuseInRun('change the settings later runs work under');
    if (tx.isAgent) agentMaySet(tx, parts[0]);
    // The engine reruns this operation after a lost commit race, so the precondition is
    // checked again against the board read for every attempt, before touching the setting.
    if (input.expected_version !== undefined && input.expected_version !== tx.board.version) {
      throw fail(
        'STALE_EDIT',
        'The board changed since these settings were read.',
        'Review the latest settings before applying your change.',
      );
    }
    // Removing is always allowed: it is how a mistyped setting already in the file goes.
    const unknown = input.unset ? undefined : unknownSetting(parts);
    if (unknown !== undefined) noSuchSetting(unknown, input.key);
    const root = JSON.parse(serializeConfig(tx.config)) as Record<string, unknown>;
    let node: Json = root;
    for (const part of parts.slice(0, -1)) {
      const child = container(
        Object.hasOwn(node, part) ? (node as Record<string, unknown>)[part] : undefined,
      );
      if (child === undefined) {
        if (input.unset) return { config: tx.config };
        const created: Record<string, unknown> = {};
        (node as Record<string, unknown>)[part] = created;
        node = created;
      } else {
        node = child;
      }
    }
    const last = parts.at(-1) as string;
    const record = node as Record<string, unknown>;
    const before = Object.hasOwn(record, last) ? record[last] : undefined;
    if (input.unset) {
      if (Array.isArray(node)) node.splice(Number(last), 1);
      else delete record[last];
    } else {
      record[last] = input.value;
    }
    let config: Config;
    try {
      config = parseConfig(JSON.stringify(root));
    } catch (error) {
      if (!isClaraError(error)) throw error;
      throw fail(
        'INVALID_INPUT',
        error.message.replace(/^config\.json is not valid\. /, ''),
        error.hint,
        {
          key: input.key,
        },
      );
    }
    if (!input.unset) {
      // A value in JSON can carry a mistyped key of its own: `review '{"mod":"agent"}'`.
      const already = new Set(unknownSettings(tx.config).map((setting) => setting.name));
      const added = unknownSettings(config).find((setting) => !already.has(setting.name));
      if (added !== undefined) noSuchSetting(added, input.key);
    }
    // A rule's query is otherwise first read when `clara work` chooses an agent. Only a change
    // to the rules is held to it, so a rule broken by hand does not block every other setting.
    if (parts[0] === 'routing') {
      for (const [index, route] of config.routing.entries()) {
        if (route.when === undefined || route.when.trim() === '') continue;
        try {
          mustParseQuery(route.when);
        } catch (error) {
          if (!isClaraError(error)) throw error;
          throw fail(
            'INVALID_QUERY',
            `Routing rule ${index + 1} has a \`when\` that does not parse. ${error.message}`,
            error.hint,
            { key: input.key, rule: index + 1, when: route.when },
          );
        }
      }
    }
    if (serializeConfig(config) === serializeConfig(tx.config)) return { config: tx.config };
    tx.saveConfig(config);
    tx.emit('config_changed', {
      data: {
        setting: input.key,
        old_value: before === undefined ? null : before,
        new_value: input.unset ? null : input.value,
      },
    });
    return { config };
  },
});

// -----------------------------------------------------------------------------------------
// Views
// -----------------------------------------------------------------------------------------

const viewOut = viewSchema.extend({ extra: z.record(z.string(), z.unknown()).optional() });

export const viewList = defineOperation({
  name: 'view.list',
  title: 'List saved views',
  description: 'The saved filters in `.clara/views/`, by name.',
  input: z.strictObject({}),
  output: z.object({ views: z.array(viewOut) }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: true,
  run(tx) {
    const views = [...tx.views().values()].sort((a, b) => (a.name < b.name ? -1 : 1));
    return { views };
  },
});

export const viewSave = defineOperation({
  name: 'view.save',
  title: 'Save a view',
  description: 'Saves a query under a name, for the board and `clara list --view`.',
  input: z.strictObject({
    name: slugSchema,
    query: z.string().max(2000),
    layout: z.enum(['board', 'list']).default('board'),
    group_by: z.enum(['epic', 'assignee', 'priority']).optional(),
  }),
  output: z.object({ view: viewOut }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: false,
  run(tx, input) {
    mustParseQuery(input.query);
    const view: View = { name: input.name, query: input.query, layout: input.layout };
    if (input.group_by !== undefined) view.group_by = input.group_by;
    const current = tx.views().get(input.name);
    if (current !== undefined && current.extra !== undefined) view.extra = current.extra;
    if (current !== undefined && JSON.stringify(current) === JSON.stringify(view)) {
      return { view: current };
    }
    tx.saveView(view.name, view);
    tx.emit('view_saved', { data: { view: view.name, query: view.query } });
    return { view };
  },
});

export const viewDelete = defineOperation({
  name: 'view.delete',
  title: 'Delete a view',
  description: 'Removes a saved view. The tickets it showed are not touched.',
  input: z.strictObject({ name: slugSchema }),
  output: z.object({ deleted: z.boolean() }),
  callers: PEOPLE_AND_AGENTS,
  doors: NO_MCP,
  readOnly: false,
  run(tx, input) {
    if (!tx.views().has(input.name)) return { deleted: false };
    tx.saveView(input.name, null);
    tx.emit('view_deleted', { data: { view: input.name } });
    return { deleted: true };
  },
});
