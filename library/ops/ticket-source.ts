/**
 * A bounded optimistic receipt for the files that determine ticket.get output. `ticket.get`
 * joins the selected ticket to every live ticket and to the activity log, so fencing only the
 * requested ticket files would allow its derived fields to mix observations.
 */
import { fail } from '../errors.js';
import { isLogPath } from '../format/events.js';
import { ARCHIVE_DIR, CONFIG_PATH, nameIn, TICKETS_DIR } from '../format/paths.js';
import type { Board } from '../model/board.js';
import type { Storage, StorageEntry } from '../storage/types.js';

export interface TicketSourcePathTag {
  path: string;
  tag: string;
}

/** The exact common source set sampled around ticket detail and Program-link reads. */
export interface TicketSourceSample {
  version: string;
  config_tag: string | null;
  tickets: TicketSourcePathTag[];
  archive: TicketSourcePathTag[];
  activity: TicketSourcePathTag[];
}

function sortedInventory(
  entries: readonly StorageEntry[],
  include: (path: string) => boolean,
): TicketSourcePathTag[] {
  return entries
    .filter(({ path }) => include(path))
    .map(({ path, tag }) => ({ path, tag }))
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
}

function boardInventory(board: Board, include: (path: string) => boolean): TicketSourcePathTag[] {
  return [...board.tags]
    .filter(([path]) => include(path))
    .map(([path, tag]) => ({ path, tag }))
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
}

function sameInventory(
  left: readonly TicketSourcePathTag[],
  right: readonly TicketSourcePathTag[],
) {
  return (
    left.length === right.length &&
    left.every((entry, index) => {
      const other = right[index];
      return other !== undefined && entry.path === other.path && entry.tag === other.tag;
    })
  );
}

/** Sample all ticket-derived source files once, independent of the number of requested IDs. */
export async function sampleTicketSource(storage: Storage): Promise<TicketSourceSample> {
  try {
    const [version, config, tickets, archive, activity] = await Promise.all([
      storage.version(),
      storage.read(CONFIG_PATH),
      storage.list(TICKETS_DIR),
      storage.list(ARCHIVE_DIR),
      storage.list('activity'),
    ]);
    return {
      version,
      config_tag: config?.tag ?? null,
      tickets: sortedInventory(tickets, (path) => nameIn(path, TICKETS_DIR, '.md') !== undefined),
      archive: sortedInventory(archive, (path) => nameIn(path, ARCHIVE_DIR, '.md') !== undefined),
      activity: sortedInventory(activity, isLogPath),
    };
  } catch {
    throw fail(
      'STORAGE_ERROR',
      'The ticket-derived board files could not be verified.',
      'Check board storage access and retry the read.',
    );
  }
}

/** Refuse when the current storage inventory was not the transaction's loaded board. */
export function assertTicketSourceMatchesBoard(sample: TicketSourceSample, board: Board): void {
  const matches =
    sample.version === board.version &&
    sample.config_tag !== null &&
    sample.config_tag === board.tags.get(CONFIG_PATH) &&
    sameInventory(
      sample.tickets,
      boardInventory(board, (path) => nameIn(path, TICKETS_DIR, '.md') !== undefined),
    ) &&
    sameInventory(
      sample.archive,
      boardInventory(board, (path) => nameIn(path, ARCHIVE_DIR, '.md') !== undefined),
    );
  if (matches) return;
  throw fail(
    'CONFLICT',
    'The selected board changed before its ticket details could be read consistently.',
    'Refresh the board and retry the read.',
  );
}

/** Compare the exact activity files used by the transaction's cached history with the fence. */
export function assertTicketHistoryMatches(
  sample: TicketSourceSample,
  usedTags: ReadonlyMap<string, string | null>,
): void {
  const used = [...usedTags]
    .filter((entry): entry is [string, string] => entry[1] !== null)
    .map(([path, tag]) => ({ path, tag }))
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  if (usedTags.size === used.length && sameInventory(sample.activity, used)) return;
  throw fail(
    'CONFLICT',
    'The activity files used for ticket history did not match the verified board files.',
    'Refresh the board and retry the read.',
  );
}

/** A stable digest for cross-operation/chunk comparison without exposing path names or tags. */
export async function ticketSourceReceipt(sample: TicketSourceSample): Promise<string> {
  const canonical = JSON.stringify([
    sample.version,
    sample.config_tag,
    sample.tickets.map(({ path, tag }) => [path, tag]),
    sample.archive.map(({ path, tag }) => [path, tag]),
    sample.activity.map(({ path, tag }) => [path, tag]),
  ]);
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(canonical),
  );
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
  return `sha256:${hex}`;
}

/** Compare the ticket-derived source state at the start and end of an operation. */
export function assertSameTicketSource(first: TicketSourceSample, last: TicketSourceSample): void {
  if (
    first.version === last.version &&
    first.config_tag === last.config_tag &&
    sameInventory(first.tickets, last.tickets) &&
    sameInventory(first.archive, last.archive) &&
    sameInventory(first.activity, last.activity)
  ) {
    return;
  }
  throw fail(
    'CONFLICT',
    'Ticket-derived board files changed while the read was running.',
    'Refresh the board and retry the read.',
  );
}
