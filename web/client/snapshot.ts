/**
 * The static board's client (D12, D-132): it answers the page from a snapshot that
 * `clara export --static` wrote into it, and never from the network. The board comes as it
 * was taken. A filter, a ticket's timeline, the activity log and the board at a past moment
 * are worked out here by the same library code the server runs; everything else the page asks
 * was answered when the snapshot was taken. Nothing here changes anything: the store refuses
 * every change on a read-only board before it reaches a client.
 */
import { isClaraError } from '../../library/errors.js';
import { answerKey, SNAPSHOT_FORMAT, type Snapshot } from '../../library/export/snapshot.js';
import { activityFeed } from '../../library/log/effective.js';
import { boardThen, earlyWarning, momentOf } from '../../library/log/replay.js';
import { normalizeTicketId } from '../../library/model/ids.js';
import type { Ticket } from '../../library/model/types.js';
import { listTickets, type TicketPool } from '../../library/query/tickets.js';
import {
  type Answer,
  type BoardProblem,
  type BoardValue,
  CallError,
  type ClaraClient,
  type TicketDetail,
} from './types.js';

/** The most events `activity.list` gives at once, as on the server. */
const MOST_EVENTS = 1000;

/**
 * Reads the snapshot a page holds. A page whose snapshot is cut short, or was written by a
 * Clara this page cannot read, says so instead of drawing a board it misunderstood.
 */
export function readSnapshot(text: string): { snapshot: Snapshot } | { problem: BoardProblem } {
  let snapshot: Partial<Snapshot> | null;
  try {
    snapshot = JSON.parse(text) as Partial<Snapshot> | null;
  } catch {
    snapshot = null;
  }
  if (snapshot === null || typeof snapshot !== 'object') {
    return {
      problem: {
        code: 'PARSE_ERROR',
        message: 'The snapshot written into this page is not whole.',
        hint: 'Export the board again with `clara export --static`, and publish every file it writes.',
      },
    };
  }
  if (snapshot.format !== SNAPSHOT_FORMAT) {
    return {
      problem: {
        code: 'UNSUPPORTED_VERSION',
        message: 'This snapshot was written by a version of Clara this page cannot read.',
        hint: 'Export the board again with `clara export --static`, which writes a page to match.',
      },
    };
  }
  return { snapshot: snapshot as Snapshot };
}

/** The client for a page whose snapshot cannot be read: it says why, and answers nothing. */
export function unreadableClient(problem: BoardProblem): ClaraClient {
  return {
    async session() {
      return { actor: '', version: '' };
    },
    async call() {
      throw new CallError(problem.code, problem.message, problem.hint, 0);
    },
    follow(follower) {
      follower.problem(problem);
      follower.connection('snapshot');
      return { reconnect() {}, close() {} };
    },
  };
}

/** Refusals from the library, as the server would send them. */
function asCallError(error: unknown): never {
  if (isClaraError(error)) throw new CallError(error.code, error.message, error.hint, 400);
  throw error;
}

export function snapshotClient(snapshot: Snapshot): ClaraClient {
  const board = snapshot.board as BoardValue;
  const version = board.version;
  const key = board.config.key;
  const now = new Date(snapshot.at);

  // Every ticket the snapshot holds whole, live and archived, from the answers to ticket.get.
  const live: Ticket[] = [];
  const archived: Ticket[] = [];
  const byId = new Map<string, Ticket>();
  for (const [asked, answer] of Object.entries(snapshot.answers)) {
    if (!asked.startsWith('ticket.get ') || !('value' in answer)) continue;
    const detail = answer.value as TicketDetail;
    const ticket = detail.ticket as Ticket;
    byId.set(ticket.id, ticket);
    (detail.archived ? archived : live).push(ticket);
  }
  const pool: TicketPool = {
    live,
    archived,
    sprints: board.sprints,
    config: board.config,
    lookup: (id) => byId.get(id),
    now,
  };

  /** What the page can work out from the snapshot, or nothing for a stored answer. */
  function worked(name: string, input: Record<string, unknown>) {
    switch (name) {
      case 'ticket.list':
        return {
          value: listTickets(
            typeof input.query === 'string' ? input.query : '',
            pool,
            input.archived === true,
          ),
        };
      case 'activity.list': {
        const limit = typeof input.limit === 'number' ? input.limit : 50;
        return {
          value: activityFeed(snapshot.events, {
            ticket:
              typeof input.ticket === 'string' ? normalizeTicketId(input.ticket, key) : undefined,
            actor: typeof input.actor === 'string' ? input.actor : undefined,
            limit: Math.min(Math.max(Math.trunc(limit), 1), MOST_EVENTS),
          }),
        };
      }
      case 'board.at': {
        const moment = typeof input.at === 'string' ? momentOf(input.at.trim()) : undefined;
        if (moment === undefined) {
          throw new CallError(
            'INVALID_INPUT',
            'That is not a moment on the board.',
            'Give a date such as 2026-11-12 or a time with a zone such as 2026-11-12T15:00:00Z.',
            400,
          );
        }
        const then = boardThen(snapshot.events, moment, (id) => byId.get(id)?.title);
        const warnings =
          then.early && then.board.first !== null ? [earlyWarning(then.board.first)] : [];
        return { value: then.board, warnings };
      }
      default:
        return undefined;
    }
  }

  return {
    async session() {
      // Nobody is signed in to a snapshot: the store keeps the reader off the board.
      return { actor: '', version: snapshot.clara };
    },
    async call<T>(name: string, input: Record<string, unknown> = {}): Promise<Answer<T>> {
      let found: { value: unknown; warnings?: string[] } | undefined;
      try {
        found = worked(name, input);
      } catch (error) {
        if (error instanceof CallError) throw error;
        asCallError(error);
      }
      if (found === undefined) {
        const stored = snapshot.answers[answerKey(name, input)];
        if (stored === undefined) {
          if (name === 'program.links_for_ticket') {
            const requested = typeof input.id === 'string' ? input.id : '';
            let capturedTicket = false;
            try {
              capturedTicket = byId.has(normalizeTicketId(requested, key));
            } catch {
              capturedTicket = false;
            }
            if (capturedTicket && snapshot.programLinksTruncated?.omitted_tickets) {
              throw new CallError(
                'LIMIT_EXCEEDED',
                'Program links for this ticket were omitted from the static snapshot size budget.',
                `The export omitted ${snapshot.programLinksTruncated.omitted_tickets} per-ticket Program answers; it did not establish whether this ticket has links. Export a smaller ticket set or view the live board.`,
                413,
              );
            }
            throw new CallError(
              'NOT_FOUND',
              'Program links were not included in this older static snapshot.',
              'Export the board again with a current Clara version. This snapshot does not establish whether the ticket has Program links.',
              404,
            );
          }
          throw new CallError(
            'NOT_FOUND',
            'This snapshot of the board does not hold that.',
            'It holds what the board showed when it was exported; the repository has the rest.',
            404,
          );
        }
        if ('error' in stored) {
          const { code, message, hint } = stored.error;
          throw new CallError(code, message, hint, 400);
        }
        found = stored;
      }
      return {
        value: found.value as T,
        version,
        changed: false,
        events: [],
        warnings: found.warnings ?? [],
      };
    },
    follow(follower) {
      follower.board(board);
      follower.connection('snapshot');
      // A snapshot has no stream to open again or to close.
      return { reconnect() {}, close() {} };
    },
  };
}
