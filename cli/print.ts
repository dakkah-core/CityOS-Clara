/**
 * What people see. Every command prints data as readable text by default and as JSON with
 * `--json`; this file is the readable side. It is plain functions from values to lines, so
 * golden files can hold its output exactly.
 */
import type { Event, Status, Ticket } from '../library/model/types.js';
import { canonicalTimestamp } from '../library/model/values.js';
import { type Paint, pad, truncate, width } from './colour.js';

export interface Printer {
  paint: Paint;
  /** The width of the terminal, or 100 when output is not a terminal. */
  columns: number;
  /** The actor running the command, to mark what is theirs. */
  actor?: string;
}

type TicketLike = Pick<Ticket, 'id' | 'title' | 'status' | 'priority' | 'type'> &
  Partial<Pick<Ticket, 'assignee' | 'points' | 'labels' | 'blocked_question' | 'sprint'>>;

const STATUS_WORDS: Record<Status, string> = {
  backlog: 'backlog',
  todo: 'todo',
  in_progress: 'in progress',
  blocked: 'blocked',
  in_review: 'in review',
  done: 'done',
};

export function statusWord(status: string): string {
  return STATUS_WORDS[status as Status] ?? status;
}

export function colourStatus(p: Paint, status: string): string {
  const word = statusWord(status);
  switch (status) {
    case 'backlog':
      return p.dim(word);
    case 'in_progress':
      return p.cyan(word);
    case 'blocked':
      return p.red(word);
    case 'in_review':
      return p.magenta(word);
    case 'done':
      return p.green(word);
    default:
      return word;
  }
}

export function colourPriority(p: Paint, priority: string): string {
  if (priority === 'p0') return p.red(p.bold(priority));
  if (priority === 'p1') return p.yellow(priority);
  if (priority === 'p3') return p.dim(priority);
  return priority;
}

/**
 * Lays out rows as columns separated by two spaces. The column at index `flexible` is cut to
 * the width the others leave, but never to fewer than 12 columns, so on a very narrow
 * terminal a row can be wider than `columns` and wrap.
 */
export function table(rows: string[][], columns: number, flexible: number): string[] {
  if (rows.length === 0) return [];
  const count = Math.max(...rows.map((row) => row.length));
  const widths = Array.from({ length: count }, (_, index) =>
    Math.max(...rows.map((row) => width(row[index] ?? ''))),
  );
  const fixed = widths.reduce((sum, w, index) => (index === flexible ? sum : sum + w), 0);
  const room = Math.max(12, columns - fixed - 2 * (count - 1));
  widths[flexible] = Math.min(widths[flexible] ?? 0, room);
  return rows.map((row) =>
    row
      .map((cell, index) => {
        const cut = index === flexible ? truncate(cell, widths[index] ?? 0) : cell;
        return index === row.length - 1 ? cut : pad(cut, widths[index] ?? 0);
      })
      .join('  ')
      .trimEnd(),
  );
}

/** One line per ticket: id, status, priority, title, and who holds it. */
export function ticketTable(pr: Printer, tickets: readonly TicketLike[]): string[] {
  const p = pr.paint;
  const rows = tickets.map((ticket) => [
    p.bold(ticket.id),
    colourStatus(p, ticket.status),
    colourPriority(p, ticket.priority),
    ticket.type === 'task' ? ticket.title : `${p.dim(`${ticket.type}:`)} ${ticket.title}`,
    holder(pr, ticket.assignee),
  ]);
  return table(rows, pr.columns, 3);
}

function holder(pr: Printer, assignee: string | undefined): string {
  if (assignee === undefined) return '';
  return assignee === pr.actor ? pr.paint.bold(`${assignee} (you)`) : assignee;
}

/** `GEN-12 Send sign-in links (in progress, agent:claude)` */
export function ticketLine(pr: Printer, ticket: TicketLike): string {
  const p = pr.paint;
  const where = [colourStatus(p, ticket.status)];
  if (ticket.assignee) where.push(ticket.assignee);
  return `${p.bold(ticket.id)} ${ticket.title} ${p.dim('(')}${where.join(p.dim(', '))}${p.dim(')')}`;
}

/**
 * How long a run took, or has taken so far: `47 s`, `12 min`, `1 h 5 min`. A run still going
 * is measured to `now`.
 */
export function took(run: { started: string; ended: string | null }, now = new Date()): string {
  const ended = run.ended === null ? now.getTime() : Date.parse(run.ended);
  return span(Math.max(0, Math.round((ended - Date.parse(run.started)) / 1000)));
}

/** A length of time in seconds as a person reads it: `42 s`, `7 min`, `2 h 5 min`. */
export function span(total: number): string {
  if (total < 60) return `${total} s`;
  const minutes = Math.round(total / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** `$0.42` */
export function dollars(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * A moment as people read it in a list: `2026-11-17 09:31`, in UTC whatever offset it was
 * written with. Clara writes every time in UTC; a file edited by hand may carry an offset.
 */
export function when(iso: string | undefined): string {
  if (iso === undefined) return '';
  const utc = canonicalTimestamp(iso) ?? iso;
  return `${utc.slice(0, 10)} ${utc.slice(11, 16)}`;
}

/** What an event says, in a few words: `claimed`, `moved to in review`, `commented: "…"` */
export function eventText(event: Event): string {
  const data = (event.data ?? {}) as Record<string, unknown>;
  const text = (key: string) => (typeof data[key] === 'string' ? (data[key] as string) : '');
  const quoted = (value: string) => (value === '' ? '' : `: "${firstLine(value, 70)}"`);
  switch (event.kind) {
    case 'created':
      return `created${quoted(text('title'))}`;
    case 'moved': {
      if (data.via !== 'merge') return `moved to ${statusWord(text('to'))}`;
      const merge = text('merge') || text('commit');
      return `moved to ${statusWord(text('to'))} by a merge${merge === '' ? '' : ` in ${merge.slice(0, 7)}`}`;
    }
    case 'synced':
      return syncedText(data);
    case 'commented':
      return `commented${quoted(text('text'))}`;
    case 'attached':
      return text('name') === '' ? 'attached an image' : `attached ${text('name')}`;
    case 'blocked':
      return `blocked${quoted(text('question') || text('reason'))}`;
    case 'answered':
      return `answered${quoted(text('answer'))}`;
    case 'completed':
      return `completed${quoted(text('summary'))}`;
    case 'checkpointed':
      return 'saved a checkpoint';
    case 'renumbered':
      return text('old_id') === '' ? 'renumbered' : `renumbered from ${text('old_id')}`;
    case 'assigned':
      return typeof data.assignee === 'string' ? `assigned to ${data.assignee}` : 'unassigned';
    case 'changes_requested':
      return `requested changes${quoted(text('note'))}`;
    case 'run_started':
      if (data.purpose === 'review') {
        return `started a review${text('agent') === '' ? '' : ` by ${text('agent')}`}`;
      }
      return `${data.resumes === true ? 'resumed' : 'started'} a run${text('agent') === '' ? '' : ` of ${text('agent')}`}`;
    case 'run_finished':
      return `run${text('agent') === '' ? '' : ` of ${text('agent')}`} ${text('outcome') === '' ? 'finished' : `ended: ${text('outcome')}`}`;
    case 'chat_started': {
      const on = [text('model'), text('effort')].filter((word) => word !== '').join(', ');
      return `${data.resumes === true ? 'went back to' : 'started'} a chat${on === '' ? '' : ` (${on})`}`;
    }
    case 'chat_ended': {
      const total = typeof data.duration_s === 'number' ? data.duration_s : undefined;
      return total === undefined ? 'chat ended' : `chat ended after ${span(total)}`;
    }
    // Board-wide events have no ticket column, so they name what they changed.
    case 'sprint_created':
    case 'sprint_updated':
    case 'sprint_started':
    case 'sprint_closed':
      return `${event.kind.slice('sprint_'.length)} sprint ${text('sprint')}`.trimEnd();
    case 'release_created':
    case 'release_shipped':
      return `${event.kind === 'release_created' ? 'created' : 'shipped'} release ${text('release')}`.trimEnd();
    case 'view_saved':
    case 'view_deleted':
      return `${event.kind === 'view_saved' ? 'saved' : 'deleted'} view ${text('view')}`.trimEnd();
    case 'program_view_saved':
    case 'program_view_deleted':
      return `${event.kind === 'program_view_saved' ? 'saved' : 'deleted'} Program view ${text('view')}`.trimEnd();
    case 'doc_saved':
      if (text('from') !== '') return `moved ${text('from')} to ${text('path')}`;
      return text('path') === '' ? 'saved a note' : `saved ${text('path')}`;
    case 'doc_deleted':
      return `deleted ${text('path') || 'a note'}`;
    case 'knowledge_proposed':
      return `proposed a ${noteKind(text('kind'))}${quoted(text('title'))}`;
    case 'knowledge_accepted':
      return `accepted the ${noteKind(text('kind'))}${quoted(text('title'))}`;
    case 'knowledge_rejected':
      return `rejected the draft ${noteKind(text('kind'))}${quoted(text('title'))}`;
    case 'plan_applied':
      return `applied a plan${planned(data)}${text('said') === '' ? '' : `, as asked: "${firstLine(text('said'), 70)}"`}`;
    case 'imported': {
      const from = text('name') === '' ? '' : ` from ${text('name')}`;
      if (!Array.isArray(data.created)) return `imported tickets${from}`;
      const made = data.created.length;
      return `imported ${made} ${made === 1 ? 'ticket' : 'tickets'}${from}`;
    }
    default:
      return event.kind.replaceAll('_', ' ');
  }
}

/** What a `synced` event recorded: "linked 2 commits and branch app-12-login". */
function syncedText(data: Record<string, unknown>): string {
  const list = (key: string) => (Array.isArray(data[key]) ? (data[key] as unknown[]) : []);
  const branches = list('branches').filter((name): name is string => typeof name === 'string');
  const parts: string[] = [];
  if (list('commits').length > 0) parts.push(plural(list('commits').length, 'commit'));
  if (branches.length > 0) {
    parts.push(`${branches.length === 1 ? 'branch' : 'branches'} ${branches.join(', ')}`);
  }
  if (parts.length > 0) return `linked ${parts.join(' and ')}`;
  return list('landed').length > 0 ? 'saw a closing commit land' : 'synced';
}

/** What a `plan_applied` event did: ": 4 new tickets, 1 changed, 1 archived". */
function planned(data: Record<string, unknown>): string {
  const many = (key: string) => (Array.isArray(data[key]) ? (data[key] as unknown[]).length : 0);
  const parts = [
    many('created') > 0 ? plural(many('created'), 'new ticket') : '',
    many('changed') > 0 ? `${many('changed')} changed` : '',
    many('archived') > 0 ? `${many('archived')} archived` : '',
  ].filter((part) => part !== '');
  return parts.length === 0 ? '' : `: ${parts.join(', ')}`;
}

/** The kind a playbook or decision event names; an unknown one reads as a note. */
function noteKind(kind: string): string {
  return kind === 'playbook' || kind === 'decision' ? kind : 'note';
}

/** The first line of a text, cut to `max` columns. Windows and old Mac line ends count. */
export function firstLine(text: string, max: number): string {
  const line = text.split(/\r\n|\r|\n/, 1)[0] ?? '';
  return truncate(line, max);
}

/** One line per event: time, who, ticket, what. */
export function eventTable(pr: Printer, events: readonly Event[]): string[] {
  const p = pr.paint;
  return table(
    events.map((event) => [
      p.dim(when(event.ts)),
      event.actor,
      event.ticket ?? '',
      eventText(event),
    ]),
    pr.columns,
    3,
  );
}

/** A check's or a step's time: `0.6 s`, `42 s`. */
export function seconds(ms: number): string {
  return ms < 10_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 1000)} s`;
}

/** The last `count` lines of a block of text. */
export function lastLines(text: string, count: number): string {
  const lines = text.split('\n');
  return lines.slice(Math.max(0, lines.length - count)).join('\n');
}

export interface CheckLike {
  name: string;
  passed: boolean;
  exit_code: number | null;
  duration_ms: number;
  tail: string;
}

/**
 * One check's result as a person reads it: a mark, its name, its time and a failing one's
 * exit code, then the last `shown` lines of a failing one's output. `label` replaces the
 * name, as `setup npm ci`; `width` pads names so a list of checks lines up.
 */
export function checkLines(
  p: Paint,
  result: CheckLike,
  options: { shown: number; width?: number; label?: string },
): string[] {
  const mark = result.passed ? p.green('✓') : p.red('✗');
  const exit =
    result.passed || result.exit_code === null ? '' : p.dim(`  exit ${result.exit_code}`);
  const name = (options.label ?? result.name).padEnd(options.width ?? 0);
  return [
    `  ${mark} ${name}  ${p.dim(seconds(result.duration_ms))}${exit}`,
    ...(result.passed || result.tail === ''
      ? []
      : indent(p.dim(lastLines(result.tail, options.shown)), '      ')),
  ];
}

/** Indents every line of a block of text. */
export function indent(text: string, by = '  '): string[] {
  return text.split('\n').map((line) => (line === '' ? '' : `${by}${line}`));
}

export function heading(p: Paint, text: string, count?: number): string {
  return count === undefined ? p.bold(text) : `${p.bold(text)} ${p.dim(`(${count})`)}`;
}
