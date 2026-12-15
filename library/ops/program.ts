/** A program portfolio is a versioned file in Clara's existing board storage. */
import { z } from 'zod';
import { fail, isClaraError } from '../errors.js';
import {
  archivePath,
  CONFIG_PATH,
  PROGRAM_VIEWS_DIR,
  programViewPath,
  ticketPath,
} from '../format/paths.js';
import { slugSchema } from '../model/schemas.js';
import { assertJsonValue, previewProgramMerge } from '../program/merge.js';
import {
  PROGRAM_PATH,
  type Program,
  parseProgramText,
  programItemSchema,
  programRelationshipSchema,
  programSchema,
  programSourceSchema,
  refuseUnsafeKeys,
  serializeProgram,
  validateProgram,
} from '../program/model.js';
import {
  PROGRAM_LINKS_FOR_TICKETS_BYTE_LIMIT,
  PROGRAM_LINKS_FOR_TICKETS_MIN_BYTES,
  prepareProgramTicketLinks,
  programLinksForTicketSchema,
  programLinksForTicketsSchema,
  programProjectionPaths,
  programProjectionSchema,
  projectProgramSnapshot,
} from '../program/projection.js';
import { programQueryError } from '../program/query.js';
import {
  PROGRAM_VIEW_FILE_LIMIT,
  PROGRAM_VIEW_LIMIT,
  type ProgramSavedView,
  parseProgramView,
  programTableSortSchema,
  programViewByteLength,
  programViewSchema,
  sameProgramView,
  serializeProgramView,
} from '../program/view.js';
import type { StorageEntry, StorageFile } from '../storage/types.js';
import { idIn } from './common.js';
import { defineOperation } from './define.js';
import {
  assertSameTicketSource,
  assertTicketSourceMatchesBoard,
  sampleTicketSource,
  ticketSourceReceipt,
} from './ticket-source.js';
import type { Transaction } from './tx.js';

/** A missing portfolio is empty and has no claimed complete inventory. */
const emptyProgram = () => ({ version: 1 as const, items: [], sources: [], relationships: [] });
const MAX_PROGRAM_FILE_CHARS = 2_000_000;

/** Read current tags for only the paths used by the bounded projection. */
async function projectionFileTags(
  tx: Transaction,
  paths: readonly string[],
): Promise<Map<string, string | null | undefined>> {
  const directories = [...new Set(paths.map((path) => path.slice(0, path.indexOf('/'))))];
  const listings = await Promise.allSettled(
    directories.map((directory) => tx.storage.list(directory)),
  );
  const tags = new Map<string, string | null | undefined>();
  for (const path of paths) tags.set(path, null);
  listings.forEach((listing, index) => {
    const directory = directories[index];
    if (directory === undefined) return;
    const scoped = paths.filter((path) => path.startsWith(`${directory}/`));
    if (listing.status === 'rejected') {
      for (const path of scoped) tags.set(path, undefined);
      return;
    }
    const observed = new Map(listing.value.map((entry) => [entry.path, entry.tag]));
    for (const path of scoped) tags.set(path, observed.get(path) ?? null);
  });
  return tags;
}

/** Compare JSON values without making property order part of the preservation contract. */
function sameJson(left: unknown, right: unknown): boolean {
  const pending: Array<[unknown, unknown]> = [[left, right]];
  while (pending.length > 0) {
    const pair = pending.pop();
    if (pair === undefined) continue;
    const [a, b] = pair;
    if (Object.is(a, b)) continue;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) return false;
    const aa = a as Record<string, unknown>;
    const bb = b as Record<string, unknown>;
    const keys = Object.keys(aa);
    if (keys.length !== Object.keys(bb).length) return false;
    for (const key of keys) {
      if (!Object.hasOwn(bb, key)) return false;
      pending.push([aa[key], bb[key]]);
    }
  }
  return true;
}

/** Whole-file edits cannot erase records or fields from a newer format they do not understand. */
function preserveExisting(before: Program, after: Program): void {
  const checkExtra = (
    old: Record<string, unknown>,
    next: Record<string, unknown>,
    known: object,
    subject: string,
  ) => {
    for (const key of Object.keys(old)) {
      if (
        !Object.hasOwn(known, key) &&
        (!Object.hasOwn(next, key) || !sameJson(old[key], next[key]))
      ) {
        throw fail(
          'INVALID_INPUT',
          `${subject} contains an unsupported field that would be changed or lost: ${key}.`,
          'Keep existing extension fields unchanged when saving.',
        );
      }
    }
  };
  checkExtra(before, after, programSchema.shape, 'The portfolio');
  for (const [name, previous, proposed, schema] of [
    ['item', before.items, after.items, programItemSchema],
    ['source', before.sources, after.sources, programSourceSchema],
    ['relationship', before.relationships, after.relationships, programRelationshipSchema],
  ] as const) {
    const byId = new Map(proposed.map((record) => [record.id, record]));
    for (const record of previous) {
      const replacement = byId.get(record.id);
      if (replacement === undefined) {
        throw fail(
          'INVALID_INPUT',
          `Saving would remove ${name} ${record.id}.`,
          'Keep existing records; removal requires a dedicated operation.',
        );
      }
      checkExtra(record, replacement, schema.shape, `${name} ${record.id}`);
    }
  }
}

export const programGet = defineOperation({
  name: 'program.get',
  title: 'Read the program portfolio',
  description:
    'Reads the program portfolio from the board file, preserving source identities and unknown fields. A missing portfolio is empty, not a complete inventory.',
  input: z.strictObject({}),
  output: z.object({ program: programSchema, exists: z.boolean(), version: z.string().nullable() }),
  callers: ['person', 'agent'],
  doors: ['cli', 'mcp', 'rest', 'sdk'],
  readOnly: true,
  async run(tx) {
    const file = await tx.storage.read(PROGRAM_PATH);
    // Detect intervening Clara storage commits; arbitrary external file edits are not fenced here.
    if ((await tx.storage.version()) !== tx.board.version) {
      throw fail(
        'CONFLICT',
        'The board changed while the program was being read.',
        'Read the program again.',
      );
    }
    if (file === null) return { program: emptyProgram(), exists: false, version: null };
    try {
      return { program: parseProgramText(file.content), exists: true, version: file.tag };
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Invalid program file.';
      throw fail(
        'INVALID_INPUT',
        `The program file cannot be read: ${detail}`,
        `Inspect ${PROGRAM_PATH}; Clara has not replaced it.`,
      );
    }
  },
});

/** A read-only projection over this transaction's selected board and its current portfolio. */
export const programProject = defineOperation({
  name: 'program.project',
  title: 'Project the program onto Clara tickets',
  description:
    'Reads a bounded program snapshot and resolves its ticket links only in the selected Clara board. Board version and portfolio file tag are distinct; copied ticket fields are never written back.',
  input: z.strictObject({}),
  output: programProjectionSchema,
  callers: ['person'],
  doors: ['cli', 'rest', 'sdk'],
  readOnly: true,
  async run(tx) {
    const file = await tx.storage.read(PROGRAM_PATH);
    let program: Program;
    if (file === null) {
      program = emptyProgram();
    } else {
      try {
        program = parseProgramText(file.content);
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'Invalid program file.';
        throw fail(
          'INVALID_INPUT',
          `The program file cannot be projected: ${detail}`,
          `Inspect ${PROGRAM_PATH}; Clara has not replaced it.`,
        );
      }
    }

    const paths = programProjectionPaths(program, tx.board.config.key);
    const firstFileTags = await projectionFileTags(tx, paths);
    const secondFileTags = await projectionFileTags(tx, paths);
    const unstablePaths = new Set(
      paths.filter((path) => {
        const first = firstFileTags.get(path);
        const second = secondFileTags.get(path);
        return first !== undefined && second !== undefined && first !== second;
      }),
    );
    // A failed tag sample is not evidence that the file is missing or unchanged. Keep that
    // uncertainty per item instead of allowing a successful second sample to look resolved.
    const currentFileTags = new Map(
      paths.map((path) => {
        const first = firstFileTags.get(path);
        const second = secondFileTags.get(path);
        return [path, first === undefined || second === undefined ? undefined : second] as const;
      }),
    );

    // A board commit or an external portfolio-file replacement during projection invalidates
    // the combined view. Per-ticket external edits are reported as stale by their file tags.
    const [currentBoardVersion, currentPortfolio] = await Promise.all([
      tx.storage.version(),
      tx.storage.read(PROGRAM_PATH),
    ]);
    let currentConfig: StorageFile | null;
    try {
      currentConfig = await tx.storage.read(CONFIG_PATH);
    } catch {
      // Without the selected board config, the board-key scope used to resolve bare IDs
      // cannot be verified at the projection boundary.
      currentConfig = null;
    }
    const snapshotConfigTag = tx.board.tags.get(CONFIG_PATH);
    if (
      currentBoardVersion !== tx.board.version ||
      (currentPortfolio?.tag ?? null) !== (file?.tag ?? null) ||
      snapshotConfigTag === undefined ||
      currentConfig?.tag !== snapshotConfigTag
    ) {
      throw fail(
        'CONFLICT',
        'The selected board config could not be verified, or the board version or program file changed while ticket links were being resolved.',
        'Read the program again before using this projection.',
      );
    }

    return projectProgramSnapshot({
      program,
      board: tx.board,
      exists: file !== null,
      portfolioFileTag: file?.tag ?? null,
      observedAt: tx.ts,
      currentFileTags,
      unstablePaths,
    });
  },
});

/** Narrow selected-board lookup for the read-only Program section in ticket detail. */
export const programLinksForTicket = defineOperation({
  name: 'program.links_for_ticket',
  title: 'Show Program entries linked to a ticket',
  description:
    'Reads a bounded list of exact Program ticket references in the selected Clara board. These are recorded links, not proof of CityOS ownership or cross-board identity.',
  input: z.strictObject({ id: idIn }),
  output: programLinksForTicketSchema,
  callers: ['person'],
  doors: ['rest', 'sdk'],
  readOnly: true,
  async run(tx, input) {
    const id = tx.ticketId(input.id);
    const ticket = tx.anyTicket(id);
    const livePath = ticketPath(ticket.id);
    const archivedPath = archivePath(ticket.id);
    const live = tx.board.tickets.has(ticket.id);
    const archived = tx.board.archived.has(ticket.id);
    if (
      tx.board.problems.some(
        (problem) => problem.path === livePath || problem.path === archivedPath,
      )
    ) {
      throw fail(
        'PARSE_ERROR',
        `The selected board has an unreadable live or archived ticket file for ${ticket.id}.`,
        'Repair the ticket files, reload the board, and read the Program links again.',
        { ticket: ticket.id },
      );
    }
    if (live === archived) {
      throw fail(
        'CONFLICT',
        `The selected board has an ambiguous live/archive record for ${ticket.id}.`,
        'Repair the duplicate ticket files, reload the board, and read the Program links again.',
      );
    }
    const targetPaths = [livePath, archivedPath];
    const snapshotTargetTags = new Map(
      targetPaths.map((path) => {
        const tag = tx.board.tags.get(path);
        const problem = tx.board.problems.some((entry) => entry.path === path);
        return [path, tag ?? (problem ? undefined : null)] as const;
      }),
    );
    const targetSnapshotTag = snapshotTargetTags.get(archived ? archivedPath : livePath);
    if (
      targetSnapshotTag == null ||
      targetPaths.some((path) => snapshotTargetTags.get(path) === undefined)
    ) {
      throw fail(
        'CONFLICT',
        'The selected ticket and its live/archive companion paths are not fully available in this board snapshot.',
        'Reload the board and read the Program links again.',
      );
    }

    const [file, firstTargetTags] = await Promise.all([
      tx.storage.read(PROGRAM_PATH),
      projectionFileTags(tx, targetPaths),
    ]);
    let program: Program;
    if (file === null) {
      program = emptyProgram();
    } else {
      if (file.content.length > MAX_PROGRAM_FILE_CHARS) {
        throw fail(
          'INVALID_INPUT',
          'The program file is too large to scan safely for ticket links.',
          `Keep ${PROGRAM_PATH} within ${MAX_PROGRAM_FILE_CHARS} characters and try again.`,
        );
      }
      try {
        program = parseProgramText(file.content);
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'Invalid program file.';
        throw fail(
          'INVALID_INPUT',
          `The program file cannot be read: ${detail}`,
          `Inspect ${PROGRAM_PATH}; Clara has not replaced it.`,
        );
      }
    }

    const [currentBoardVersion, currentPortfolio, currentConfig, secondTargetTags] =
      await Promise.all([
        tx.storage.version(),
        tx.storage.read(PROGRAM_PATH),
        tx.storage.read(CONFIG_PATH).catch(() => null),
        projectionFileTags(tx, [livePath, archivedPath]),
      ]);
    const snapshotConfigTag = tx.board.tags.get(CONFIG_PATH);
    if (
      currentBoardVersion !== tx.board.version ||
      (currentPortfolio?.tag ?? null) !== (file?.tag ?? null) ||
      snapshotConfigTag === undefined ||
      currentConfig?.tag !== snapshotConfigTag ||
      targetPaths.some((path) => {
        const expected = snapshotTargetTags.get(path);
        const first = firstTargetTags.get(path);
        const repeated = secondTargetTags.get(path);
        return (
          expected === undefined ||
          first === undefined ||
          repeated === undefined ||
          first !== repeated ||
          first !== expected
        );
      })
    ) {
      throw fail(
        'CONFLICT',
        'The selected board, ticket, or program file changed or could not be verified while Program links were read.',
        'Refresh the board and read the Program links again.',
      );
    }

    return prepareProgramTicketLinks(
      program,
      tx.board.config.key,
    )({
      ticket,
      archived,
      exists: file !== null,
      boardVersion: tx.board.version,
      portfolioFileTag: file?.tag ?? null,
      observedAt: tx.ts,
    });
  },
});

const programLinksForTicketsInput = z.strictObject({
  ticket_ids: z
    .array(idIn)
    .min(1)
    .max(200)
    .describe(
      'One to 200 selected-board ticket IDs, in result order; normalized duplicates are refused.',
    ),
  max_bytes: z
    .number()
    .int()
    .min(PROGRAM_LINKS_FOR_TICKETS_MIN_BYTES)
    .max(PROGRAM_LINKS_FOR_TICKETS_BYTE_LIMIT)
    .optional()
    .describe(
      `Maximum serialized batch answer bytes, from ${PROGRAM_LINKS_FOR_TICKETS_MIN_BYTES} through ${PROGRAM_LINKS_FOR_TICKETS_BYTE_LIMIT}. Default ${PROGRAM_LINKS_FOR_TICKETS_BYTE_LIMIT}.`,
    ),
});
type ProgramLinksForTicketsEntry = z.infer<typeof programLinksForTicketsSchema>['entries'][number];
type ProgramLinksForTicketsError = Extract<
  ProgramLinksForTicketsEntry['answer'],
  { kind: 'error' }
>;
type ProgramLinksTicketCandidate =
  | {
      id: string;
      kind: 'error';
      answer: ProgramLinksForTicketsError;
    }
  | {
      id: string;
      kind: 'ticket';
      ticket: ReturnType<Transaction['anyTicket']>;
      archived: boolean;
    };

function perTicketLinkError(error: unknown): ProgramLinksForTicketsError {
  if (!isClaraError(error)) throw error;
  return {
    kind: 'error' as const,
    error: { code: error.code, message: error.message, hint: error.hint },
  };
}

function programLinksTooLargeError(): ProgramLinksForTicketsError {
  return {
    kind: 'error' as const,
    error: {
      code: 'LIMIT_EXCEEDED',
      message: 'Program link answers exceeded the bounded batch response size.',
      hint: 'Request fewer ticket IDs or use the single-ticket Program link read.',
    },
  };
}

/** One-pass, selected-board lookup for static export and other person-only bulk readers. */
export const programLinksForTickets = defineOperation({
  name: 'program.links_for_tickets',
  title: 'Show Program entries linked to tickets',
  description:
    'Reads bounded Program links for up to 200 normalized ticket IDs in the selected Clara board. It returns only per-ticket matches, never the full portfolio; duplicate IDs after normalization are refused. Person-only REST/SDK operation. Static export uses it to avoid reparsing the portfolio once per ticket.',
  input: programLinksForTicketsInput,
  output: programLinksForTicketsSchema,
  callers: ['person'],
  doors: ['rest', 'sdk'],
  readOnly: true,
  async run(tx, input) {
    const ids = input.ticket_ids.map((rawId) => tx.ticketId(rawId));
    if (new Set(ids).size !== ids.length) {
      throw fail(
        'INVALID_INPUT',
        'The batch contains duplicate ticket IDs after normalization.',
        'Send each selected-board ticket ID once, in the order you want results returned.',
      );
    }

    const firstTicketSource = await sampleTicketSource(tx.storage);
    assertTicketSourceMatchesBoard(firstTicketSource, tx.board);
    const sourceTicketTags = new Map(
      [...firstTicketSource.tickets, ...firstTicketSource.archive].map(({ path, tag }) => [
        path,
        tag,
      ]),
    );

    const file = await tx.storage.read(PROGRAM_PATH);
    let program: Program;
    if (file === null) {
      program = emptyProgram();
    } else {
      if (file.content.length > MAX_PROGRAM_FILE_CHARS) {
        throw fail(
          'INVALID_INPUT',
          'The program file is too large to scan safely for ticket links.',
          `Keep ${PROGRAM_PATH} within ${MAX_PROGRAM_FILE_CHARS} characters and try again.`,
        );
      }
      try {
        program = parseProgramText(file.content);
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'Invalid program file.';
        throw fail(
          'INVALID_INPUT',
          `The program file cannot be read: ${detail}`,
          `Inspect ${PROGRAM_PATH}; Clara has not replaced it.`,
        );
      }
    }

    const boardTickets: ProgramLinksTicketCandidate[] = ids.map((id) => {
      const livePath = ticketPath(id);
      const archivedPath = archivePath(id);
      try {
        const ticket = tx.anyTicket(id);
        const live = tx.board.tickets.has(id);
        const archived = tx.board.archived.has(id);
        const malformedCompanion = tx.board.problems.some(
          (problem) => problem.path === livePath || problem.path === archivedPath,
        );
        if (malformedCompanion) {
          throw fail(
            'PARSE_ERROR',
            `The selected board has an unreadable live or archived ticket file for ${id}.`,
            'Repair the ticket files, reload the board, and read the Program links again.',
            { ticket: id },
          );
        }
        if (live === archived) {
          throw fail(
            'CONFLICT',
            `The selected board has an ambiguous live/archive record for ${id}.`,
            'Repair the duplicate ticket files, reload the board, and read the Program links again.',
          );
        }
        const selectedPath = archived ? archivedPath : livePath;
        if (sourceTicketTags.get(selectedPath) === undefined) {
          throw fail(
            'CONFLICT',
            'The selected ticket path is not present in the verified board manifest.',
            'Reload the board and read the Program links again.',
          );
        }
        return { id, kind: 'ticket', ticket, archived };
      } catch (error) {
        if (!isClaraError(error)) throw error;
        return {
          id,
          kind: 'error',
          answer: perTicketLinkError(error),
        };
      }
    });

    const snapshotConfigTag = tx.board.tags.get(CONFIG_PATH);
    if (snapshotConfigTag === undefined) {
      throw fail(
        'CONFLICT',
        'The selected board config could not be verified for this Program-link batch.',
        'Refresh the board and read the Program links again.',
      );
    }
    const metadata = {
      board_key: tx.board.config.key,
      board_version: tx.board.version,
      config_file_tag: snapshotConfigTag,
      ticket_source_receipt: await ticketSourceReceipt(firstTicketSource),
      portfolio_file_tag: file?.tag ?? null,
      observed_at: tx.ts,
    };
    const byteLimit = input.max_bytes ?? PROGRAM_LINKS_FOR_TICKETS_BYTE_LIMIT;
    const fixedBytes = new TextEncoder().encode(
      JSON.stringify({ ...metadata, entries: [] }),
    ).byteLength;
    const refusalEntries: ProgramLinksForTicketsEntry[] = boardTickets.map((entry) => ({
      ticket_id: entry.id,
      answer: programLinksTooLargeError(),
    }));
    const refusalBytes = refusalEntries.map(
      (entry) => new TextEncoder().encode(JSON.stringify(entry)).byteLength,
    );
    const minimumResponseBytes =
      fixedBytes +
      refusalBytes.reduce((total, bytes) => total + bytes, 0) +
      Math.max(0, boardTickets.length - 1);
    if (minimumResponseBytes > byteLimit) {
      throw fail(
        'LIMIT_EXCEEDED',
        'Selected-board revision metadata and explicit limit answers exceed the batch byte budget.',
        'Request fewer ticket IDs or use the single-ticket Program link read.',
      );
    }
    const projectTicket = prepareProgramTicketLinks(program, tx.board.config.key);
    const entries: ProgramLinksForTicketsEntry[] = [];
    let entriesJsonBytes = 0;
    for (let index = 0; index < boardTickets.length; index += 1) {
      const candidate = boardTickets[index];
      if (candidate === undefined) continue;
      const entry: ProgramLinksForTicketsEntry =
        candidate.kind === 'error'
          ? { ticket_id: candidate.id, answer: candidate.answer }
          : {
              ticket_id: candidate.id,
              answer: {
                kind: 'value',
                value: projectTicket({
                  ticket: candidate.ticket,
                  archived: candidate.archived,
                  exists: file !== null,
                  boardVersion: tx.board.version,
                  portfolioFileTag: file?.tag ?? null,
                  observedAt: tx.ts,
                }),
              },
            };
      const entryBytes = new TextEncoder().encode(JSON.stringify(entry)).byteLength;
      const remainingRefusals = refusalBytes.slice(index + 1);
      const totalIfKept =
        fixedBytes +
        entriesJsonBytes +
        entryBytes +
        remainingRefusals.reduce((total, bytes) => total + bytes, 0) +
        Math.max(0, boardTickets.length - 1);
      if (totalIfKept > byteLimit) {
        entries.push(...refusalEntries.slice(index));
        break;
      }
      entries.push(entry);
      entriesJsonBytes += entryBytes;
    }

    const [lastTicketSource, currentPortfolio, currentConfig] = await Promise.all([
      sampleTicketSource(tx.storage),
      tx.storage.read(PROGRAM_PATH),
      tx.storage.read(CONFIG_PATH).catch(() => null),
    ]);
    assertSameTicketSource(firstTicketSource, lastTicketSource);
    if (
      (currentPortfolio?.tag ?? null) !== (file?.tag ?? null) ||
      currentConfig?.tag !== snapshotConfigTag
    ) {
      throw fail(
        'CONFLICT',
        'The Program portfolio or selected board config changed while Program links were read.',
        'Refresh the board and read the Program links again.',
      );
    }

    return {
      ...metadata,
      entries,
    };
  },
});

// -----------------------------------------------------------------------------------------
// Saved Program views. These files are deliberately outside the legacy ticket `views/`.
// -----------------------------------------------------------------------------------------

const programViewOut = programViewSchema.extend({
  extra: z.record(z.string(), z.unknown()).optional(),
});
const programViewEntryOut = z.object({ view: programViewOut, tag: z.string() });
const programViewDiagnosticOut = z.object({
  file_name: z.string(),
  tag: z.string().nullable(),
  state: z.enum([
    'changed',
    'invalid',
    'invalid_query',
    'too_large',
    'unavailable',
    'unsupported_version',
  ]),
  message: z.string(),
});
const programViewSaveInput = z.strictObject({
  name: slugSchema,
  query: z.string().max(2_000),
  sort: programTableSortSchema.optional(),
  /** Omit for a command-line upsert; web editors pass the tag they read, including null. */
  expected_tag: z.string().max(1024).nullable().optional(),
});
const programViewDeleteInput = z.strictObject({
  name: slugSchema,
  /** Web editors pass their list tag. Omit for a fresh command-line deletion. */
  expected_tag: z.string().max(1024).nullable().optional(),
});

type ProgramViewDiagnostic = z.infer<typeof programViewDiagnosticOut>;

function programViewFileName(path: string): string | undefined {
  const prefix = `${PROGRAM_VIEWS_DIR}/`;
  if (!path.toLowerCase().startsWith(prefix.toLowerCase())) return undefined;
  const fileName = path.slice(prefix.length);
  if (fileName.includes('/') || !fileName.toLowerCase().endsWith('.json')) return undefined;
  return fileName.slice(0, -'.json'.length);
}

function programViewErrorState(error: unknown): ProgramViewDiagnostic['state'] {
  if (isClaraError(error)) {
    if (error.code === 'UNSUPPORTED_VERSION') return 'unsupported_version';
    if (error.code === 'INVALID_QUERY') return 'invalid_query';
    if (error.code === 'LIMIT_EXCEEDED') return 'too_large';
  }
  return 'invalid';
}

function sameExpectedTag(inputTag: string | null | undefined, currentTag: string | null): boolean {
  return inputTag === undefined || inputTag === currentTag;
}

function sameProgramViewEntries(
  first: Array<{ path: string; tag: string }>,
  second: Array<{ path: string; tag: string }>,
): boolean {
  return (
    first.length === second.length &&
    first.every((entry, index) => {
      const current = second[index];
      return current !== undefined && entry.path === current.path && entry.tag === current.tag;
    })
  );
}

async function programViewEntries(
  tx: Transaction,
): Promise<Array<{ path: string; name: string; tag: string }>> {
  let entries: StorageEntry[];
  try {
    entries = await tx.storage.list(PROGRAM_VIEWS_DIR);
  } catch {
    throw fail(
      'STORAGE_ERROR',
      'Saved Program views could not be listed.',
      'Check board storage access and retry.',
    );
  }
  return entries
    .flatMap((entry) => {
      const name = programViewFileName(entry.path);
      return name === undefined ? [] : [{ path: entry.path, name, tag: entry.tag }];
    })
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

async function readProgramView(tx: Transaction, path: string) {
  try {
    return await tx.storage.read(path);
  } catch {
    throw fail(
      'STORAGE_ERROR',
      'A saved Program view could not be read.',
      'Check board storage access and retry.',
    );
  }
}

function validateSavedProgramQuery(query: string): void {
  const error = programQueryError(query);
  if (error !== undefined) {
    throw fail('INVALID_QUERY', error, 'Correct the Program query before saving it.');
  }
}

export const programViewList = defineOperation({
  name: 'program.view.list',
  title: 'List saved Program views',
  description:
    'Lists up to 100 board-shared versioned Program query presets from `program/views/`, rechecking their path/tag set before returning. Applying a preset and reading a Program projection are separate observations. Ticket saved views remain separate.',
  input: z.strictObject({ name: slugSchema.optional() }),
  output: z.object({
    views: z.array(programViewEntryOut),
    diagnostics: z.array(programViewDiagnosticOut),
    total_files: z.number().int().nonnegative(),
    checked_files: z.number().int().nonnegative(),
    omitted_files: z.number().int().nonnegative(),
    board_version: z.string(),
    observed_at: z.string(),
  }),
  callers: ['person'],
  doors: ['cli', 'rest', 'sdk'],
  readOnly: true,
  async run(tx, input) {
    const listed = await programViewEntries(tx);
    const candidates =
      input.name === undefined
        ? listed
        : listed.filter((candidate) => candidate.name === input.name);
    const checked = candidates.slice(0, PROGRAM_VIEW_LIMIT);
    const views: Array<{ view: ProgramSavedView; tag: string }> = [];
    const diagnostics: ProgramViewDiagnostic[] = [];
    for (const candidate of checked) {
      let file: StorageFile | null;
      try {
        file = await tx.storage.read(candidate.path);
      } catch {
        diagnostics.push({
          file_name: `${candidate.name}.json`,
          tag: candidate.tag,
          state: 'unavailable',
          message: 'This saved Program view could not be checked.',
        });
        continue;
      }
      if (file === null || file.tag !== candidate.tag) {
        diagnostics.push({
          file_name: `${candidate.name}.json`,
          tag: candidate.tag,
          state: 'changed',
          message: 'This saved Program view changed while the list was being read.',
        });
        continue;
      }
      if (programViewByteLength(file.content) > PROGRAM_VIEW_FILE_LIMIT) {
        diagnostics.push({
          file_name: `${candidate.name}.json`,
          tag: file.tag,
          state: 'too_large',
          message: 'This saved Program view exceeds the 32 KiB read limit.',
        });
        continue;
      }
      try {
        const view = parseProgramView(file.content, candidate.name);
        views.push({ view, tag: file.tag });
      } catch (error) {
        diagnostics.push({
          file_name: `${candidate.name}.json`,
          tag: file.tag,
          state: programViewErrorState(error),
          message: error instanceof Error ? error.message : 'This saved Program view is invalid.',
        });
      }
    }
    const verified = await programViewEntries(tx);
    const initialScope =
      input.name === undefined ? listed : listed.filter((entry) => entry.name === input.name);
    const verifiedScope =
      input.name === undefined ? verified : verified.filter((entry) => entry.name === input.name);
    if (!sameProgramViewEntries(initialScope, verifiedScope)) {
      throw fail(
        'CONFLICT',
        'A saved Program view changed while the list was being read.',
        'List saved Program views again before applying or editing a preset.',
      );
    }
    if ((await tx.storage.version()) !== tx.board.version) {
      throw fail(
        'CONFLICT',
        'The board changed while saved Program views were being listed.',
        'List saved Program views again.',
      );
    }
    return {
      views,
      diagnostics,
      total_files: candidates.length,
      checked_files: checked.length,
      omitted_files: Math.max(0, candidates.length - checked.length),
      board_version: tx.board.version,
      observed_at: tx.ts,
    };
  },
});

export const programViewSave = defineOperation({
  name: 'program.view.save',
  title: 'Save a Program view',
  description:
    'Creates or updates one versioned Program query preset. A supplied file tag fences edits from a stale web list.',
  input: programViewSaveInput,
  output: z.object({ view: programViewOut, unchanged: z.boolean() }),
  callers: ['person'],
  doors: ['cli', 'rest', 'sdk'],
  readOnly: false,
  async run(tx, input) {
    validateSavedProgramQuery(input.query);
    const path = programViewPath(input.name);
    const entries = await programViewEntries(tx);
    const foldedPath = path.toLowerCase();
    const collision = entries.find((entry) => entry.path.toLowerCase() === foldedPath);
    if (collision !== undefined && collision.path !== path) {
      throw fail(
        'ALREADY_EXISTS',
        `A saved Program view file already uses the name ${collision.name}.`,
        'Use the exact existing name or choose a distinct name.',
      );
    }
    const currentFile = await readProgramView(tx, path);
    const currentTag = currentFile?.tag ?? null;
    if (!sameExpectedTag(input.expected_tag, currentTag)) {
      throw fail(
        'CONFLICT',
        'This saved Program view changed after it was opened.',
        'List views again and reconcile the latest version before saving.',
      );
    }
    if (currentFile === null && entries.length >= PROGRAM_VIEW_LIMIT) {
      throw fail(
        'LIMIT_EXCEEDED',
        `This board already has ${PROGRAM_VIEW_LIMIT} saved Program views.`,
        'Delete an existing Program view before creating another.',
      );
    }
    let current: ProgramSavedView | undefined;
    if (currentFile !== null) current = parseProgramView(currentFile.content, input.name);
    const next: ProgramSavedView = {
      v: 1,
      name: input.name,
      query: input.query,
      ...(input.sort === undefined ? {} : { sort: input.sort }),
      ...(current?.extra === undefined ? {} : { extra: current.extra }),
    };
    if (current !== undefined && sameProgramView(current, next)) {
      return { view: current, unchanged: true };
    }
    const serialized = serializeProgramView(next);
    if (programViewByteLength(serialized) > PROGRAM_VIEW_FILE_LIMIT) {
      throw fail(
        'LIMIT_EXCEEDED',
        'This Program view exceeds the 32 KiB file limit.',
        'Shorten the saved fields.',
      );
    }
    tx.writeFile(path, serialized, currentTag);
    tx.emit('program_view_saved', { data: { view: input.name } });
    return { view: next, unchanged: false };
  },
});

export const programViewDelete = defineOperation({
  name: 'program.view.delete',
  title: 'Delete a Program view',
  description:
    'Deletes one saved Program view file. A supplied file tag fences deletion from a stale web list.',
  input: programViewDeleteInput,
  output: z.object({ deleted: z.boolean() }),
  callers: ['person'],
  doors: ['cli', 'rest', 'sdk'],
  readOnly: false,
  async run(tx, input) {
    const path = programViewPath(input.name);
    const entries = await programViewEntries(tx);
    const collision = entries.find((entry) => entry.path.toLowerCase() === path.toLowerCase());
    if (collision !== undefined && collision.path !== path) {
      throw fail(
        'ALREADY_EXISTS',
        `A saved Program view file uses the name ${collision.name}, with different casing.`,
        'Use the exact file name before deleting it.',
      );
    }
    const currentFile = await readProgramView(tx, path);
    const currentTag = currentFile?.tag ?? null;
    if (!sameExpectedTag(input.expected_tag, currentTag)) {
      throw fail(
        'CONFLICT',
        'This saved Program view changed after it was opened.',
        'List views again and reconcile the latest version before deleting it.',
      );
    }
    if (currentFile === null) return { deleted: false };
    tx.writeFile(path, null, currentFile.tag);
    tx.emit('program_view_deleted', { data: { view: input.name } });
    return { deleted: true };
  },
});

export const programSave = defineOperation({
  name: 'program.save',
  title: 'Save the program portfolio',
  description:
    'Writes a complete program portfolio with the file version read by program.get. New portfolios omit the version. Existing source and unknown fields must be retained by the caller.',
  input: z.strictObject({
    program: programSchema.extend({
      sources: z.array(programSourceSchema),
      relationships: z.array(programRelationshipSchema),
    }),
    version: z.string().max(200).optional(),
  }),
  validateRawInput(raw) {
    try {
      assertJsonValue(raw);
      refuseUnsafeKeys(raw);
    } catch {
      throw fail(
        'INVALID_INPUT',
        'The program contains a value or field that cannot be preserved safely.',
        'Use JSON values and remove unsupported __proto__ keys before saving.',
      );
    }
  },
  output: z.object({ created: z.boolean(), changed: z.boolean() }),
  callers: ['person'],
  doors: ['rest', 'sdk'],
  readOnly: false,
  async run(tx, input) {
    const file = await tx.storage.read(PROGRAM_PATH);
    if (file === null && input.version !== undefined) {
      throw fail(
        'STALE_EDIT',
        'The program file no longer exists.',
        'Read the program again before saving.',
      );
    }
    if (file !== null && input.version !== file.tag) {
      throw fail(
        'STALE_EDIT',
        'The program has changed since it was read.',
        'Read it again and reconcile your changes.',
      );
    }
    let previous: Program | undefined;
    if (file !== null) {
      try {
        previous = parseProgramText(file.content);
      } catch {
        throw fail(
          'INVALID_INPUT',
          'The existing program file cannot be read.',
          `Repair or preserve ${PROGRAM_PATH} before saving.`,
        );
      }
    }
    let text: string;
    try {
      const next = validateProgram(input.program);
      if (previous !== undefined) preserveExisting(previous, next);
      text = serializeProgram(next);
    } catch (error) {
      if (isClaraError(error)) throw error;
      const detail = error instanceof Error ? error.message : 'Invalid portfolio.';
      throw fail(
        'INVALID_INPUT',
        `The program is not valid: ${detail}`,
        'Fix its identities and relationships before saving.',
      );
    }
    if (file !== null && text === file.content) return { created: false, changed: false };
    tx.writeFile(PROGRAM_PATH, text, file?.tag ?? null);
    tx.emit('program_saved', { data: { path: PROGRAM_PATH } });
    return { created: file === null, changed: true };
  },
});

const counts = z.object({
  current: z.number().int().nonnegative(),
  incoming: z.number().int().nonnegative(),
  added: z.number().int().nonnegative(),
  unchanged: z.number().int().nonnegative(),
  conflicted: z.number().int().nonnegative(),
});

export const programPreviewImport = defineOperation({
  name: 'program.preview_import',
  title: 'Preview a program import',
  description:
    'Compares a normalized JSON portfolio with this board without writing it. A conflict never overwrites an existing record, and the reviewed version is required when saving.',
  input: z.strictObject({
    text: z.string().max(1_000_000),
    version: z.string().max(200).optional(),
  }),
  output: z.object({
    applicable: z.boolean(),
    counts: z.object({
      items: counts,
      sources: counts,
      relationships: counts,
      extensions: z.object({ added: z.number(), unchanged: z.number(), conflicted: z.number() }),
    }),
    issues: z.array(
      z.object({
        code: z.string(),
        section: z.string(),
        id: z.string().optional(),
        message: z.string(),
      }),
    ),
    merged: programSchema.optional(),
    version: z.string().nullable(),
  }),
  callers: ['person'],
  doors: ['rest', 'sdk'],
  readOnly: true,
  async run(tx, input) {
    const file = await tx.storage.read(PROGRAM_PATH);
    if ((await tx.storage.version()) !== tx.board.version) {
      throw fail(
        'CONFLICT',
        'The board changed while the program was being read.',
        'Read the program again.',
      );
    }
    if ((file?.tag ?? undefined) !== input.version) {
      throw fail(
        'STALE_EDIT',
        'The program changed before the import was reviewed.',
        'Read it again and review the import against the latest version.',
      );
    }
    if (file !== null && file.content.length > 2_000_000) {
      throw fail(
        'INVALID_INPUT',
        'The program file is too large to preview an import.',
        'Use a smaller portfolio or inspect the file separately.',
      );
    }
    let current: Program;
    let incoming: unknown;
    try {
      current = file === null ? emptyProgram() : parseProgramText(file.content);
      incoming = JSON.parse(input.text) as unknown;
    } catch {
      throw fail(
        'INVALID_INPUT',
        'The program or import file is not valid JSON.',
        'Check both files; nothing was changed.',
      );
    }
    return { ...previewProgramMerge(current, incoming as Program), version: file?.tag ?? null };
  },
});
