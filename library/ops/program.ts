/** A program portfolio is a versioned file in Clara's existing board storage. */
import { z } from 'zod';
import { fail, isClaraError } from '../errors.js';
import { CONFIG_PATH } from '../format/paths.js';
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
  programProjectionPaths,
  programProjectionSchema,
  projectProgramSnapshot,
} from '../program/projection.js';
import type { StorageFile } from '../storage/types.js';
import { defineOperation } from './define.js';
import type { Transaction } from './tx.js';

/** A missing portfolio is empty and has no claimed complete inventory. */
const emptyProgram = () => ({ version: 1 as const, items: [], sources: [], relationships: [] });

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
