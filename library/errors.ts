/**
 * Errors teach (C4.6). Every error Clara raises has a stable code, a message that says
 * what happened, and a hint that says what to do next. Agents read the hint and act on it.
 */

/** How a caller should treat the error. Maps to CLI exit codes 2, 3 and 1. */
export type ErrorKind = 'usage' | 'refused' | 'error';

/**
 * Every code Clara can raise, with a one-line meaning. The reference docs are generated from
 * this, so a code is added with the code that raises it, never before (a test checks).
 */
export const ERROR_CODES = {
  // usage: the request itself is malformed
  INVALID_INPUT: 'An argument is missing or has the wrong shape.',
  INVALID_ID: 'The id is not a ticket, sprint or release id.',
  INVALID_PATH: 'A file path is unsafe or outside the board.',
  INVALID_QUERY: 'The query could not be parsed.',
  LIMIT_EXCEEDED: 'A bounded result could not fit within the requested size limit.',
  UNKNOWN_COMMAND: 'No such command or operation.',
  // refused: a rule of the board said no
  CLAIM_HELD: 'Someone else holds the ticket.',
  CLAIM_DEPENDENCY: 'A dependency of the ticket is not done.',
  CLAIM_WIP_LIMIT: 'The work-in-progress limit is reached.',
  CLAIM_BACKLOG: 'Agents cannot claim a ticket that is still in the backlog.',
  CLAIM_EPIC: 'Epics cannot be claimed.',
  CLAIM_STATUS: 'The ticket is not in a state that can be claimed.',
  MOVE_NOT_ALLOWED: 'Agents may not make this move.',
  NOT_HOLDER: 'Only the holder of the ticket may do this.',
  PERSON_ONLY: 'Only a person may do this.',
  AGENT_ONLY: 'Only an agent may do this.',
  APPROVE_SELF: 'An author cannot approve its own work.',
  APPROVE_MODE: 'The review mode does not allow this approval.',
  APPROVE_STATUS: 'Only a ticket in review can be approved or sent back.',
  COMPLETE_UNVERIFIED: 'The checks have not passed for the current commit.',
  COMPLETE_STATUS: 'Only a ticket in progress can be completed.',
  BLOCK_STATUS: 'Only a ticket in progress can be blocked.',
  ANSWER_STATUS: 'Only a blocked ticket can be answered.',
  DEPENDENCY_CYCLE: 'The dependency would create a loop.',
  HIERARCHY_CYCLE: 'The epic or parent link would create a loop.',
  SPRINT_ACTIVE_EXISTS: 'Another sprint is already active.',
  SPRINT_STATUS: 'The sprint is not in a state that allows this.',
  WIP_LIMIT: 'The work-in-progress limit is reached.',
  UNDO_EMPTY: 'There is nothing to undo.',
  UNDO_CHANGED: 'The files changed after the operation, so it cannot be undone safely.',
  NOT_TRUSTED: 'The commands in this repo have not been trusted on this machine.',
  NO_ROUTE: 'No agent is assigned to the ticket, and no routing rule matches it.',
  OTHER_RUNTIME: "The ticket's agent runs somewhere else: in GitHub Actions, or on a machine.",
  RUN_ACTIVE: 'The ticket has a run going on this machine already.',
  DAILY_LIMIT: "Agents have spent the day's ceiling on this machine.",
  UNCOMMITTED_CHANGES: 'The checkout has changes that are not committed, so no commit matches it.',
  UNSAFE_EDIT: 'A file Clara shares with another tool is not in a shape it can change safely.',
  STALE_EDIT: 'The text changed since the edit began, so saving would lose that change.',
  LAND_BLOCKED: 'The approved work cannot be landed as the board says, as things stand.',
  CONFIRM_NEEDED: 'This discards work, so it needs a yes first.',
  NOTE_STATUS: 'Only a draft playbook or decision can be rejected.',
  PLAN_STATUS: 'The plan has been applied or discarded already.',
  PLAN_PROBLEMS: 'The plan cannot be applied as it stands.',
  // error: something is missing or broken
  NO_BOARD: 'There is no Clara board here.',
  BOARD_EXISTS: 'A Clara board already exists here.',
  NOT_FOUND: 'No such ticket, sprint, agent or file.',
  NO_RUN: 'No run on this machine matches, or the one that does has ended.',
  NO_ASK: 'No question from a run on this machine is waiting for that answer.',
  NO_PLAN: 'No plan on this machine matches.',
  NO_CHANGES: 'The ticket has no branch whose changes can be read here.',
  ALREADY_EXISTS: 'It already exists.',
  PARSE_ERROR: 'A file in the board could not be read.',
  UNSUPPORTED_VERSION: 'The board was written by a newer version of Clara.',
  MIGRATION_NEEDED: 'The board uses an older format and must be migrated first.',
  CONFLICT: 'The board changed while the operation was running.',
  LOCKED: 'Another Clara process is writing to the board.',
  STORAGE_ERROR: 'The storage layer failed.',
  NOT_SIGNED_IN: 'Nobody is signed in, or the sign-in has expired.',
  NO_ACCESS: 'The signed-in account cannot reach the board.',
  RATE_LIMITED: 'GitHub asked Clara to wait before asking again.',
  GIT_ERROR: 'A git command failed.',
  GITHUB_ERROR: "GitHub's API refused the request or did not answer.",
  WEBHOOK_ERROR: 'The webhook refused the message or did not answer.',
  ROUTER_FAILED: "The board's router command failed or gave an answer Clara cannot read.",
  AGENT_UNAVAILABLE: 'The agent could not be started on this machine.',
  LAND_FAILED: 'The work was approved, but landing it failed part way.',
  DEMO_STUCK: 'The demo did not finish in time.',
  INTERNAL: 'Clara hit a bug.',
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

/** A full record on purpose: adding a code without choosing its kind does not compile. */
const KIND_BY_CODE: Record<ErrorCode, ErrorKind> = {
  INVALID_INPUT: 'usage',
  INVALID_ID: 'usage',
  INVALID_PATH: 'usage',
  INVALID_QUERY: 'usage',
  UNKNOWN_COMMAND: 'usage',
  LIMIT_EXCEEDED: 'error',
  CLAIM_HELD: 'refused',
  CLAIM_DEPENDENCY: 'refused',
  CLAIM_WIP_LIMIT: 'refused',
  CLAIM_BACKLOG: 'refused',
  CLAIM_EPIC: 'refused',
  CLAIM_STATUS: 'refused',
  MOVE_NOT_ALLOWED: 'refused',
  NOT_HOLDER: 'refused',
  PERSON_ONLY: 'refused',
  AGENT_ONLY: 'refused',
  APPROVE_SELF: 'refused',
  APPROVE_MODE: 'refused',
  APPROVE_STATUS: 'refused',
  COMPLETE_UNVERIFIED: 'refused',
  COMPLETE_STATUS: 'refused',
  BLOCK_STATUS: 'refused',
  ANSWER_STATUS: 'refused',
  DEPENDENCY_CYCLE: 'refused',
  HIERARCHY_CYCLE: 'refused',
  SPRINT_ACTIVE_EXISTS: 'refused',
  SPRINT_STATUS: 'refused',
  WIP_LIMIT: 'refused',
  UNDO_EMPTY: 'refused',
  UNDO_CHANGED: 'refused',
  NOT_TRUSTED: 'refused',
  NO_ROUTE: 'refused',
  OTHER_RUNTIME: 'refused',
  RUN_ACTIVE: 'refused',
  DAILY_LIMIT: 'refused',
  UNCOMMITTED_CHANGES: 'refused',
  UNSAFE_EDIT: 'refused',
  STALE_EDIT: 'refused',
  LAND_BLOCKED: 'refused',
  CONFIRM_NEEDED: 'refused',
  NOTE_STATUS: 'refused',
  PLAN_STATUS: 'refused',
  PLAN_PROBLEMS: 'refused',
  NO_BOARD: 'error',
  BOARD_EXISTS: 'error',
  NOT_FOUND: 'error',
  NO_RUN: 'error',
  NO_ASK: 'error',
  NO_PLAN: 'error',
  NO_CHANGES: 'error',
  ALREADY_EXISTS: 'error',
  PARSE_ERROR: 'error',
  UNSUPPORTED_VERSION: 'error',
  MIGRATION_NEEDED: 'error',
  CONFLICT: 'error',
  LOCKED: 'error',
  STORAGE_ERROR: 'error',
  NOT_SIGNED_IN: 'error',
  NO_ACCESS: 'error',
  RATE_LIMITED: 'error',
  GIT_ERROR: 'error',
  GITHUB_ERROR: 'error',
  WEBHOOK_ERROR: 'error',
  ROUTER_FAILED: 'error',
  AGENT_UNAVAILABLE: 'error',
  LAND_FAILED: 'error',
  DEMO_STUCK: 'error',
  INTERNAL: 'error',
};

/** The kind of a code: bad usage, a refusal by a rule of the board, or a failure. */
export function kindOf(code: ErrorCode): ErrorKind {
  return KIND_BY_CODE[code];
}

export interface ErrorJson {
  code: ErrorCode;
  kind: ErrorKind;
  message: string;
  hint: string;
  details?: Record<string, unknown>;
}

export class ClaraError extends Error {
  readonly code: ErrorCode;
  readonly kind: ErrorKind;
  readonly hint: string;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, hint: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ClaraError';
    this.code = code;
    this.kind = kindOf(code);
    this.hint = hint;
    if (details !== undefined) this.details = details;
  }

  /** CLI exit code: 2 bad usage, 3 refused by a rule, 1 anything else. */
  get exitCode(): 1 | 2 | 3 {
    return this.kind === 'usage' ? 2 : this.kind === 'refused' ? 3 : 1;
  }

  toJSON(): ErrorJson {
    const json: ErrorJson = {
      code: this.code,
      kind: this.kind,
      message: this.message,
      hint: this.hint,
    };
    if (this.details !== undefined) json.details = this.details;
    return json;
  }

  /** One block of text for people and agents: what happened, then what to do. */
  toText(): string {
    return this.hint ? `${this.message}\n${this.hint}` : this.message;
  }
}

export function fail(
  code: ErrorCode,
  message: string,
  hint: string,
  details?: Record<string, unknown>,
): ClaraError {
  return new ClaraError(code, message, hint, details);
}

export function isClaraError(value: unknown): value is ClaraError {
  return value instanceof ClaraError;
}

/** Turn anything thrown into a ClaraError, so no door ever shows a stack trace. */
export function toClaraError(value: unknown): ClaraError {
  if (isClaraError(value)) return value;
  const message = value instanceof Error ? value.message : String(value);
  return new ClaraError(
    'INTERNAL',
    `Clara hit a bug: ${message}`,
    'Run `clara doctor`. If it reports nothing, please open an issue with the command you ran.',
  );
}

/**
 * Edit distance, used for "did you mean" on ids, commands and field values: the fewest
 * insertions, deletions, substitutions and swaps of two neighbouring characters that turn
 * `a` into `b` (optimal string alignment). A swap counts as one edit because it is the
 * most common slip on a keyboard: `mvoe` is one edit from `move`, not two.
 */
export function distance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  // Three rows of the classic table: the one before last is needed for swaps. Every index
  // below is in range by construction.
  let older = new Uint32Array(b.length + 1);
  let prev = Uint32Array.from({ length: b.length + 1 }, (_, i) => i);
  let row = new Uint32Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let best = Math.min(
        (prev[j] as number) + 1,
        (row[j - 1] as number) + 1,
        (prev[j - 1] as number) + cost,
      );
      if (
        i > 1 &&
        j > 1 &&
        a.charCodeAt(i - 1) === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === b.charCodeAt(j - 1)
      ) {
        best = Math.min(best, (older[j - 2] as number) + 1);
      }
      row[j] = best;
    }
    [older, prev, row] = [prev, row, older];
  }
  return prev[b.length] as number;
}

/**
 * The closest candidate to `input`, if one is near enough to be a plausible typo. An exact
 * match (ignoring case) wins, then a candidate that the input is the start of or that starts
 * the input, then the smallest edit distance. Ties go to the nearer length, then the earlier
 * candidate.
 */
export function closest(input: string, candidates: Iterable<string>): string | undefined {
  const needle = input.toLowerCase();
  if (needle === '') return undefined;
  const limit = Math.max(1, Math.floor(needle.length / 3));
  let best: string | undefined;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestGap = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const hay = candidate.toLowerCase();
    if (hay === '') continue;
    if (hay === needle) return candidate;
    // Typing the start of a name is a strong hint, and so is a name with a letter too many,
    // but not over a two-letter alias: "lsit" begins with "ls", yet it is "list" swapped.
    const prefix = hay.startsWith(needle) || (hay.length >= 3 && needle.startsWith(hay));
    const score = prefix ? 0.5 : distance(needle, hay);
    const gap = Math.abs(hay.length - needle.length);
    if (score < bestScore || (score === bestScore && gap < bestGap)) {
      bestScore = score;
      bestGap = gap;
      best = candidate;
    }
  }
  return bestScore <= limit ? best : undefined;
}
