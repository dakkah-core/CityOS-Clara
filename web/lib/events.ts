/**
 * What an event says, in a few words, as the activity feed, the timeline, the agent's line on
 * a card and the live region say it. The CLI says the same things (`cli/print.ts`).
 */
import type { Card, Event } from '../client/types.js';
import { actorName, plural, statusLabel, tokenWord } from './format.js';
import { duration } from './runs.js';

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** A field's old or new value in a sentence: `none` when it was unset, text quoted. */
function shown(value: unknown, max: number): string {
  if (value === null || value === undefined || value === '') return 'none';
  if (typeof value === 'number') return String(value);
  return `“${firstLine(String(value), Math.min(max, 40))}”`;
}

function firstLine(text: string, max: number): string {
  const line = text.split(/\r\n|\r|\n/, 1)[0] ?? '';
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/** How a run ended, as the feed says it. */
const OUTCOME_WORDS: Record<string, string> = {
  review: 'ready for review',
  approved: 'approved',
  changes: 'sent back',
  commented: 'commented',
  blocked: 'blocked',
  failed: 'failed',
  limit: 'stopped at a limit',
  stopped: 'stopped',
  crashed: 'crashed',
};

/** The tokens a chat's end names, every model and kind together (D-176). */
export function tokensIn(tokens: unknown): number {
  if (tokens === null || typeof tokens !== 'object') return 0;
  let sum = 0;
  for (const count of Object.values(tokens as Record<string, unknown>)) {
    if (count === null || typeof count !== 'object') continue;
    for (const value of Object.values(count as Record<string, unknown>)) {
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) sum += value;
    }
  }
  return sum;
}

/**
 * `claimed`, `moved to In review`, `commented: "…"`. With `quote` false the words an event
 * carries are left out, for a timeline that shows them in full below.
 */
export function eventText(event: Event, max = 80, quote = true): string {
  const data = (event.data ?? {}) as Record<string, unknown>;
  const text = (key: string) => (typeof data[key] === 'string' ? (data[key] as string) : '');
  const quoted = (value: string) => (value === '' || !quote ? '' : `: “${firstLine(value, max)}”`);
  // The reason given for a change, when the words are not shown in full below (D-161).
  const because = () => {
    const why = text('why').trim();
    return why === '' || !quote ? '' : `, because “${firstLine(why, max)}”`;
  };
  // "sprint SPR-1 to SPR-2", from the old and new values an edit records; older events
  // carry only the names of the fields.
  const changes = (fields: readonly string[]) => {
    const from = record(data.from);
    const to = record(data.to);
    return fields
      .map((field) => {
        const name = field.replaceAll('_', ' ');
        if (from === undefined || to === undefined || !(field in from) || !(field in to)) {
          return name;
        }
        return `${name} ${shown(from[field], max)} to ${shown(to[field], max)}`;
      })
      .join(', ');
  };
  switch (event.kind) {
    case 'created':
      return `created${quoted(text('title'))}`;
    case 'moved':
      return `moved to ${statusLabel(text('to'))}${data.via === 'merge' ? ' with a merge' : ''}${because()}`;
    case 'synced':
      return syncedText(data);
    case 'commented':
      return `commented${quoted(text('text'))}`;
    case 'attached':
      return `attached ${text('name') || 'an image'}`;
    case 'blocked':
      return `asked${quoted(text('question') || text('reason'))}`;
    case 'answered':
      return `answered${quoted(text('answer'))}`;
    case 'completed':
      return `finished${quoted(text('summary'))}`;
    case 'checkpointed': {
      const numbers = (key: string) =>
        Array.isArray(data[key]) ? (data[key] as unknown[]).filter(Number.isInteger) : [];
      const criteria = (list: unknown[]) =>
        `${list.length === 1 ? 'criterion' : 'criteria'} ${list.join(', ')}`;
      const parts: string[] = [];
      if (data.handoff === true) parts.push('wrote a handoff');
      const ticked = numbers('ticked');
      const unticked = numbers('unticked');
      if (ticked.length > 0) parts.push(`ticked ${criteria(ticked)}`);
      if (unticked.length > 0) parts.push(`cleared ${criteria(unticked)}`);
      return parts.length === 0 ? 'saved a checkpoint' : parts.join(' and ');
    }
    case 'claimed':
      return 'claimed';
    case 'released':
      return 'let go';
    case 'approved':
      return `approved${quoted(text('note'))}`;
    case 'rejected':
      return `rejected${quoted(text('note'))}`;
    case 'changes_requested':
      return `asked for changes${quoted(text('note'))}`;
    case 'assigned':
      return typeof data.assignee === 'string'
        ? `assigned to ${actorName(data.assignee)}`
        : 'unassigned';
    case 'updated': {
      const fields = Array.isArray(data.fields) ? (data.fields as string[]) : [];
      return `${fields.length === 0 ? 'edited' : `edited ${changes(fields)}`}${because()}`;
    }
    case 'linked':
    case 'unlinked': {
      const target = text('target');
      const on = event.kind === 'linked';
      if (text('kind') === 'depends_on') {
        return `${on ? 'made it depend on' : 'took away its dependency on'} ${target}`.trimEnd();
      }
      if (text('kind') === 'duplicates') {
        return `${on ? 'marked it a duplicate of' : 'unmarked it as a duplicate of'} ${target}`.trimEnd();
      }
      return `${on ? 'linked it to' : 'unlinked it from'} ${target}`.trimEnd();
    }
    case 'verified':
      return data.passed === true ? 'passed its checks' : 'failed its checks';
    case 'run_started': {
      const agent = text('agent') === '' ? 'an agent' : actorName(text('agent'));
      if (data.purpose === 'review') return `asked ${agent} to review it`;
      return `${data.resumes === true ? 'resumed' : 'started'} ${agent}`;
    }
    case 'run_finished': {
      const agent = text('agent') === '' ? 'an agent' : actorName(text('agent'));
      const outcome = OUTCOME_WORDS[text('outcome')];
      return outcome === undefined ? `ran ${agent}` : `ran ${agent}: ${outcome}`;
    }
    case 'chat_started': {
      const on = [text('model'), text('effort')].filter((word) => word !== '').join(', ');
      return `${data.resumes === true ? 'went back to' : 'opened'} a chat${on === '' ? '' : ` (${on})`}`;
    }
    case 'chat_ended': {
      const used = tokensIn(data.tokens);
      const spent = used === 0 ? '' : `, ${tokenWord(used)} used`;
      return typeof data.duration_s === 'number'
        ? `closed a chat after ${duration(data.duration_s * 1000)}${spent}`
        : `closed a chat${spent}`;
    }
    case 'refined': {
      const fields = (Array.isArray(data.fields) ? (data.fields as string[]) : []).filter(
        (field) => field !== 'body',
      );
      const what = fields.length === 0 ? '' : `: ${changes(fields)}`;
      return `${data.first === true ? 'refined it, keeping the original' : 'refined it'}${what}${because()}`;
    }
    case 'ranked':
      return 'reordered it';
    case 'archived':
      return 'archived it';
    case 'restored':
      return 'restored it';
    case 'renumbered':
      return text('old_id') === '' ? 'renumbered' : `renumbered from ${text('old_id')}`;
    case 'sprint_updated': {
      const fields = Array.isArray(data.fields) ? (data.fields as string[]) : [];
      const what = fields.length === 0 ? '' : `: ${changes(fields)}`;
      return `updated sprint ${text('sprint')}${what}${because()}`.trimEnd();
    }
    case 'sprint_created':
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
      return text('path') === 'idea.md'
        ? 'edited the idea'
        : `saved ${text('path') || 'a document'}`;
    case 'doc_deleted':
      return `deleted ${text('path') || 'a note'}`;
    case 'program_saved':
      return 'updated the program portfolio';
    case 'config_changed':
      return text('setting') === ''
        ? 'changed the settings'
        : `changed the setting ${text('setting')}`;
    case 'knowledge_proposed':
      return `proposed a ${noteKind(text('kind'))}${quoted(text('title'))}`;
    case 'knowledge_accepted':
      return `accepted the ${noteKind(text('kind'))}${quoted(text('title'))}`;
    case 'knowledge_rejected':
      return `rejected the draft ${noteKind(text('kind'))}${quoted(text('title'))}`;
    case 'plan_applied':
      return `applied a plan${planned(data)}${text('said') === '' ? '' : `, as asked: “${firstLine(text('said'), max)}”`}`;
    case 'imported': {
      const from = text('name') === '' ? '' : ` from ${text('name')}`;
      if (!Array.isArray(data.created)) return `imported tickets${from}`;
      const made = data.created.length;
      return `imported ${made} ${made === 1 ? 'ticket' : 'tickets'}${from}`;
    }
    case 'undone': {
      const tickets = Array.isArray(data.tickets)
        ? (data.tickets as unknown[]).filter((id): id is string => typeof id === 'string')
        : [];
      return tickets.length === 0 ? 'undid a change' : `undid a change to ${tickets.join(', ')}`;
    }
    default:
      return event.kind.replaceAll('_', ' ');
  }
}

/** The words an event carries in full, such as a comment or an answer, when it has any. */
export function eventNote(event: Event): string | undefined {
  const data = (event.data ?? {}) as Record<string, unknown>;
  const text = (key: string) =>
    typeof data[key] === 'string' && (data[key] as string).trim() !== ''
      ? (data[key] as string)
      : undefined;
  switch (event.kind) {
    case 'commented':
      return text('text');
    case 'blocked':
      return text('question') ?? text('reason');
    case 'answered':
      return text('answer');
    case 'completed':
      return text('summary');
    case 'approved':
    case 'rejected':
    case 'changes_requested':
      return text('note');
    case 'knowledge_rejected':
      return text('reason');
    case 'updated':
    case 'refined':
    case 'moved':
    case 'sprint_updated':
      return text('why');
    default:
      return undefined;
  }
}

/**
 * What a `synced` event recorded, with "it" for the ticket: "linked 2 commits and the branch
 * app-12-login to it", "saw a commit that closes it land".
 */
function syncedText(data: Record<string, unknown>): string {
  const list = (key: string) => (Array.isArray(data[key]) ? (data[key] as unknown[]) : []);
  const branches = list('branches').filter((name): name is string => typeof name === 'string');
  const parts: string[] = [];
  if (list('commits').length > 0) parts.push(plural(list('commits').length, 'commit'));
  if (branches.length > 0) {
    parts.push(`${branches.length === 1 ? 'the branch' : 'the branches'} ${listed(branches)}`);
  }
  if (parts.length > 0) return `linked ${listed(parts)} to it`;
  return list('landed').length > 0 ? 'saw a commit that closes it land' : 'followed git on it';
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

/** Kinds whose sentence takes the ticket as its object: "claude claimed CLA-12". */
const TAKES_TICKET: Record<string, string> = {
  claimed: 'claimed',
  released: 'let go of',
  approved: 'approved',
  rejected: 'rejected',
  created: 'created',
  completed: 'finished',
  archived: 'archived',
  restored: 'restored',
};

/** One sentence for the live region: "claude moved CLA-12 to In review". */
export function eventSentence(event: Event): string {
  const who = actorName(event.actor);
  if (event.ticket === undefined) return `${who} ${eventText(event, 60)}`;
  if (event.kind === 'moved') {
    const { after } = eventParts(event, 60);
    return `${who} moved ${event.ticket}${after}`;
  }
  const verb = TAKES_TICKET[event.kind];
  if (verb !== undefined) return `${who} ${verb} ${event.ticket}`;
  if (event.kind === 'blocked') return `${who} asked a question on ${event.ticket}`;
  if (event.kind === 'answered') return `${who} answered the question on ${event.ticket}`;
  if (event.kind === 'commented') return `${who} commented on ${event.ticket}`;
  if (event.kind === 'attached') return `${who} ${eventText(event)} to ${event.ticket}`;
  if (event.kind === 'changes_requested') return `${who} asked for changes on ${event.ticket}`;
  if (event.kind === 'verified') return `${event.ticket} ${eventText(event)} (${who})`;
  if (event.kind === 'run_finished' || event.kind === 'synced') {
    const { before, after } = eventParts(event, 60);
    return `${who} ${before} ${event.ticket}${after}`;
  }
  const text = eventText(event, 60);
  // "made it depend on CLA-3" names the ticket where it says "it".
  if (/\bit\b/.test(text)) return `${who} ${text.replace(/\bit\b/, event.ticket)}`;
  return `${who} ${text} on ${event.ticket}`;
}

/** "title", "title and points", "title, points and sprint". */
function listed(words: readonly string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

/**
 * An event as a line of the activity feed, split around its ticket so the ticket can be a
 * link where it falls in the sentence: "moved" CLA-12 "to In review", "commented on" CLA-12
 * ": “…”". An event with no ticket is all `before`.
 */
export function eventParts(event: Event, max = 80): { before: string; after: string } {
  const text = eventText(event, max);
  if (event.ticket === undefined) return { before: text, after: '' };
  const data = (event.data ?? {}) as Record<string, unknown>;
  // The words after the verb, such as `: “Which API?”`, follow the ticket.
  const rest = (verb: string) => (text.startsWith(verb) ? text.slice(verb.length) : '');
  switch (event.kind) {
    case 'moved':
      return { before: 'moved', after: ` ${rest('moved ')}` };
    case 'blocked':
      return { before: 'asked about', after: rest('asked') };
    case 'answered':
      return { before: 'answered the question on', after: rest('answered') };
    case 'commented':
      return { before: 'commented on', after: rest('commented') };
    case 'changes_requested':
      return { before: 'asked for changes on', after: rest('asked for changes') };
    case 'verified':
      return { before: 'ran the checks on', after: data.passed === true ? ': passed' : ': failed' };
    case 'assigned':
      return typeof data.assignee === 'string'
        ? { before: 'assigned', after: ` to ${actorName(data.assignee)}` }
        : { before: 'unassigned', after: '' };
    case 'updated': {
      const fields = Array.isArray(data.fields)
        ? (data.fields as unknown[]).filter((field): field is string => typeof field === 'string')
        : [];
      // An edit that recorded its values or a reason says them after the ticket (D-161).
      if (record(data.from) !== undefined || typeof data.why === 'string') {
        return { before: 'edited', after: `: ${rest('edited ')}` };
      }
      return fields.length === 0
        ? { before: 'edited', after: '' }
        : { before: `edited the ${listed(fields).replaceAll('_', ' ')} of`, after: '' };
    }
    case 'renumbered':
      return { before: 'renumbered', after: rest('renumbered') };
    case 'attached':
      return { before: `${text} to`, after: '' };
    case 'synced': {
      // A branch's name may hold the word "it", so the ticket goes where this sentence says.
      const at = text.endsWith(' it') ? text.length - ' it'.length : text.indexOf(' it ');
      return at === -1
        ? { before: `${text} on`, after: '' }
        : { before: text.slice(0, at), after: text.slice(at + ' it'.length) };
    }
    case 'run_finished': {
      const colon = text.indexOf(': ');
      return colon === -1
        ? { before: `${text} on`, after: '' }
        : { before: `${text.slice(0, colon)} on`, after: text.slice(colon) };
    }
    default: {
      const verb = TAKES_TICKET[event.kind];
      if (verb !== undefined) return { before: verb, after: rest(eventText(event, max, false)) };
      // "made it depend on CLA-3" puts the ticket where it says "it", and "took away its
      // dependency" where it says "its".
      const it = /\b(it|its)\b/.exec(text);
      if (it !== null) {
        const tail = text.slice(it.index + (it[1] as string).length).trimStart();
        const after = it[1] === 'its' ? `’s ${tail}` : ` ${tail}`;
        return { before: text.slice(0, it.index).trimEnd(), after: after.trimEnd() };
      }
      return { before: `${text} on`, after: '' };
    }
  }
}

/**
 * What the agent holding a card is doing: its newest event, unless that is a checkpoint, when
 * the handoff it saved says more than "saved a checkpoint" does.
 */
export function liveLine(card: Card, event: Event | undefined): string | undefined {
  const handoff = card.handoff
    ?.split('\n')
    .find((line) => line.trim() !== '')
    ?.trim();
  if (event === undefined) return handoff;
  if (event.kind === 'checkpointed' && handoff !== undefined) return handoff;
  return eventText(event, 90);
}
