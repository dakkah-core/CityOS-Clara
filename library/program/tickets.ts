/** Read-only proposal of program records from an explicitly supplied Clara ticket snapshot. */
import { z } from 'zod';
import { assigneeSchema, ticketIdSchema, timestampSchema, titleSchema } from '../model/schemas.js';
import { STATUSES, TICKET_TYPES } from '../model/types.js';
import { previewProgramMerge } from './merge.js';
import { type Program, type ProgramItem, type ProgramSource, validateProgram } from './model.js';

/** The caller selects live tickets; this pure function cannot inspect a board or verify a file. */
const observationSchema = z.object({
  id: ticketIdSchema,
  title: titleSchema,
  type: z.enum(TICKET_TYPES),
  status: z.enum(STATUSES),
  parent: ticketIdSchema.optional(),
  epic: ticketIdSchema.optional(),
  updated: timestampSchema.optional(),
  assignee: assigneeSchema.optional(),
});

/**
 * A caller-selected stable board namespace, its opaque storage version, and observation time.
 * A Clara storage version does not fence independent file edits or prove source bytes. The
 * caller is responsible for selecting live records and capturing a coherent observation.
 */
export const programTicketSnapshotSchema = z.strictObject({
  board_scope: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/, 'must be a stable board namespace'),
  board_version: z
    .string()
    .min(1)
    .max(200)
    .refine((value) => value.trim().length > 0, 'must not be blank'),
  observed_at: timestampSchema,
  tickets: z.array(observationSchema).max(5000),
});

export type ProgramTicketSnapshot = z.input<typeof programTicketSnapshotSchema>;
type TicketObservation = z.output<typeof observationSchema>;

export interface ProgramTicketProposal {
  ticket_id: string;
  item_id: string;
  source_id: string;
  parent_id?: string;
}

export interface ProgramTicketSkip {
  ticket_id: string;
  item_id: string;
  reason: 'already_linked';
  /** A missing scope is not a confirmation that the stored link belongs to this board. */
  scope: 'matched' | 'unverified';
}

export interface ProgramTicketIssue {
  code:
    | 'invalid_snapshot'
    | 'invalid_portfolio'
    | 'duplicate_ticket_id'
    | 'ambiguous_link'
    | 'scope_mismatch'
    | 'item_id_collision'
    | 'source_id_collision'
    | 'parent_unmapped'
    | 'parent_scope_unverified'
    | 'invalid_union';
  message: string;
  ticket_id?: string;
}

export interface ProgramTicketPreview {
  applicable: boolean;
  counts: { tickets: number; proposed: number; skipped: number; issues: number };
  proposed: ProgramTicketProposal[];
  skipped: ProgramTicketSkip[];
  issues: ProgramTicketIssue[];
  /** Only present when every proposed record and reference validates without conflicts. */
  candidate?: Program;
}

function emptyPreview(): ProgramTicketPreview {
  return {
    applicable: false,
    counts: { tickets: 0, proposed: 0, skipped: 0, issues: 0 },
    proposed: [],
    skipped: [],
    issues: [],
  };
}

function finish(preview: ProgramTicketPreview): ProgramTicketPreview {
  preview.counts.proposed = preview.proposed.length;
  preview.counts.skipped = preview.skipped.length;
  preview.counts.issues = preview.issues.length;
  return preview;
}

/** Scope carried by this integration, if an earlier observation explicitly recorded one. */
function recordedScope(item: ProgramItem): string | undefined {
  const observation = item.ticket_observation;
  if (observation === null || typeof observation !== 'object' || Array.isArray(observation))
    return undefined;
  const scope = (observation as Record<string, unknown>).board_scope;
  return typeof scope === 'string' ? scope : undefined;
}

/**
 * Produce an isolated candidate only. Existing links are skipped without refreshing them;
 * observed ticket status is recorded as an observation, not as a live program status. This
 * makes no model call, reads no files and performs no write or synchronization. Caller-supplied
 * version/time and source paths are observations, not proof of current state or source bytes.
 */
export function previewTicketsToProgram(
  current: Program,
  input: ProgramTicketSnapshot,
): ProgramTicketPreview {
  const preview = emptyPreview();
  let program: Program;
  try {
    program = validateProgram(current);
  } catch {
    preview.issues.push({
      code: 'invalid_portfolio',
      message: 'The current program portfolio is invalid.',
    });
    return finish(preview);
  }
  const parsed = programTicketSnapshotSchema.safeParse(input);
  if (!parsed.success) {
    preview.issues.push({
      code: 'invalid_snapshot',
      message: 'The ticket snapshot, scope, version or observation time is invalid.',
    });
    return finish(preview);
  }
  const snapshot = parsed.data;
  preview.counts.tickets = snapshot.tickets.length;
  const tickets = [...snapshot.tickets].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const ticketIds = new Set<string>();
  const duplicated = new Set<string>();
  for (const ticket of tickets) {
    if (ticketIds.has(ticket.id)) duplicated.add(ticket.id);
    ticketIds.add(ticket.id);
  }
  for (const id of [...duplicated].sort()) {
    preview.issues.push({
      code: 'duplicate_ticket_id',
      ticket_id: id,
      message: 'The supplied live-ticket snapshot contains this ID more than once.',
    });
  }

  const links = new Map<string, ProgramItem[]>();
  for (const item of program.items) {
    if (item.ticket_id == null) continue;
    const matches = links.get(item.ticket_id) ?? [];
    matches.push(item);
    links.set(item.ticket_id, matches);
  }
  const byItemId = new Set(program.items.map((item) => item.id));
  const bySourceId = new Set(program.sources.map((source) => source.id));
  const items: ProgramItem[] = [];
  const sources: ProgramSource[] = [];
  const proposedByTicket = new Map<string, ProgramItem>();
  const observations = new Map<string, TicketObservation>();

  for (const ticket of tickets) {
    if (duplicated.has(ticket.id)) continue;
    const existing = links.get(ticket.id) ?? [];
    if (existing.length > 1) {
      preview.issues.push({
        code: 'ambiguous_link',
        ticket_id: ticket.id,
        message: 'More than one existing program item links to this ticket.',
      });
      continue;
    }
    const linked = existing[0];
    if (linked !== undefined) {
      const scope = recordedScope(linked);
      if (scope !== undefined && scope !== snapshot.board_scope) {
        preview.issues.push({
          code: 'scope_mismatch',
          ticket_id: ticket.id,
          message: 'The existing ticket link records a different board scope.',
        });
        continue;
      }
      preview.skipped.push({
        ticket_id: ticket.id,
        item_id: linked.id,
        reason: 'already_linked',
        scope: scope === undefined ? 'unverified' : 'matched',
      });
      continue;
    }

    const itemId = `clara-ticket.${snapshot.board_scope}.${ticket.id}`;
    const sourceId = `clara-source.${snapshot.board_scope}.${ticket.id}`;
    if (byItemId.has(itemId)) {
      preview.issues.push({
        code: 'item_id_collision',
        ticket_id: ticket.id,
        message: 'The proposed scoped item ID is already used by another program item.',
      });
      continue;
    }
    if (bySourceId.has(sourceId)) {
      preview.issues.push({
        code: 'source_id_collision',
        ticket_id: ticket.id,
        message: 'The proposed scoped source ID is already used by an existing source.',
      });
      continue;
    }

    const source: ProgramSource = {
      id: sourceId,
      title: `Clara ticket ${ticket.id}`,
      uri: `.clara/tickets/${ticket.id}.md`,
      revision: snapshot.board_version,
      observed_at: snapshot.observed_at,
      classification: 'local_clara_ticket_observation',
      board_scope: snapshot.board_scope,
      revision_kind: 'clara_board_storage_version',
    };
    const item: ProgramItem = {
      id: itemId,
      title: ticket.title,
      kind: ticket.type,
      ticket_id: ticket.id,
      child_inventory: 'unknown',
      progress: null,
      // The fixed initial weight is a tracker convention, not an observation from the ticket.
      weight: 1,
      source_ids: [sourceId],
      ticket_observation: {
        board_scope: snapshot.board_scope,
        board_version: snapshot.board_version,
        observed_at: snapshot.observed_at,
        status: ticket.status,
        type: ticket.type,
        ...(ticket.parent === undefined ? {} : { parent_ticket_id: ticket.parent }),
        ...(ticket.epic === undefined ? {} : { epic_ticket_id: ticket.epic }),
        ...(ticket.updated === undefined ? {} : { ticket_updated: ticket.updated }),
        ...(ticket.assignee === undefined ? {} : { assignee: ticket.assignee }),
      },
    };
    items.push(item);
    sources.push(source);
    proposedByTicket.set(ticket.id, item);
    observations.set(ticket.id, ticket);
    preview.proposed.push({ ticket_id: ticket.id, item_id: itemId, source_id: sourceId });
  }

  // Only the ticket's explicit parent participates. Epic is retained solely as an observation.
  for (const proposal of preview.proposed) {
    const ticket = observations.get(proposal.ticket_id);
    const item = proposedByTicket.get(proposal.ticket_id);
    if (ticket?.parent === undefined || item === undefined) continue;
    const proposedParent = proposedByTicket.get(ticket.parent);
    if (proposedParent !== undefined) {
      item.parent_id = proposedParent.id;
      proposal.parent_id = proposedParent.id;
      continue;
    }
    const existing = links.get(ticket.parent) ?? [];
    if (existing.length > 1) {
      preview.issues.push({
        code: 'ambiguous_link',
        ticket_id: ticket.id,
        message: `The explicit parent ticket ${ticket.parent} maps to multiple program items.`,
      });
      continue;
    }
    const parent = existing[0];
    if (parent === undefined) {
      preview.issues.push({
        code: 'parent_unmapped',
        ticket_id: ticket.id,
        message: `The explicit parent ticket ${ticket.parent} has no program mapping.`,
      });
      continue;
    }
    const scope = recordedScope(parent);
    if (scope === undefined) {
      preview.issues.push({
        code: 'parent_scope_unverified',
        ticket_id: ticket.id,
        message: `The existing mapping for parent ticket ${ticket.parent} has no verified board scope.`,
      });
      continue;
    }
    if (scope !== snapshot.board_scope) {
      preview.issues.push({
        code: 'scope_mismatch',
        ticket_id: ticket.id,
        message: `The explicit parent ticket ${ticket.parent} maps to a different board scope.`,
      });
      continue;
    }
    item.parent_id = parent.id;
    proposal.parent_id = parent.id;
  }

  if (preview.issues.length > 0) return finish(preview);
  const merge = previewProgramMerge(program, { version: 1, items, sources, relationships: [] });
  if (!merge.applicable || merge.merged === undefined) {
    preview.issues.push({
      code: 'invalid_union',
      message: 'The proposed union has a conflict or invalid hierarchy; no candidate was produced.',
    });
    return finish(preview);
  }
  preview.applicable = true;
  preview.candidate = merge.merged;
  return finish(preview);
}
