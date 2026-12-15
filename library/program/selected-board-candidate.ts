/** Pure join over caller-authorized, independently captured fixture snapshots. No discovery or IO. */
import { archivePath, ticketPath } from '../format/paths.js';
import { isTicketId, isValidKey, normalizeTicketId } from '../model/ids.js';
import { type BoardReplicaCandidate, resolveBoardCandidate } from './board-identity-candidate.js';

export interface CandidateTicketFile {
  path: string;
  read_tag: string | null;
  /** Null means the loaded file could not be parsed. */
  ticket: { id: string; title: string; status: string; assignee?: string } | null;
}
export interface CandidateBoardSnapshot {
  locator: string;
  board_id: string;
  revision: string;
  key: string;
  observed_at: string;
  initial: {
    version: string;
    config_tag: string;
    live: Record<string, string>;
    archive: Record<string, string>;
  };
  final: {
    version: string;
    config_tag: string;
    live: Record<string, string>;
    archive: Record<string, string>;
  };
  live_complete: boolean;
  archive_complete: boolean;
  files: readonly CandidateTicketFile[];
}

function manifest(value: CandidateBoardSnapshot['initial']): string {
  const sorted = (files: Record<string, string>) =>
    Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify([
    value.version,
    value.config_tag,
    sorted(value.live),
    sorted(value.archive),
  ]);
}

/** The caller supplies the authorized registry and snapshots; this function cannot authorize a path. */
export function projectSelectedTicketCandidate(input: {
  registry: readonly BoardReplicaCandidate[];
  allowed: ReadonlySet<string>;
  snapshots: readonly CandidateBoardSnapshot[];
  board_id: string;
  locator?: string;
  ticket_id: string;
}) {
  const resolved = resolveBoardCandidate(
    input.registry,
    input.allowed,
    input.board_id,
    input.locator,
  );
  if (resolved.state !== 'resolved') return resolved;
  const matches = input.snapshots.filter((s) => s.locator === resolved.locator);
  const board = matches[0];
  if (
    matches.length !== 1 ||
    board === undefined ||
    board.board_id !== resolved.board_id ||
    board.revision !== resolved.revision ||
    !isValidKey(board.key)
  )
    return { state: 'unavailable' as const };
  if (!board.live_complete || !board.archive_complete) return { state: 'incomplete' as const };
  if (
    !board.initial.config_tag ||
    board.initial.config_tag !== resolved.config_tag ||
    !board.initial.version ||
    board.revision !== board.initial.version ||
    manifest(board.initial) !== manifest(board.final)
  )
    return { state: 'changed' as const };
  const tagsByPath = new Map([
    ...Object.entries(board.initial.live),
    ...Object.entries(board.initial.archive),
  ]);
  const loaded = new Map<string, CandidateTicketFile>();
  for (const file of board.files) {
    if (loaded.has(file.path) || !file.read_tag || tagsByPath.get(file.path) !== file.read_tag)
      return { state: 'unavailable' as const };
    loaded.set(file.path, file);
  }
  for (const [directory, entries] of [
    ['tickets', board.initial.live],
    ['archive', board.initial.archive],
  ] as const) {
    for (const path of Object.keys(entries)) {
      const id = path.slice(directory.length + 1, -3);
      if (
        !isTicketId(id) ||
        !id.startsWith(`${board.key}-`) ||
        path !== `${directory}/${id}.md` ||
        !loaded.has(path)
      )
        return { state: 'unavailable' as const };
    }
  }
  if (loaded.size !== tagsByPath.size) return { state: 'unavailable' as const };
  let id: string;
  try {
    id = normalizeTicketId(input.ticket_id, board.key);
  } catch {
    return { state: 'invalid_ticket_id' as const };
  }
  const live = ticketPath(id);
  const archive = archivePath(id);
  const tags = [board.initial.live[live], board.initial.archive[archive]];
  if (tags[0] !== undefined && tags[1] !== undefined) return { state: 'ambiguous_ticket' as const };
  const path = tags[0] !== undefined ? live : tags[1] !== undefined ? archive : null;
  if (path === null) {
    if (
      board.files.some(
        (file) => file.ticket === null || file.ticket.id !== file.path.split('/')[1]?.slice(0, -3),
      )
    )
      return { state: 'unavailable' as const };
    return { state: 'missing' as const, ticket_id: id };
  }
  const tag = path === live ? tags[0] : tags[1];
  const files = board.files.filter((file) => file.path === path);
  const file = files[0];
  if (files.length !== 1 || file === undefined || !tag || file.read_tag !== tag)
    return { state: 'unavailable' as const };
  if (file.ticket === null || file.ticket.id !== id) return { state: 'parse_error' as const };
  return {
    state: 'resolved' as const,
    board_id: resolved.board_id,
    locator: resolved.locator,
    revision: resolved.revision,
    config_tag: board.initial.config_tag,
    board_version: board.initial.version,
    observed_at: board.observed_at,
    ticket_id: id,
    archived: path === archive,
    ticket_tag: tag,
    ticket: {
      id: file.ticket.id,
      title: file.ticket.title,
      status: file.ticket.status,
      ...(file.ticket.assignee === undefined ? {} : { assignee: file.ticket.assignee }),
    },
  };
}
