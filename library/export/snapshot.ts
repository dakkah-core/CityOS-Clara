/**
 * The static board's snapshot (D12, D-132): the board at one moment, with everything the web
 * app asks of it already answered. `clara export --static` takes one and writes it into the
 * page; the page answers from it instead of from a server.
 *
 * Three kinds of answer live here. The board itself and the whole activity log are kept as
 * they are. The readings a page cannot work out on its own, such as a ticket's text and
 * commits, the insights and the forecasts, are asked once each, now, through the same
 * operations the server runs. What the page can work out, it does, with the same code: the
 * query engine for a filter, the replayer for a past moment, the feed for the activity log
 * (`library/query/tickets.ts`, `library/log/replay.ts`, `library/log/effective.ts`).
 *
 * This module holds no schema and reads no files, so the page can import `answerKey`.
 */
import { isClaraError } from '../errors.js';
import type { Event } from '../model/types.js';
import { PROGRAM_LINKS_FOR_TICKETS_MIN_BYTES } from '../program/limits.js';

/** The id of the element that holds the snapshot; the page looks for it to know it is static. */
export const SNAPSHOT_ELEMENT = 'clara-snapshot';

/** Bumped when a snapshot changes in a way an older page could not read. */
export const SNAPSHOT_FORMAT = 1;

/** The windows the insights view offers, in days: each is asked for once (D-132). */
export const INSIGHT_WINDOWS = [14, 28, 90] as const;

/** The space static snapshots may spend on all ticket-specific Program summaries together. */
export const PROGRAM_LINK_SNAPSHOT_BYTE_LIMIT = 2_000_000;
const PROGRAM_LINK_BATCH_SIZE = 200;
const TICKET_DETAIL_BATCH_SIZE = 200;
const TICKET_DETAIL_BATCH_BYTES = 2_000_000;
const PROGRAM_LINK_LIMIT_ERROR: SnapshotAnswer = {
  error: {
    code: 'LIMIT_EXCEEDED',
    message: 'Program links could not be included within this static snapshot size budget.',
    hint: 'The snapshot did not establish whether these tickets have Program links. Export a smaller ticket set or view the live board.',
  },
};
const PROGRAM_LINK_TRUNCATION_RESERVE_BYTES = new TextEncoder().encode(
  JSON.stringify({
    programLinksTruncated: {
      code: 'LIMIT_EXCEEDED',
      omitted_tickets: Number.MAX_SAFE_INTEGER,
    },
  }),
).byteLength;

/** What one operation answered: its value, or the refusal a person would have seen. */
export type SnapshotAnswer =
  | { value: unknown }
  | { error: { code: string; message: string; hint: string } };

export interface Snapshot {
  format: typeof SNAPSHOT_FORMAT;
  /** When it was taken, as an ISO timestamp. */
  at: string;
  /** The commit the repository was at, when it is a git repository. */
  commit?: string;
  /** The version of Clara that took it. */
  clara: string;
  /** What `board.get` answered. */
  board: unknown;
  /** The whole activity log, oldest first, undone events and all. */
  events: Event[];
  /** By `answerKey`. */
  answers: Record<string, SnapshotAnswer>;
  /** Program answers omitted when even per-ticket limit refusals could not fit the answer budget. */
  programLinksTruncated?: { code: 'LIMIT_EXCEEDED'; omitted_tickets: number };
}

/**
 * The key an answer is kept under: the operation's name and its input as JSON, with the
 * input's keys in order and anything undefined left out, so the page and the export write
 * the same key for the same question however its object was built.
 */
export function answerKey(name: string, input: Readonly<Record<string, unknown>> = {}): string {
  const keys = Object.keys(input)
    .filter((key) => input[key] !== undefined)
    .sort();
  return `${name} ${JSON.stringify(input, keys)}`;
}

/** Asks one read-only operation by name, as the person exporting. */
export type Ask = (name: string, input: Record<string, unknown>) => Promise<unknown>;

/** The questions the page asks that only the operations can answer, in a fixed order. */
async function questions(
  ask: Ask,
  board: BoardShape,
): Promise<{
  ticketQuestions: [string, Record<string, unknown>][];
  programTicketIds: string[];
  remainingQuestions: [string, Record<string, unknown>][];
}> {
  const ticketQuestions: [string, Record<string, unknown>][] = [];
  const remainingQuestions: [string, Record<string, unknown>][] = [];
  // Every ticket a page can open: the live ones, and the archived ones the log links to.
  const every = (await ask('ticket.list', { query: '', archived: true })) as {
    tickets: { id: string }[];
  };
  for (const { id } of every.tickets) {
    ticketQuestions.push(['ticket.get', { id }]);
  }
  for (const days of INSIGHT_WINDOWS) {
    remainingQuestions.push(['insights.flow', { days }]);
    remainingQuestions.push(['insights.forecast', { history_days: days }]);
    remainingQuestions.push(['insights.scorecard', { since: `${days}d` }]);
    remainingQuestions.push(['insights.work', { days }]);
  }
  for (const { id } of board.sprints) {
    remainingQuestions.push(['sprint.burndown', { id }]);
    remainingQuestions.push(['insights.forecast', { sprint: id }]);
  }
  for (const { id, type } of board.tickets) {
    if (type === 'epic') remainingQuestions.push(['insights.forecast', { query: `epic:${id}` }]);
  }
  return {
    ticketQuestions,
    programTicketIds: every.tickets.map(({ id }) => id),
    remainingQuestions,
  };
}

/** The parts of `board.get`'s answer the snapshot reads. */
interface BoardShape {
  version: string;
  config: { key: string };
  tickets: { id: string; type: string }[];
  sprints: { id: string }[];
}

/** Asks, and keeps a refusal as the answer: the page shows it where the reading would be. */
async function answer(ask: Ask, name: string, input: Record<string, unknown>) {
  try {
    return { value: await ask(name, input) };
  } catch (error) {
    if (!isClaraError(error)) throw error;
    return { error: { code: error.code, message: error.message, hint: error.hint } };
  }
}

/**
 * Takes a snapshot of the board: asks every question the page will ask that it cannot answer
 * itself, one at a time. Read operations are separate observations; ticket and Program batches
 * must agree with each other and the initial board projection or their successful rows are refused.
 */
export async function takeSnapshot(
  ask: Ask,
  parts: { at: string; commit?: string | undefined; clara: string; events: readonly Event[] },
): Promise<Snapshot> {
  const board = (await ask('board.get', {})) as BoardShape;
  const answers: Record<string, SnapshotAnswer> = {};
  const programAnswerKeys: string[] = [];
  const ticketAnswerKeys: string[] = [];
  const ticketSourceReceipts = new Set<string>();
  let ticketReadCommonFailure = false;
  let programReadCommonFailure = false;
  let programAnswerBytes = 0;
  let programBudgetReached = false;
  let omittedProgramAnswers = 0;
  let programBatchRefusal: SnapshotAnswer | undefined;
  const keep = async (name: string, input: Record<string, unknown>) => {
    const key = answerKey(name, input);
    answers[key] ??= await answer(ask, name, input);
    return answers[key];
  };
  const plan = await questions(ask, board);
  ticketAnswerKeys.push(
    ...plan.ticketQuestions.map(([, { id }]) => answerKey('ticket.get', { id })),
  );
  const addTicketBatchError = (ids: readonly string[], refusal: SnapshotAnswer) => {
    for (const id of ids) answers[answerKey('ticket.get', { id })] = refusal;
  };
  const readTicketDetails = async (ids: readonly string[]): Promise<void> => {
    if (ids.length === 0) return;
    const batch = await answer(ask, 'ticket.get_many', {
      ticket_ids: [...ids],
      max_bytes: TICKET_DETAIL_BATCH_BYTES,
    });
    if (!('value' in batch)) {
      if (batch.error.code === 'CONFLICT' || batch.error.code === 'STORAGE_ERROR') {
        ticketReadCommonFailure = true;
      }
      addTicketBatchError(ids, batch);
      return;
    }
    const response = batch.value as {
      board_key?: unknown;
      board_version?: unknown;
      ticket_source_receipt?: unknown;
      entries?: Array<
        | { ticket_id: string; value: unknown }
        | { ticket_id: string; error: { code: string; message: string; hint: string } }
      >;
    };
    if (response.board_key !== board.config.key || response.board_version !== board.version) {
      ticketReadCommonFailure = true;
      addTicketBatchError(ids, {
        error: {
          code: 'CONFLICT',
          message: 'The selected board changed after its static snapshot projection was read.',
          hint: 'No ticket details or Program links from this export are shown together. Export the board again.',
        },
      });
      return;
    }
    const entries = response.entries ?? [];
    const overBudget =
      entries.length === ids.length &&
      entries.every((entry) => 'error' in entry && entry.error.code === 'LIMIT_EXCEEDED');
    if (overBudget && ids.length > 1) {
      const middle = Math.floor(ids.length / 2);
      await readTicketDetails(ids.slice(0, middle));
      await readTicketDetails(ids.slice(middle));
      return;
    }
    if (
      entries.length !== ids.length ||
      entries.some((entry, index) => entry.ticket_id !== ids[index])
    ) {
      const refusal: SnapshotAnswer = {
        error: {
          code: 'STORAGE_ERROR',
          message: 'The ticket-detail batch omitted or reordered a requested ticket answer.',
          hint: 'Export the board again; this snapshot does not establish all ticket details.',
        },
      };
      ticketReadCommonFailure = true;
      addTicketBatchError(ids, refusal);
      return;
    }
    if (typeof response.ticket_source_receipt === 'string') {
      ticketSourceReceipts.add(response.ticket_source_receipt);
    } else {
      ticketReadCommonFailure = true;
      addTicketBatchError(ids, {
        error: {
          code: 'STORAGE_ERROR',
          message: 'The ticket-detail batch did not include its source receipt.',
          hint: 'Export the board again; this snapshot does not establish the ticket source state.',
        },
      });
      return;
    }
    for (const entry of entries) {
      const key = answerKey('ticket.get', { id: entry.ticket_id });
      answers[key] =
        'value' in entry
          ? { value: entry.value }
          : {
              error: {
                code: entry.error.code,
                message: entry.error.message,
                hint: entry.error.hint,
              },
            };
    }
  };
  for (let start = 0; start < plan.ticketQuestions.length; start += TICKET_DETAIL_BATCH_SIZE) {
    const questions = plan.ticketQuestions.slice(start, start + TICKET_DETAIL_BATCH_SIZE);
    await readTicketDetails(questions.map(([, input]) => input.id as string));
  }

  const addProgramAnswer = (id: string, result: SnapshotAnswer | undefined) => {
    const key = answerKey('program.links_for_ticket', { id });
    const size =
      result === undefined
        ? 0
        : new TextEncoder().encode(JSON.stringify({ [key]: result })).byteLength;
    const budget = PROGRAM_LINK_SNAPSHOT_BYTE_LIMIT - PROGRAM_LINK_TRUNCATION_RESERVE_BYTES;
    if (programBudgetReached || result === undefined || programAnswerBytes + size > budget) {
      programBudgetReached = true;
      const refusalSize = new TextEncoder().encode(
        JSON.stringify({ [key]: PROGRAM_LINK_LIMIT_ERROR }),
      ).byteLength;
      if (programAnswerBytes + refusalSize <= budget) {
        answers[key] = PROGRAM_LINK_LIMIT_ERROR;
        programAnswerBytes += refusalSize;
      } else {
        omittedProgramAnswers += 1;
      }
    } else {
      answers[key] = result;
      programAnswerBytes += size;
    }
    programAnswerKeys.push(key);
    if (result !== undefined && 'error' in result && result.error.code === 'LIMIT_EXCEEDED') {
      programBudgetReached = true;
    }
  };

  const programBatchRevisions = new Set<string>();
  const programSourceReceipts = new Set<string>();
  for (let start = 0; start < plan.programTicketIds.length; start += PROGRAM_LINK_BATCH_SIZE) {
    const ids = plan.programTicketIds.slice(start, start + PROGRAM_LINK_BATCH_SIZE);
    if (ids.length === 0) continue;
    const budget =
      PROGRAM_LINK_SNAPSHOT_BYTE_LIMIT - PROGRAM_LINK_TRUNCATION_RESERVE_BYTES - programAnswerBytes;
    if (programBatchRefusal !== undefined) {
      for (const id of ids) addProgramAnswer(id, programBatchRefusal);
      continue;
    }
    if (programBudgetReached || budget < PROGRAM_LINKS_FOR_TICKETS_MIN_BYTES) {
      for (const id of ids) addProgramAnswer(id, undefined);
      continue;
    }
    const batch = await answer(ask, 'program.links_for_tickets', {
      ticket_ids: ids,
      max_bytes: Math.min(budget, 2_000_000),
    });
    if (!('value' in batch)) {
      programBatchRefusal = batch;
      if (batch.error.code === 'CONFLICT' || batch.error.code === 'STORAGE_ERROR') {
        programReadCommonFailure = true;
      }
      for (const id of ids) addProgramAnswer(id, batch);
      continue;
    }
    const response = batch.value as {
      board_key?: unknown;
      board_version?: unknown;
      config_file_tag?: unknown;
      ticket_source_receipt?: unknown;
      portfolio_file_tag?: unknown;
      entries?: Array<{
        ticket_id: string;
        answer:
          | { kind: 'value'; value: unknown }
          | { kind: 'error'; error: { code: string; message: string; hint: string } };
      }>;
    };
    if (response.board_key !== board.config.key || response.board_version !== board.version) {
      const refusal: SnapshotAnswer = {
        error: {
          code: 'CONFLICT',
          message: 'The selected board changed after its static snapshot projection was read.',
          hint: 'No ticket details or Program links from this export are shown together. Export the board again.',
        },
      };
      programBatchRefusal = refusal;
      programReadCommonFailure = true;
      for (const id of ids) addProgramAnswer(id, refusal);
      continue;
    }
    if (typeof response.ticket_source_receipt !== 'string') {
      const refusal: SnapshotAnswer = {
        error: {
          code: 'STORAGE_ERROR',
          message: 'The Program-link batch did not include its ticket-source receipt.',
          hint: 'Export the board again; this snapshot does not establish a shared ticket source state.',
        },
      };
      programBatchRefusal = refusal;
      programReadCommonFailure = true;
      for (const id of ids) addProgramAnswer(id, refusal);
      continue;
    }
    programSourceReceipts.add(response.ticket_source_receipt);
    programBatchRevisions.add(
      JSON.stringify([
        response.board_key,
        response.board_version,
        response.config_file_tag,
        response.ticket_source_receipt,
        response.portfolio_file_tag,
      ]),
    );
    const byTicket = new Map((response.entries ?? []).map((entry) => [entry.ticket_id, entry]));
    for (let index = 0; index < ids.length; index += 1) {
      const id = ids[index];
      if (id === undefined) continue;
      const entry = byTicket.get(id);
      if (entry === undefined) {
        addProgramAnswer(id, {
          error: {
            code: 'STORAGE_ERROR',
            message: 'The Program-link batch omitted a requested ticket answer.',
            hint: 'Export the board again; this snapshot does not establish whether the ticket has Program links.',
          },
        });
      } else if (entry.answer.kind === 'value') {
        addProgramAnswer(id, { value: entry.answer.value });
      } else {
        addProgramAnswer(id, { error: entry.answer.error });
      }
    }
  }
  for (const [name, input] of plan.remainingQuestions) await keep(name, input);
  const successfulProgramKeys = programAnswerKeys.filter((key) => {
    const answer = answers[key];
    return answer !== undefined && 'value' in answer;
  });
  const programRevisions = new Set(
    successfulProgramKeys.map((key) => {
      const value = answers[key];
      if (value === undefined || !('value' in value)) return '';
      const projection = value.value as {
        board_key?: unknown;
        board_version?: unknown;
        portfolio_file_tag?: unknown;
      };
      return JSON.stringify([
        projection.board_key,
        projection.board_version,
        projection.portfolio_file_tag,
      ]);
    }),
  );
  const programObservationMismatch = programRevisions.size > 1 || programBatchRevisions.size > 1;
  if (programObservationMismatch) {
    for (const key of successfulProgramKeys) {
      answers[key] = {
        error: {
          code: 'CONFLICT',
          message: 'Program links changed while the static snapshot was being taken.',
          hint: 'No Program link answers from this export are shown together. Export the board again.',
        },
      };
    }
  }
  const ticketSourceRevisions = new Set([...ticketSourceReceipts, ...programSourceReceipts]);
  if (
    ticketReadCommonFailure ||
    programReadCommonFailure ||
    ticketSourceRevisions.size > 1 ||
    programObservationMismatch
  ) {
    const conflict: SnapshotAnswer = {
      error: {
        code: 'CONFLICT',
        message: 'Ticket-derived details changed while the static snapshot was being taken.',
        hint: 'No ticket details and Program links from this export are shown together. Export the board again.',
      },
    };
    for (const key of ticketAnswerKeys) {
      const current = answers[key];
      if (current !== undefined && 'value' in current) answers[key] = conflict;
    }
    for (const key of programAnswerKeys) {
      const current = answers[key];
      if (current !== undefined && 'value' in current) answers[key] = conflict;
    }
  }
  // The docs: each list, then everything on it.
  const notes = await keep('knowledge.list', {});
  if ('value' in notes) {
    for (const { kind, name } of (notes.value as { notes: { kind: string; name: string }[] })
      .notes) {
      await keep('knowledge.get', { kind, name });
    }
  }
  const pages = await keep('knowledge.pages', {});
  if ('value' in pages) {
    for (const { name } of (pages.value as { pages: { name: string }[] }).pages) {
      await keep('knowledge.page', { name });
    }
  }
  return {
    format: SNAPSHOT_FORMAT,
    at: parts.at,
    ...(parts.commit !== undefined && { commit: parts.commit }),
    clara: parts.clara,
    board,
    events: [...parts.events],
    answers,
    ...(omittedProgramAnswers > 0 && {
      programLinksTruncated: {
        code: 'LIMIT_EXCEEDED',
        omitted_tickets: omittedProgramAnswers,
      },
    }),
  };
}
