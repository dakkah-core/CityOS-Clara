/** A bounded, read-only join from this board's portfolio entries to its own Clara tickets. */
import { z } from 'zod';
import { archivePath, ticketPath } from '../format/paths.js';
import type { Board } from '../model/board.js';
import { normalizeTicketId, splitTicketId } from '../model/ids.js';
import type { Ticket } from '../model/types.js';
import { type Program, programSchema } from './model.js';
import { calculateProgramProgress } from './progress.js';

export {
  PROGRAM_LINKS_FOR_TICKETS_BYTE_LIMIT,
  PROGRAM_LINKS_FOR_TICKETS_MIN_BYTES,
} from './limits.js';

export const PROGRAM_PROJECTION_LIMIT = 200;
export const PROGRAM_LINKS_FOR_TICKET_LIMIT = 20;

const projectedTicketSchema = z.object({
  id: z.string(),
  title: z.string(),
  type: z.string(),
  status: z.string(),
  priority: z.string(),
  assignee: z.string().nullable(),
  archived: z.boolean(),
  updated: z.string(),
  file_tag: z.string(),
});

const projectionReasonSchema = z.enum([
  'invalid_ticket_id',
  'foreign_board_reference',
  'not_found_in_selected_board',
  'ticket_file_unreadable',
  'ticket_file_unavailable',
  'duplicate_live_archive_files',
  'ticket_file_appeared_after_snapshot',
  'ticket_file_changed_since_snapshot',
  'ticket_file_changed_during_projection',
]);

export const projectedProgramItemSchema = z.object({
  item_id: z.string(),
  reference_id: z.string().nullable(),
  state: z.enum([
    'unlinked',
    'resolved_live',
    'resolved_archived',
    'missing',
    'malformed',
    'ambiguous',
    'unreadable',
    'unavailable',
    'stale',
  ]),
  ticket: projectedTicketSchema.optional(),
  reason: projectionReasonSchema.optional(),
  snapshot_diff: z.array(z.enum(['title', 'status', 'owner'])),
});

export const programProjectionSchema = z.object({
  program: programSchema,
  exists: z.boolean(),
  board_key: z.string(),
  board_identity_state: z.literal('unbound'),
  board_version: z.string(),
  portfolio_file_tag: z.string().nullable(),
  observed_at: z.string(),
  items: z.array(projectedProgramItemSchema),
  total_items: z.number().int().nonnegative(),
  projected_items: z.number().int().nonnegative(),
  omitted_items: z.number().int().nonnegative(),
  all_recorded_items_projected: z.boolean(),
});

export type ProjectedProgramItem = z.infer<typeof projectedProgramItemSchema>;
export type ProgramProjection = z.infer<typeof programProjectionSchema>;

export const programTicketLinkSchema = z.object({
  item_id: z.string(),
  program: z.object({
    title: z.string(),
    kind: z.string(),
    parent: z.object({ item_id: z.string(), title: z.string(), kind: z.string() }).nullable(),
    status_recorded: z.string().nullable(),
    health_recorded: z.string().nullable(),
    owner_recorded: z.string().nullable(),
    child_inventory: z.enum(['complete', 'incomplete', 'unknown']),
    weight: z.number().positive().nullable(),
    progress: z.object({
      value: z.number().nullable(),
      reason: z.enum([
        'known',
        'incomplete_children',
        'unknown_children',
        'missing_progress',
        'missing_weight',
        'unknown_descendant',
      ]),
      child_count: z.number().int().nonnegative(),
      total_weight: z.number().nullable(),
    }),
    schedule: z.object({
      state: z.enum(['unknown', 'unscheduled', 'scheduled']),
      start_date: z.string().nullable(),
      due_date: z.string().nullable(),
    }),
    sources: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        owner: z.string().nullable(),
        revision: z.string().nullable(),
        observed_at: z.string().nullable(),
        classification: z.string(),
      }),
    ),
    sources_omitted: z.number().int().nonnegative(),
  }),
  snapshot_diff: z.array(z.enum(['title', 'status', 'owner'])),
});

export const programLinksForTicketSchema = z.object({
  ticket_id: z.string(),
  ticket_archived: z.boolean(),
  exists: z.boolean(),
  board_key: z.string(),
  board_identity_state: z.literal('unbound'),
  board_version: z.string(),
  portfolio_file_tag: z.string().nullable(),
  observed_at: z.string(),
  items: z.array(programTicketLinkSchema),
  total_matches: z.number().int().nonnegative(),
  returned: z.number().int().nonnegative(),
  omitted: z.number().int().nonnegative(),
});

export type ProgramLinksForTicket = z.infer<typeof programLinksForTicketSchema>;

const programLinksForTicketsEntrySchema = z.object({
  ticket_id: z.string(),
  answer: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('value'), value: programLinksForTicketSchema }),
    z.object({
      kind: z.literal('error'),
      error: z.object({
        code: z.string(),
        message: z.string(),
        hint: z.string(),
      }),
    }),
  ]),
});

export const programLinksForTicketsSchema = z.object({
  board_key: z.string(),
  board_version: z.string(),
  config_file_tag: z.string(),
  ticket_source_receipt: z.string(),
  portfolio_file_tag: z.string().nullable(),
  observed_at: z.string(),
  entries: z.array(programLinksForTicketsEntrySchema),
});

export type ProgramLinksForTickets = z.infer<typeof programLinksForTicketsSchema>;

/** Paths whose tags must be read to check links in the bounded projection. */
export function programProjectionPaths(program: Program, boardKey: string): string[] {
  const paths = new Set<string>();
  for (const item of program.items.slice(0, PROGRAM_PROJECTION_LIMIT)) {
    if (item.ticket_id == null) continue;
    try {
      const id = normalizeTicketId(item.ticket_id, boardKey);
      paths.add(ticketPath(id));
      paths.add(archivePath(id));
    } catch {
      // Malformed or foreign-board IDs are reported by projectProgramSnapshot.
    }
  }
  return [...paths].sort();
}

/**
 * Builds a one-pass, selected-board lookup for ticket links. Program items, source records and
 * weighted progress are indexed once, then each requested ticket gets the same bounded shape as
 * `program.links_for_ticket`.
 */
export function prepareProgramTicketLinks(program: Program, boardKey: string) {
  const byItemId = new Map(program.items.map((item) => [item.id, item]));
  const bySourceId = new Map(program.sources.map((source) => [source.id, source]));
  const progress = calculateProgramProgress(program);
  const byTicketId = new Map<string, Program['items']>();
  for (const item of program.items) {
    if (item.ticket_id == null) continue;
    try {
      const id = normalizeTicketId(item.ticket_id, boardKey);
      const existing = byTicketId.get(id);
      if (existing === undefined) byTicketId.set(id, [item]);
      else existing.push(item);
    } catch {
      // Malformed and foreign-board references cannot match a ticket in this selected board.
    }
  }

  return (input: {
    ticket: Ticket;
    archived: boolean;
    exists: boolean;
    boardVersion: string;
    portfolioFileTag: string | null;
    observedAt: string;
  }): ProgramLinksForTicket => {
    const matching = byTicketId.get(input.ticket.id) ?? [];
    const items = matching.slice(0, PROGRAM_LINKS_FOR_TICKET_LIMIT).map((item) => {
      const parent = item.parent_id == null ? undefined : byItemId.get(item.parent_id);
      const sourceIds = item.source_ids ?? [];
      const sources = sourceIds.slice(0, 3).flatMap((sourceId) => {
        const source = bySourceId.get(sourceId);
        if (source === undefined) return [];
        return [
          {
            id: source.id,
            title: source.title,
            owner: source.owner ?? null,
            revision: source.revision ?? null,
            observed_at: source.observed_at ?? null,
            classification: source.classification ?? 'unknown',
          },
        ];
      });
      const snapshotDiff: Array<'title' | 'status' | 'owner'> = [];
      if (item.title !== input.ticket.title) snapshotDiff.push('title');
      if (item.status !== undefined && item.status !== input.ticket.status)
        snapshotDiff.push('status');
      if (item.owner !== undefined && item.owner !== (input.ticket.assignee ?? null))
        snapshotDiff.push('owner');
      return {
        item_id: item.id,
        program: {
          title: item.title,
          kind: item.kind,
          parent:
            parent === undefined
              ? null
              : { item_id: parent.id, title: parent.title, kind: parent.kind },
          status_recorded: item.status ?? null,
          health_recorded: item.health ?? null,
          owner_recorded: item.owner ?? null,
          child_inventory: item.child_inventory,
          weight: item.weight ?? null,
          progress: progress[item.id] ?? {
            value: null,
            reason: 'unknown_descendant' as const,
            child_count: 0,
            total_weight: null,
          },
          schedule: {
            state: item.schedule_state ?? 'unknown',
            start_date: item.start_date ?? null,
            due_date: item.due_date ?? null,
          },
          sources,
          sources_omitted: sourceIds.length - sources.length,
        },
        snapshot_diff: snapshotDiff,
      };
    });
    const totalMatches = matching.length;
    return {
      ticket_id: input.ticket.id,
      ticket_archived: input.archived,
      exists: input.exists,
      board_key: boardKey,
      board_identity_state: 'unbound' as const,
      board_version: input.boardVersion,
      portfolio_file_tag: input.portfolioFileTag,
      observed_at: input.observedAt,
      items,
      total_matches: totalMatches,
      returned: items.length,
      omitted: totalMatches - items.length,
    };
  };
}

/**
 * Resolves links only inside the already-selected board snapshot. A bare ID never triggers
 * workspace discovery or a lookup in another board. Current file tags are supplied by the
 * operation so a non-Clara edit since the snapshot can be shown as stale.
 */
export function projectProgramSnapshot(input: {
  program: Program;
  board: Board;
  exists: boolean;
  portfolioFileTag: string | null;
  observedAt: string;
  currentFileTags: ReadonlyMap<string, string | null | undefined>;
  unstablePaths?: ReadonlySet<string>;
}): ProgramProjection {
  const { program, board } = input;
  const items: ProjectedProgramItem[] = [];
  for (const item of program.items.slice(0, PROGRAM_PROJECTION_LIMIT)) {
    if (item.ticket_id == null) {
      items.push({ item_id: item.id, reference_id: null, state: 'unlinked', snapshot_diff: [] });
      continue;
    }

    let id: string;
    try {
      id = normalizeTicketId(item.ticket_id, board.config.key);
    } catch {
      const parts = splitTicketId(item.ticket_id.trim().toUpperCase());
      items.push({
        item_id: item.id,
        reference_id: null,
        state: 'malformed',
        reason:
          parts !== undefined && parts.key !== board.config.key
            ? 'foreign_board_reference'
            : 'invalid_ticket_id',
        snapshot_diff: [],
      });
      continue;
    }

    const livePath = ticketPath(id);
    const archivedPath = archivePath(id);
    const live = board.tickets.get(id);
    const archived = board.archived.get(id);
    const liveTag = input.currentFileTags.get(livePath);
    const archivedTag = input.currentFileTags.get(archivedPath);
    const liveProblem = board.problems.some((problem) => problem.path === livePath);
    const archivedProblem = board.problems.some((problem) => problem.path === archivedPath);

    if (
      (liveTag != null && archivedTag != null) ||
      (live !== undefined && archived !== undefined)
    ) {
      items.push({
        item_id: item.id,
        reference_id: id,
        state: 'ambiguous',
        reason: 'duplicate_live_archive_files',
        snapshot_diff: [],
      });
      continue;
    }

    if (
      !input.currentFileTags.has(livePath) ||
      !input.currentFileTags.has(archivedPath) ||
      liveTag === undefined ||
      archivedTag === undefined
    ) {
      items.push({
        item_id: item.id,
        reference_id: id,
        state: 'unavailable',
        reason: 'ticket_file_unavailable',
        snapshot_diff: [],
      });
      continue;
    }
    if (input.unstablePaths?.has(livePath) || input.unstablePaths?.has(archivedPath)) {
      items.push({
        item_id: item.id,
        reference_id: id,
        state: 'stale',
        reason: 'ticket_file_changed_during_projection',
        snapshot_diff: [],
      });
      continue;
    }

    const ticket = live ?? archived;
    if (ticket === undefined) {
      if (liveProblem || archivedProblem) {
        const problemPaths = [
          ...(liveProblem ? [livePath] : []),
          ...(archivedProblem ? [archivedPath] : []),
        ];
        const missingSnapshotTag = problemPaths.some((path) => board.tags.get(path) === undefined);
        const changedProblemPath = problemPaths.some(
          (path) => board.tags.get(path) !== input.currentFileTags.get(path),
        );
        if (missingSnapshotTag) {
          items.push({
            item_id: item.id,
            reference_id: id,
            state: 'unavailable',
            reason: 'ticket_file_unavailable',
            snapshot_diff: [],
          });
        } else if (changedProblemPath) {
          items.push({
            item_id: item.id,
            reference_id: id,
            state: 'stale',
            reason: 'ticket_file_changed_since_snapshot',
            snapshot_diff: [],
          });
        } else {
          items.push({
            item_id: item.id,
            reference_id: id,
            state: 'unreadable',
            reason: 'ticket_file_unreadable',
            snapshot_diff: [],
          });
        }
      } else if (liveTag !== null || archivedTag !== null) {
        // The file appeared after the board snapshot was loaded.
        items.push({
          item_id: item.id,
          reference_id: id,
          state: 'stale',
          reason: 'ticket_file_appeared_after_snapshot',
          snapshot_diff: [],
        });
      } else {
        items.push({
          item_id: item.id,
          reference_id: id,
          state: 'missing',
          reason: 'not_found_in_selected_board',
          snapshot_diff: [],
        });
      }
      continue;
    }

    const archivedTicket = live === undefined;
    const path = archivedTicket ? archivedPath : livePath;
    const snapshotTag = board.tags.get(path);
    const currentTag = input.currentFileTags.get(path) ?? null;
    if (snapshotTag === undefined || currentTag === null || currentTag !== snapshotTag) {
      items.push({
        item_id: item.id,
        reference_id: id,
        state: 'stale',
        reason: 'ticket_file_changed_since_snapshot',
        snapshot_diff: [],
      });
      continue;
    }
    if ((archivedTicket && archivedProblem) || (!archivedTicket && liveProblem)) {
      items.push({
        item_id: item.id,
        reference_id: id,
        state: 'unreadable',
        reason: 'ticket_file_unreadable',
        snapshot_diff: [],
      });
      continue;
    }

    const snapshotDiff: Array<'title' | 'status' | 'owner'> = [];
    if (item.title !== ticket.title) snapshotDiff.push('title');
    if (item.status !== undefined && item.status !== ticket.status) snapshotDiff.push('status');
    if (item.owner !== undefined && item.owner !== (ticket.assignee ?? null))
      snapshotDiff.push('owner');

    items.push({
      item_id: item.id,
      reference_id: id,
      state: archivedTicket ? 'resolved_archived' : 'resolved_live',
      ticket: {
        id: ticket.id,
        title: ticket.title,
        type: ticket.type,
        status: ticket.status,
        priority: ticket.priority,
        assignee: ticket.assignee ?? null,
        archived: archivedTicket,
        updated: ticket.updated,
        file_tag: currentTag,
      },
      snapshot_diff: snapshotDiff,
    });
  }

  const totalItems = program.items.length;
  return {
    program,
    exists: input.exists,
    board_key: board.config.key,
    board_identity_state: 'unbound',
    board_version: board.version,
    portfolio_file_tag: input.portfolioFileTag,
    observed_at: input.observedAt,
    items,
    total_items: totalItems,
    projected_items: items.length,
    omitted_items: totalItems - items.length,
    all_recorded_items_projected: totalItems === items.length,
  };
}
