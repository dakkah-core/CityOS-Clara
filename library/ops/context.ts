/**
 * What an agent reads before it starts: the idea, and a ticket's context pack (D10). The
 * pack is assembled from the board alone, by explicit links, the epic, labels, the files work
 * touched and the activity log, within a size budget measured in characters. No embeddings
 * and no model call.
 */
import { z } from 'zod';
import { relevantNotes } from '../context/notes.js';
import { readProgramTicketContext } from '../context/program.js';
import { fail } from '../errors.js';
import {
  CRITERIA_TITLE,
  getSection,
  HANDOFF_TITLE,
  parseCriteria,
  preamble,
  setSection,
} from '../format/body.js';
import { CONFIG_PATH, CONVENTIONS_PATH, IDEA_PATH } from '../format/paths.js';
import { concerns, effectiveEvents, movedCreations } from '../log/log.js';
import { branchChangesSchema, DIFF_CHARS } from '../model/changes.js';
import { landingBranch, landingChanges } from '../model/landing.js';
import type { Event, Ticket } from '../model/types.js';
import { NOTE_KINDS } from '../model/types.js';
import { isBranchName } from '../model/values.js';
import { unmetDependencies } from '../rules/deps.js';
import { judgeRun } from '../rules/review.js';
import { brainFor } from './brain.js';
import { idIn, ticketOut } from './common.js';
import { defineOperation } from './define.js';
import { readNotes } from './knowledge.js';
import type { Transaction } from './tx.js';

const PEOPLE_AND_AGENTS = ['person', 'agent'] as const;
const EVERY_DOOR = ['cli', 'mcp', 'rest', 'sdk'] as const;

// -----------------------------------------------------------------------------------------
// The idea
// -----------------------------------------------------------------------------------------

export const ideaGet = defineOperation({
  name: 'idea.get',
  title: 'Read the idea',
  description:
    'The text of `idea.md`: what the project is for, in the words of the people who own it. Empty when nobody has written it yet.',
  input: z.strictObject({}),
  output: z.object({ text: z.string(), exists: z.boolean() }),
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: true,
  async run(tx) {
    const file = await tx.storage.read(IDEA_PATH);
    return { text: file?.content ?? '', exists: file !== null };
  },
});

/** The longest idea a person can save: about 25,000 words. */
export const IDEA_LIMIT = 200_000;

export const ideaUpdate = defineOperation({
  name: 'idea.update',
  title: 'Write the idea',
  description:
    'Replaces the text of `idea.md`. With `base`, the text the edit started from, it refuses when someone else has changed the idea since, so neither change is lost. Saving the same text changes nothing.',
  input: z.strictObject({
    text: z
      .string()
      .max(IDEA_LIMIT, `must be at most ${IDEA_LIMIT} characters`)
      .describe('The whole new text of the idea, in Markdown.'),
    base: z
      .string()
      .max(IDEA_LIMIT)
      .optional()
      .describe(
        'The text the edit started from. When the idea is no longer this, nothing is saved.',
      ),
  }),
  output: z.object({ text: z.string(), exists: z.boolean(), changed: z.boolean() }),
  callers: PEOPLE_AND_AGENTS,
  // Agents read the idea and propose plans from it; the idea is the people's to write.
  doors: ['cli', 'rest', 'sdk'],
  readOnly: false,
  async run(tx, input) {
    const file = await tx.storage.read(IDEA_PATH);
    const current = file?.content ?? '';
    if (input.base !== undefined && input.base !== current) {
      throw fail(
        'STALE_EDIT',
        'The idea has changed since you started editing it.',
        'Copy your text, load the idea again, and make your change on top of the new version.',
      );
    }
    const text = input.text.endsWith('\n') || input.text === '' ? input.text : `${input.text}\n`;
    if (file !== null && text === current) return { text: current, exists: true, changed: false };
    tx.writeFile(IDEA_PATH, text, file?.tag ?? null);
    tx.emit('doc_saved', { data: { path: IDEA_PATH } });
    return { text, exists: true, changed: true };
  },
});

// -----------------------------------------------------------------------------------------
// The context pack
// -----------------------------------------------------------------------------------------

/** Characters, about four to a token. Enough for a ticket, its neighbours and the talk on it. */
export const DEFAULT_CONTEXT_BUDGET = 16_000;

// What each part may take at most, so one long text cannot crowd out the rest.
const SHARE = { handoff: 0.25, description: 0.5 } as const;
const IDEA_CAP = 1_500;
const EPIC_CAP = 1_000;
const SUMMARY_CAP = 1_200;
const CONVENTIONS_CAP = 1_500;
const NOTE_CAP = 2_000;
// What the brain gives a pack at most: the status note's `## Now`, then each note.
const NOW_CAP = 1_200;
const BRAIN_CAP = 1_500;
const BRAIN_NOTES = 4;
// The playbooks and decisions a pack carries at most, the most relevant first.
const NOTES = 5;
// The files a dependency changed that are listed; the rest are counted.
const DEPENDENCY_FILES = 40;
const COMMENTS = 20;
// Below this, a cut text says too little to be worth its marker.
const SMALLEST_PIECE = 200;
const CUT = '\n[…]';

/**
 * The text cut to at most `limit` characters, at a line break or a space when one is near
 * the end, and marked as cut. A surrogate pair is never split.
 */
export function cutText(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const room = Math.max(0, limit - CUT.length);
  let end = text.lastIndexOf('\n', room);
  if (end < room * 0.75) end = text.lastIndexOf(' ', room);
  if (end < room * 0.75) end = room;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return `${text.slice(0, end).trimEnd()}${CUT}`;
}

/**
 * Counts what a pack holds and remembers what it had to leave out: a ticket's context here, and
 * the project's context a `clara ask` run is given.
 */
export class Budget {
  used = 0;
  readonly omitted: string[] = [];

  constructor(readonly limit: number) {}

  private get left(): number {
    return Math.max(0, this.limit - this.used);
  }

  /** Counts text that is always kept. */
  keep(text: string): string {
    this.used += text.length;
    return text;
  }

  /**
   * The text whole when it fits within what is left and within `cap`; otherwise cut to fit,
   * or left out when too little would fit. `what` names it in the list of what was left out.
   */
  take(text: string, what: string, cap = Number.POSITIVE_INFINITY): string | undefined {
    const room = Math.min(cap, this.left);
    if (text.length <= room) return this.keep(text);
    if (room < SMALLEST_PIECE) {
      this.omitted.push(what);
      return undefined;
    }
    this.omitted.push(`the rest of ${what}`);
    return this.keep(cutText(text, room));
  }

  /**
   * As many items as fit, at most `max`, in the order given. `what` names how many were left
   * out.
   */
  some<T>(
    items: readonly T[],
    size: (item: T) => number,
    what: (count: number) => string,
    max = Number.POSITIVE_INFINITY,
  ): T[] {
    const kept: T[] = [];
    for (const item of items) {
      if (kept.length >= max) break;
      const cost = size(item);
      if (cost > this.left) break;
      this.used += cost;
      kept.push(item);
    }
    if (kept.length < items.length) this.omitted.push(what(items.length - kept.length));
    return kept;
  }
}

const brief = ticketOut.pick({ id: true, title: true, type: true, status: true });
const note = z.object({ ts: z.string(), actor: z.string(), text: z.string() });
const pluralise = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

function briefOf(ticket: Ticket): z.infer<typeof brief> {
  return { id: ticket.id, title: ticket.title, type: ticket.type, status: ticket.status };
}

function text(event: Event, key: string): string | undefined {
  const value = event.data?.[key];
  return typeof value === 'string' ? value : undefined;
}

/** The description of a ticket: its body without the criteria and the handoff note. */
export function descriptionOf(body: string): string {
  return setSection(setSection(body, CRITERIA_TITLE, ''), HANDOFF_TITLE, '').trim();
}

/** The start of the idea: its title and opening, down to the first second-level heading. */
export function ideaOpening(idea: string): string {
  const heading = idea.search(/^## /m);
  return (heading === -1 ? idea : idea.slice(0, heading)).trim();
}

const contextOutput = z.object({
  ticket: ticketOut.omit({ body: true }),
  /** The body without the criteria and the handoff note, which have their own fields. */
  description: z.string(),
  criteria: z.array(z.object({ text: z.string(), done: z.boolean() })),
  handoff: z.string().optional(),
  waiting_for: z.array(z.string()),
  idea: z.string().optional(),
  epic: brief.extend({ description: z.string() }).optional(),
  parent: brief.optional(),
  dependencies: z.array(
    brief.extend({
      summary: z.string().optional(),
      commit: z.string().optional(),
      pr: z.string().optional(),
      /** The files its branch changed, as its hand-in recorded them. */
      files: z.array(z.string()).optional(),
    }),
  ),
  /**
   * The accepted playbooks and decisions that bear on the ticket, most relevant first, with
   * why each was chosen: it names the ticket, its epic, parent or a dependency, shares a label,
   * or covers a file the work touched.
   */
  knowledge: z.array(
    z.object({
      kind: z.enum(NOTE_KINDS),
      name: z.string(),
      title: z.string(),
      why: z.array(z.string()),
      text: z.string(),
    }),
  ),
  /** What is happening now, from the `## Now` part of the brain's `docs/status.md`. */
  now: z.string().optional(),
  /**
   * Notes of the second brain that bear on the ticket, most relevant first, with why each was
   * chosen: it links to the ticket, its epic, parent or a dependency, shares a label, or names
   * the title's words. Conversation and meeting notes come this way.
   */
  brain: z.array(
    z.object({ path: z.string(), title: z.string(), why: z.array(z.string()), text: z.string() }),
  ),
  /** Program records explicitly linked to this exact ticket, serialized as untrusted text. */
  program: z.array(z.string()).optional(),
  /** Program context could not be read; the rest of the ticket context remains available. */
  program_warning: z.string().optional(),
  /** How the project works, from `docs/conventions.md`. */
  conventions: z.string().optional(),
  related: z.array(brief.extend({ link: z.enum(['relates', 'duplicates']) })),
  review_notes: z.array(note),
  answers: z.array(
    z.object({
      ts: z.string(),
      actor: z.string(),
      question: z.string().optional(),
      answer: z.string(),
    }),
  ),
  comments: z.array(note),
  checks: z.array(z.object({ name: z.string(), run: z.string() })),
  omitted: z.array(z.string()),
  size: z.number(),
  budget: z.number(),
});

export type ContextPack = z.infer<typeof contextOutput>;

export const ticketContext = defineOperation({
  name: 'ticket.context',
  title: 'Gather what a ticket needs',
  description:
    'Everything worth reading before starting a ticket, within a size budget in characters: the ticket, its criteria and handoff note, open review notes, answered questions, what each dependency delivered and which files it changed, the epic, the accepted playbooks and decisions that bear on it, what the brain says is happening now and its notes that bear on it, the conventions, the opening of the idea, recent comments and the checks. Built from links, the epic, labels, the files work touched and the activity log; nothing is guessed. When something does not fit, `omitted` says what was left out.',
  input: z.strictObject({
    id: idIn,
    budget: z.number().int().min(2_000).max(200_000).default(DEFAULT_CONTEXT_BUDGET),
  }),
  output: contextOutput,
  callers: PEOPLE_AND_AGENTS,
  doors: EVERY_DOOR,
  readOnly: true,
  async run(tx, input) {
    const ticket = tx.anyTicket(input.id);
    const budget = new Budget(input.budget);
    const events = ticketEvents(ticket.id, (await tx.log()).events);
    const { body, ...front } = ticket;

    // Most important first: what the work is, where the last session stopped, what the
    // reviewer asked for, what people answered.
    const criteria = parseCriteria(body);
    for (const criterion of criteria) budget.keep(criterion.text);
    const handoffText = getSection(body, HANDOFF_TITLE)?.trim();
    const handoff =
      handoffText === undefined || handoffText === ''
        ? undefined
        : budget.take(handoffText, 'the handoff note', input.budget * SHARE.handoff);
    const reviewNotes = budget.some(
      openReviewNotes(events),
      (item) => item.text.length,
      (count) => pluralise(count, 'older review note', 'older review notes'),
    );
    const description =
      budget.take(
        descriptionOf(body),
        "the ticket's description",
        input.budget * SHARE.description,
      ) ?? '';
    const answers = budget.some(
      answersOf(events),
      (item) => item.answer.length + (item.question?.length ?? 0),
      (count) => pluralise(count, 'older answer', 'older answers'),
    );

    const programContext = await readProgramTicketContext(
      tx.storage,
      [ticket.id],
      tx.board.version,
      tx.board.config.key,
      tx.board.tags.get(CONFIG_PATH),
    );
    if (programContext.warning !== undefined) tx.warn(programContext.warning);
    const program = budget.some(
      programContext.entries,
      (entry) => entry.length,
      (count) => pluralise(count, 'linked program item', 'linked program items'),
    );
    if (programContext.omitted > 0) {
      budget.omitted.push(
        pluralise(
          programContext.omitted,
          'additional linked program item',
          'additional linked program items',
        ),
      );
    }

    // Then the neighbours: what this work builds on, and why it exists.
    const reports = dependencyReports(tx, ticket, events.all);
    const dependencies = reports.map(({ summary, files, ...report }) => {
      const shown: ContextPack['dependencies'][number] = report;
      const kept =
        summary === undefined
          ? undefined
          : budget.take(summary, `the summary of ${report.id}`, SUMMARY_CAP);
      if (kept !== undefined) shown.summary = kept;
      const listed = budget.some(
        files ?? [],
        (path) => path.length + 1,
        (count) => `${pluralise(count, 'more file', 'more files')} ${report.id} changed`,
        DEPENDENCY_FILES,
      );
      if (listed.length > 0) shown.files = listed;
      return shown;
    });
    const epicTicket = ticket.epic === undefined ? undefined : tx.findTicket(ticket.epic);
    let epic: ContextPack['epic'];
    if (epicTicket !== undefined) {
      const epicText = budget.take(
        preamble(epicTicket.body).trim(),
        "the epic's description",
        EPIC_CAP,
      );
      epic = { ...briefOf(epicTicket), description: epicText ?? '' };
    }

    // What the project learned: the notes a person accepted that bear on this work, matched
    // by what the board states and by the files this ticket and its dependencies touched.
    const touched = [...filesOf(lastCompletion(events)), ...reports.flatMap((r) => r.files ?? [])];
    const relevant = relevantNotes(await readNotes(tx), {
      ticket,
      dependencies: ticket.depends_on,
      files: touched,
    });
    const knowledge: ContextPack['knowledge'] = [];
    for (const [at, found] of relevant.entries()) {
      if (knowledge.length === NOTES) {
        const more = relevant.length - at;
        budget.omitted.push(
          pluralise(
            more,
            'less relevant playbook or decision',
            'less relevant playbooks and decisions',
          ),
        );
        break;
      }
      const { kind, name, title, body } = found.note;
      const kept = budget.take(body, `the ${kind} ${name}`, NOTE_CAP);
      if (kept !== undefined) knowledge.push({ kind, name, title, why: found.why, text: kept });
    }
    // What the project's brain holds on it: the status now, then the notes that bear on it.
    const fromBrain = await brainFor(tx, ticket);
    const now =
      fromBrain.now === undefined
        ? undefined
        : budget.take(fromBrain.now, 'the status now', NOW_CAP);
    const brain: ContextPack['brain'] = [];
    for (const [at, piece] of fromBrain.notes.entries()) {
      if (brain.length === BRAIN_NOTES) {
        const more = fromBrain.notes.length - at;
        budget.omitted.push(pluralise(more, 'less relevant note', 'less relevant notes'));
        break;
      }
      const kept = budget.take(piece.text, `the note ${piece.path}`, BRAIN_CAP);
      if (kept !== undefined) {
        brain.push({ path: piece.path, title: piece.title, why: piece.why, text: kept });
      }
    }
    const conventionsFile = await tx.storage.read(CONVENTIONS_PATH);
    const conventionsText = conventionsFile?.content.trim() ?? '';
    const conventions =
      conventionsText === ''
        ? undefined
        : budget.take(conventionsText, 'the conventions', CONVENTIONS_CAP);

    const ideaFile = await tx.storage.read(IDEA_PATH);
    const opening = ideaFile === null ? '' : ideaOpening(ideaFile.content);
    const idea = opening === '' ? undefined : budget.take(opening, 'the idea', IDEA_CAP);

    // Last, the talk on the ticket, newest first while it fits, then in order.
    const comments = budget
      .some(
        commentsOf(events),
        (item) => item.text.length,
        (count) => pluralise(count, 'older comment', 'older comments'),
        COMMENTS,
      )
      .reverse();

    const parentTicket = ticket.parent === undefined ? undefined : tx.findTicket(ticket.parent);
    const related: ContextPack['related'] = [];
    for (const link of ['relates', 'duplicates'] as const) {
      for (const id of ticket.links[link]) {
        const other = tx.findTicket(id);
        if (other !== undefined) related.push({ ...briefOf(other), link });
      }
    }

    const pack: ContextPack = {
      ticket: front,
      description,
      criteria,
      waiting_for: unmetDependencies(ticket, tx.lookup),
      dependencies,
      knowledge,
      brain,
      related,
      review_notes: reviewNotes.reverse(),
      answers: answers.reverse(),
      comments,
      checks: tx.config.checks.map((check) => ({ name: check.name, run: check.run })),
      omitted: budget.omitted,
      size: budget.used,
      budget: input.budget,
    };
    if (handoff !== undefined) pack.handoff = handoff;
    if (conventions !== undefined) pack.conventions = conventions;
    if (now !== undefined) pack.now = now;
    if (idea !== undefined) pack.idea = idea;
    if (program.length > 0) pack.program = program;
    if (programContext.warning !== undefined) pack.program_warning = programContext.warning;
    if (epic !== undefined) pack.epic = epic;
    if (parentTicket !== undefined) pack.parent = briefOf(parentTicket);
    return pack;
  },
});

// -----------------------------------------------------------------------------------------
// What a ticket handed in
// -----------------------------------------------------------------------------------------

const VERDICTS = ['approved', 'changes_requested', 'rejected', 'commented'] as const;

const checkOut = z.object({
  name: z.string(),
  passed: z.boolean(),
  exit_code: z.number().nullable(),
  duration_ms: z.number(),
  tail: z.string(),
});

const reviewOutput = z.object({
  ticket: ticketOut.omit({ body: true }),
  /** The body without the criteria and the handoff note. */
  description: z.string(),
  criteria: z.array(z.object({ text: z.string(), done: z.boolean() })),
  /** The latest completion: who handed the work in, when, and what they said of it. */
  handed_in: z
    .object({
      ts: z.string(),
      actor: z.string(),
      summary: z.string(),
      commit: z.string().optional(),
      branch: z.string().optional(),
      pr: z.string().optional(),
    })
    .optional(),
  /**
   * The checks recorded on the commit handed in, newest run. `passed` is judged against the
   * board's checks as they are now: a check added since has no result, and passes nothing.
   */
  checks: z
    .object({
      ts: z.string(),
      actor: z.string(),
      commit: z.string(),
      passed: z.boolean(),
      missing: z.array(z.string()),
      results: z.array(checkOut),
    })
    .optional(),
  /** What reviewers said since the work was handed in, oldest first. */
  reviews: z.array(
    z.object({
      ts: z.string(),
      actor: z.string(),
      verdict: z.enum(VERDICTS),
      note: z.string().optional(),
    }),
  ),
});

export type TicketReview = z.infer<typeof reviewOutput>;

export const ticketReview = defineOperation({
  name: 'ticket.review',
  title: 'Show what a ticket handed in',
  description:
    'What a reviewer reads: the summary, commit, branch and pull request of the latest completion, the checks recorded on that commit, the acceptance criteria and description, and what reviewers said since. Read only; a ticket never handed in has no `handed_in`.',
  input: z.strictObject({ id: idIn }),
  output: reviewOutput,
  callers: PEOPLE_AND_AGENTS,
  doors: ['cli', 'rest', 'sdk'],
  readOnly: true,
  async run(tx, input) {
    const ticket = tx.anyTicket(input.id);
    const events = ticketEvents(ticket.id, (await tx.log()).events);
    const { body, ...front } = ticket;
    const result: TicketReview = {
      ticket: front,
      description: descriptionOf(body),
      criteria: parseCriteria(body),
      reviews: [],
    };
    const at = events.own.findIndex((event) => event.kind === 'completed');
    if (at === -1) return result;
    const completed = events.own[at] as Event;
    const commit = text(completed, 'commit');
    const branch = text(completed, 'branch') ?? ticket.branch;
    const pr = text(completed, 'pr') ?? ticket.pr;
    result.handed_in = {
      ts: completed.ts,
      actor: completed.actor,
      summary: text(completed, 'summary') ?? '',
      ...(commit !== undefined && { commit }),
      ...(branch !== undefined && { branch }),
      ...(pr !== undefined && { pr }),
    };
    // The newest run on the commit handed in, before or after it was handed in.
    const run =
      commit === undefined
        ? undefined
        : events.own.find((event) => event.kind === 'verified' && text(event, 'commit') === commit);
    if (run !== undefined && commit !== undefined) {
      const verdict = judgeRun(run.data, tx.config.checks);
      const results = Array.isArray(run.data?.results) ? run.data.results : [];
      result.checks = {
        ts: run.ts,
        actor: run.actor,
        commit,
        passed: verdict.passed,
        missing: verdict.missing,
        results: results.flatMap((raw) => {
          const parsed = checkOut.safeParse({ tail: '', ...(raw as object) });
          return parsed.success ? [parsed.data] : [];
        }),
      };
    }
    for (const event of events.own.slice(0, at).reverse()) {
      if (!(VERDICTS as readonly string[]).includes(event.kind)) continue;
      const note = text(event, event.kind === 'commented' ? 'text' : 'note');
      result.reviews.push({
        ts: event.ts,
        actor: event.actor,
        verdict: event.kind as (typeof VERDICTS)[number],
        ...(note !== undefined && { note }),
      });
    }
    return result;
  },
});

export const ticketChanges = defineOperation({
  name: 'ticket.changes',
  title: 'Show what a ticket’s branch changes',
  description:
    'The files a ticket’s branch changes since it left the base branch, with the lines each adds and removes, and the diff itself, cut at 400,000 characters. The branch is the one handed in for review, or else the ticket’s own. It is read from the git checkout the board lives in, so it works where the branch is, and not in the hosted app. Read only.',
  input: z.strictObject({ id: idIn }),
  output: branchChangesSchema,
  callers: PEOPLE_AND_AGENTS,
  doors: ['rest', 'sdk'],
  readOnly: true,
  async run(tx, input) {
    const ticket = tx.anyTicket(input.id);
    const completed = ticketEvents(ticket.id, (await tx.log()).events).own.find(
      (event) => event.kind === 'completed',
    );
    const named =
      (completed === undefined ? undefined : text(completed, 'branch')) ?? ticket.branch;
    if (named === undefined || !isBranchName(named)) {
      throw fail(
        'NO_CHANGES',
        `${ticket.id} has no branch, so there are no changes to show.`,
        'A ticket gets a branch when an agent starts on it, or when one is set with `clara edit <id> --branch <name>`.',
        { ticket: ticket.id },
      );
    }
    const base = landingBranch(tx.config.conductor, ticket);
    const changes =
      tx.repo === undefined
        ? undefined
        : await landingChanges(tx.repo, tx.config.conductor, ticket, named, DIFF_CHARS);
    if (changes === undefined) {
      throw fail(
        'NO_CHANGES',
        tx.repo === undefined
          ? `The changes on ${named} are read from git, and this board has no checkout here.`
          : `The branch ${named} of ${ticket.id}, or the base branch ${base}, is not in this checkout.`,
        tx.repo === undefined
          ? 'Read them where the board is checked out, with `clara serve`, or on the pull request.'
          : 'Fetch the branch with `git fetch`, or read the changes where the work was done.',
        { ticket: ticket.id, branch: named },
      );
    }
    return changes;
  },
});

interface TicketEvents {
  /** This ticket's events that still count, newest first. */
  own: Event[];
  /** Every event that still counts, oldest first, to look up other tickets. */
  all: Event[];
}

function ticketEvents(id: string, events: readonly Event[]): TicketEvents {
  const all = effectiveEvents(events);
  const moved = movedCreations(all);
  const own = all.filter((event) => concerns(event, id, moved)).reverse();
  return { own, all };
}

/**
 * What reviewers asked for since the ticket was last handed in: the notes of `changes_requested`
 * and `rejected` events newer than its latest `completed` event. Newest first.
 */
function openReviewNotes(events: TicketEvents): z.infer<typeof note>[] {
  const notes: z.infer<typeof note>[] = [];
  for (const event of events.own) {
    if (event.kind === 'completed') break;
    if (event.kind !== 'changes_requested' && event.kind !== 'rejected') continue;
    const said = text(event, 'note');
    if (said !== undefined) notes.push({ ts: event.ts, actor: event.actor, text: said });
  }
  return notes;
}

/** Questions the ticket was blocked on, with the answers people gave. Newest first. */
function answersOf(events: TicketEvents): ContextPack['answers'] {
  const answers: ContextPack['answers'] = [];
  for (const event of events.own) {
    if (event.kind !== 'answered') continue;
    const answer = text(event, 'answer');
    if (answer === undefined) continue;
    const question = text(event, 'question');
    answers.push({
      ts: event.ts,
      actor: event.actor,
      answer,
      ...(question === undefined ? {} : { question }),
    });
  }
  return answers;
}

/** Comments, newest first. */
function commentsOf(events: TicketEvents): z.infer<typeof note>[] {
  const comments: z.infer<typeof note>[] = [];
  for (const event of events.own) {
    if (event.kind !== 'commented') continue;
    const said = text(event, 'text');
    if (said !== undefined) comments.push({ ts: event.ts, actor: event.actor, text: said });
  }
  return comments;
}

/**
 * Each dependency, and for one that was handed in, what its holder said it built: the
 * summary, commit and pull request of its latest completion.
 */
function dependencyReports(
  tx: Transaction,
  ticket: Ticket,
  all: readonly Event[],
): ContextPack['dependencies'] {
  const latest = new Map<string, Event>();
  const wanted = new Set(ticket.depends_on);
  for (const event of all) {
    if (event.kind === 'completed' && event.ticket !== undefined && wanted.has(event.ticket)) {
      latest.set(event.ticket, event);
    }
  }
  const reports: ContextPack['dependencies'] = [];
  for (const id of ticket.depends_on) {
    const other = tx.findTicket(id);
    if (other === undefined) continue;
    const report: ContextPack['dependencies'][number] = briefOf(other);
    const completion = latest.get(id);
    if (completion !== undefined && (other.status === 'in_review' || other.status === 'done')) {
      const summary = text(completion, 'summary');
      const commit = text(completion, 'commit');
      const pr = text(completion, 'pr');
      const files = filesOf(completion);
      if (summary !== undefined) report.summary = summary;
      if (commit !== undefined) report.commit = commit;
      if (pr !== undefined) report.pr = pr;
      if (files.length > 0) report.files = files;
    }
    reports.push(report);
  }
  return reports;
}

/** The ticket's latest hand-in, if it was handed in before and sent back since. */
function lastCompletion(events: TicketEvents): Event | undefined {
  return events.own.find((event) => event.kind === 'completed');
}

/** The files a hand-in recorded its branch changed (`completed` events, D-119). */
function filesOf(event: Event | undefined): string[] {
  const files = event?.data?.files;
  return Array.isArray(files) ? files.filter((path) => typeof path === 'string') : [];
}
