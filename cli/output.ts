/**
 * What each command prints when it succeeds, as readable text. `--json` prints the
 * operation's result instead, unchanged, so scripts never parse this text.
 *
 * A write says what changed in one line and, where it helps, what to do next. `--quiet`
 * keeps the line that answers the command (`add -q` prints only the new id) and drops the
 * rest.
 */
import { contextMarkdown, oneLine } from '../library/context/render.js';
import { underTitle } from '../library/format/body.js';
import type { Plan } from '../library/model/plan.js';
import type { Event, Release, Sprint, Ticket, View } from '../library/model/types.js';
import type { ContextPack } from '../library/ops/context.js';
import type { NoteOut, NoteSummary, PageOut, PageSummary } from '../library/ops/knowledge.js';
import type { PlanApplied, PlanShown, PlanSummary } from '../library/ops/plan.js';
import type { TemplateOut } from '../library/ops/templates.js';
import type { ProgramProjection } from '../library/program/projection.js';
import type { TicketCode } from '../library/rules/sync.js';
import type { CommandSpec } from './commands.js';
import { appliedLines, editedLines, planLines, planListLines } from './plan-print.js';
import {
  colourPriority,
  colourStatus,
  eventTable,
  heading,
  indent,
  type Printer,
  plural,
  statusWord,
  table,
  ticketLine,
  ticketTable,
  when,
} from './print.js';
import type { Context } from './run.js';

type Value = Record<string, unknown>;

const LINK_WORDS: Record<string, [string, string]> = {
  depends_on: ['depends on', 'no longer depends on'],
  relates: ['relates to', 'no longer relates to'],
  duplicates: ['duplicates', 'no longer duplicates'],
};

/** The readable output of a command that runs one operation. */
export function readable(
  context: Context,
  spec: CommandSpec,
  input: Value,
  value: Value,
  changed = true,
): string[] {
  const pr = context.printer;
  const p = pr.paint;
  const quiet = context.globals.quiet;
  const ticket = value.ticket as Ticket | undefined;
  const hint = (line: string): string[] => (quiet ? [] : [p.dim(line)]);
  // A write that found the ticket already as asked says so, rather than claiming it acted.
  if (!changed && ticket !== undefined && spec.name !== 'add') {
    return [`Nothing to do: ${ticketLine(pr, ticket)} is already that way.`];
  }
  switch (spec.name) {
    case 'program':
      return value.exists === false
        ? ['No program portfolio file exists on this board; the inventory is unknown.']
        : [
            'Program portfolio (inventory completeness is recorded per item):',
            JSON.stringify(value.program, null, 2),
          ];
    case 'program view list': {
      const entries = value.views as Array<{
        view: { name: string; query: string; sort?: { key: string; direction: string } };
      }>;
      const diagnostics = value.diagnostics as Array<{ file_name: string; message: string }>;
      const total = Number(value.total_files ?? entries.length);
      const checked = Number(value.checked_files ?? total);
      const omitted = Number(value.omitted_files ?? 0);
      const lines =
        entries.length === 0
          ? ['There are no readable saved Program views.']
          : [
              ...table(
                entries.map(({ view }) => [
                  p.bold(oneLine(view.name)),
                  oneLine(view.query) || '(all recorded items)',
                  view.sort === undefined
                    ? ''
                    : `${view.sort.key}:${view.sort.direction}`,
                ]),
                pr.columns,
                1,
              ),
            ];
      lines.push(`${checked} of ${total} saved Program view files checked; ${omitted} omitted by the 100-file limit.`);
      for (const diagnostic of diagnostics) {
        lines.push(`Could not use ${oneLine(diagnostic.file_name)}: ${oneLine(diagnostic.message)}`);
      }
      return lines;
    }
    case 'program view save': {
      const view = value.view as { name: string; query: string; sort?: { key: string; direction: string } };
      const status = value.unchanged === true ? 'already up to date' : 'saved';
      const query = view.query === '' ? 'all recorded Program items' : oneLine(view.query);
      const sort = view.sort === undefined ? '' : `; Table sort ${view.sort.key}:${view.sort.direction}`;
      return [`Program view ${oneLine(view.name)} ${status}: ${query}${sort}.`];
    }
    case 'program view delete':
      return value.deleted === true
        ? [`Deleted Program view ${oneLine(String(input.name ?? ''))}.`]
        : [`There is no saved Program view named ${oneLine(String(input.name ?? ''))}.`];
    case 'program project': {
      const projection = value as unknown as ProgramProjection;
      const lines = [
        `Program projection for ${oneLine(projection.board_key)}: ${projection.projected_items} of ${projection.total_items} recorded items included; ${projection.omitted_items} omitted.`,
        'Linked ticket fields below come from this selected Clara board. The saved portfolio and tickets were not changed.',
      ];
      if (!projection.exists || projection.total_items === 0) {
        lines.push('The recorded portfolio is empty; inventory completeness is unknown.');
      }
      for (const item of projection.items) {
        const record = projection.program.items.find(({ id }) => id === item.item_id);
        const ticket = item.ticket;
        const label = record === undefined ? '' : oneLine(record.title);
        const detail =
          ticket === undefined
            ? `${label === '' ? '' : `: ${label}`}${item.reason === undefined ? '' : ` (${item.reason})`}`
            : `: ${oneLine(ticket.id)} ${oneLine(ticket.title)} [${oneLine(ticket.status)}; ${oneLine(ticket.assignee ?? 'unassigned')}]${item.snapshot_diff.includes('title') && label !== '' ? ` (recorded title: ${label})` : ''}`;
        lines.push(
          `  ${oneLine(item.item_id)}: ${item.state}${item.reference_id === null ? '' : ` (${oneLine(item.reference_id)})`}${detail}`,
        );
      }
      if (!projection.all_recorded_items_projected) {
        lines.push(
          'This is a bounded projection of recorded items, not a complete portfolio inventory.',
        );
      }
      return lines;
    }
    case 'add': {
      const created = ticket as Ticket;
      if (quiet) return [created.id];
      return [`Created ${ticketLine(pr, created)}`, ...hint(`Next: clara show ${created.id}`)];
    }
    case 'show':
      return showTicket(pr, value);
    case 'context':
      return contextMarkdown(value as unknown as ContextPack).split('\n');
    case 'list':
    case 'next':
      return listTickets(context, value, spec.name === 'next');
    case 'edit':
      return [`Updated ${ticketLine(pr, ticket as Ticket)}`];
    case 'move':
    case 'release':
    case 'answer':
    case 'approve':
    case 'request-changes':
    case 'reject':
    case 'complete':
    case 'claim':
      return [
        `${pastTense(spec.name)} ${ticketLine(pr, ticket as Ticket)}`,
        ...nextStep(spec.name, ticket as Ticket, hint),
      ];
    case 'assign': {
      const t = ticket as Ticket;
      return [
        t.assignee
          ? `${p.bold(t.id)} is assigned to ${t.assignee}.`
          : `${p.bold(t.id)} has no assignee now.`,
      ];
    }
    case 'block': {
      const t = ticket as Ticket;
      return [
        `${p.bold(t.id)} is ${colourStatus(p, 'blocked')}: ${t.blocked_question ?? t.blocked_reason ?? ''}`,
        ...hint(`A person answers with: clara answer ${t.id} <answer>`),
      ];
    }
    case 'comment':
      return [`Commented on ${p.bold((ticket as Ticket).id)}.`];
    case 'checkpoint':
      return [`Saved a checkpoint on ${p.bold((ticket as Ticket).id)}.`];
    case 'link':
    case 'unlink': {
      const words = LINK_WORDS[String(input.kind)] ?? [
        String(input.kind),
        `no longer ${String(input.kind)}`,
      ];
      // A bare number names a ticket of this board, as it did for the operation.
      const id = (ticket as Ticket).id;
      const raw = String(input.target).trim();
      const target = /^[0-9]+$/.test(raw)
        ? `${id.slice(0, id.lastIndexOf('-'))}-${Number(raw)}`
        : raw.toUpperCase();
      return [
        `${p.bold((ticket as Ticket).id)} ${spec.name === 'link' ? words[0] : words[1]} ${target}.`,
      ];
    }
    case 'rank':
      return [`Ranked ${p.bold((ticket as Ticket).id)}.`];
    case 'archive':
      return [
        `Archived ${ticketLine(pr, ticket as Ticket)}`,
        ...hint(`Bring it back with: clara restore ${(ticket as Ticket).id}`),
      ];
    case 'restore':
      return [`Restored ${ticketLine(pr, ticket as Ticket)}`];
    case 'undo': {
      const tickets = value.tickets as string[];
      const on = tickets.length > 0 ? ` on ${tickets.join(', ')}` : '';
      return [
        `Undid ${value.op as string}${on}: ${plural(value.events as number, 'event')} reversed.`,
      ];
    }
    case 'inbox':
      return inbox(pr, value);
    case 'log':
      return log(pr, value);
    case 'status':
      return status(pr, value);
    case 'migrate':
      return migrate(pr, input, value);
    default:
      return groupOutput(context, spec, input, value, hint);
  }
}

function pastTense(command: string): string {
  return (
    {
      move: 'Moved',
      release: 'Released',
      answer: 'Answered',
      approve: 'Approved',
      'request-changes': 'Asked for changes on',
      reject: 'Rejected',
      complete: 'Completed',
      claim: 'Claimed',
    }[command] ?? command
  );
}

function nextStep(command: string, ticket: Ticket, hint: (line: string) => string[]): string[] {
  if (command === 'claim') {
    return hint(`When it is done: clara complete ${ticket.id} "<what you did>"`);
  }
  if (command === 'complete' && ticket.status === 'in_review') {
    return hint(`A reviewer approves with: clara approve ${ticket.id}`);
  }
  if (command === 'complete' && ticket.status === 'done') {
    // review.mode gates: the checks passed on the commit handed in, and Clara approved it.
    return ['Its checks passed, so Clara approved it.'];
  }
  return [];
}

function showTicket(pr: Printer, value: Value): string[] {
  const p = pr.paint;
  const t = value.ticket as Ticket & { body: string };
  const facts = [
    t.type,
    colourPriority(p, t.priority),
    colourStatus(p, t.status),
    ...(t.assignee ? [t.assignee] : []),
    ...(value.archived ? [p.yellow('archived')] : []),
  ];
  const lines = [`${p.bold(t.id)}  ${p.bold(t.title)}`, facts.join(p.dim(' · '))];
  const details: [string, string | undefined][] = [
    ['Labels', t.labels.length > 0 ? t.labels.join(', ') : undefined],
    ['Points', t.points === undefined ? undefined : String(t.points)],
    ['Epic', t.epic],
    ['Parent', t.parent],
    ['Sprint', t.sprint],
    ['Release', t.release],
    ['Due', t.due],
    ['Branch', t.branch],
    ['PR', t.pr],
    ['Repositories', t.repos === undefined ? undefined : t.repos.join(', ')],
    ['Waiting for', (value.waiting_for as string[]).join(', ') || undefined],
    ['Blocks', (value.blocks as string[]).join(', ') || undefined],
  ];
  const shown = details.filter((row): row is [string, string] => row[1] !== undefined);
  if (shown.length > 0) {
    lines.push(
      '',
      ...table(
        shown.map(([name, text]) => [p.dim(name), text]),
        pr.columns,
        1,
      ),
    );
  }
  if (t.status === 'blocked') {
    lines.push('', `${p.red('Blocked')}: ${t.blocked_reason ?? ''}`);
    if (t.blocked_question) lines.push(`${p.bold('Question')}: ${t.blocked_question}`);
  }
  const progress = value.progress as { done: number; total: number; percent: number } | undefined;
  if (progress !== undefined) {
    lines.push(
      '',
      `${p.dim('Progress')}  ${progress.done} of ${progress.total} done (${progress.percent}%)`,
    );
  }
  lines.push(...codeLines(pr, t.id, value.code as TicketCode | undefined));
  const body = t.body.trim();
  if (body !== '') lines.push('', ...body.split('\n'));
  lines.push('', p.dim(`Created ${when(t.created)} · updated ${when(t.updated)} (UTC)`));
  return lines;
}

/** The commits and branches `clara sync` linked to a ticket, newest commit first. */
function codeLines(pr: Printer, id: string, code: TicketCode | undefined): string[] {
  if (code === undefined || code.commit_count + code.branches.length === 0) return [];
  const p = pr.paint;
  const lines = [''];
  if (code.branches.length > 0) {
    lines.push(
      `${p.dim(code.branches.length === 1 ? 'Branch' : 'Branches')}  ${code.branches.join(', ')}`,
    );
  }
  if (code.commit_count > 0) {
    lines.push(`${p.dim('Commits')}  ${code.commit_count}`);
    lines.push(
      ...table(
        code.commits.map((commit) => [
          p.dim(commit.sha.slice(0, 7)),
          commit.subject,
          p.dim(commit.author),
        ]),
        pr.columns - 2,
        1,
      ).map((row) => `  ${row}`),
    );
    const older = code.commit_count - code.commits.length;
    if (older > 0) lines.push(p.dim(`  and ${older} older: git log --grep=${id}`));
  }
  return lines;
}

function listTickets(context: Context, value: Value, next: boolean): string[] {
  const pr = context.printer;
  const p = pr.paint;
  const tickets = value.tickets as Ticket[];
  if (tickets.length === 0) {
    if (next) {
      return [
        'Nothing is ready to pick up.',
        ...(context.globals.quiet
          ? []
          : [
              p.dim(
                'Tickets in todo with nothing left to wait for show up here. See them all with: clara board',
              ),
            ]),
      ];
    }
    return ['No tickets match.'];
  }
  const lines = ticketTable(pr, tickets);
  if (context.globals.quiet) return lines;
  const count = (next ? (value.ready as number) : (value.count as number)) ?? tickets.length;
  if (next) {
    const more = count - tickets.length;
    const take = `${tickets.length === 1 ? 'Take it' : 'Take one'} with: clara claim ${tickets[0]?.id}`;
    return [
      heading(p, 'Ready to pick up', count),
      ...lines,
      p.dim(more > 0 ? `${take} · ${more} more ready: clara next -n ${count}` : take),
    ];
  }
  if (count > tickets.length) return [...lines, p.dim(`${tickets.length} of ${count} shown`)];
  return [...lines, p.dim(plural(count, 'ticket'))];
}

function inbox(pr: Printer, value: Value): string[] {
  const p = pr.paint;
  const blocked = value.blocked as Ticket[];
  const review = value.review as Ticket[];
  const mentions = value.mentions as { ticket: Ticket; event: Event }[];
  if (blocked.length + review.length + mentions.length === 0) return ['Nothing needs you.'];
  const lines: string[] = [];
  if (blocked.length > 0) {
    lines.push(heading(p, 'Questions to answer', blocked.length));
    lines.push(
      ...table(
        blocked.map((t) => [
          `  ${p.bold(t.id)}`,
          t.blocked_question ?? t.blocked_reason ?? t.title,
        ]),
        pr.columns,
        1,
      ),
    );
  }
  if (review.length > 0) {
    if (lines.length > 0) lines.push('');
    lines.push(heading(p, 'Waiting for review', review.length));
    lines.push(
      ...table(
        review.map((t) => [`  ${p.bold(t.id)}`, t.title, t.assignee ?? '']),
        pr.columns,
        1,
      ),
    );
  }
  if (mentions.length > 0) {
    if (lines.length > 0) lines.push('');
    lines.push(heading(p, 'Mentions', mentions.length));
    lines.push(
      ...table(
        mentions.map(({ ticket, event }) => [
          `  ${p.bold(ticket.id)}`,
          event.actor,
          String((event.data as { text?: string } | undefined)?.text ?? '').split('\n')[0] ?? '',
        ]),
        pr.columns,
        2,
      ),
    );
  }
  return lines;
}

function log(pr: Printer, value: Value): string[] {
  const events = value.events as Event[];
  if (events.length === 0) return ['Nothing has happened yet.'];
  const lines = eventTable(pr, events);
  if (value.more)
    lines.push(pr.paint.dim('Older events not shown. Show more with: clara log -n 200'));
  return lines;
}

function status(pr: Printer, value: Value): string[] {
  const p = pr.paint;
  const counts = value.counts as Record<string, number>;
  const review = value.review as { mode: string; reviewer: string | null };
  const lines = [`${p.bold(value.name as string)} ${p.dim(`(${value.key as string})`)}`, ''];
  const rows = Object.entries(counts).map(([name, count]) => [
    `  ${colourStatus(p, name)}`,
    String(count),
  ]);
  lines.push(heading(p, 'Tickets', value.tickets as number), ...table(rows, pr.columns, 0));
  if ((value.archived as number) > 0)
    lines.push(p.dim(`  and ${value.archived as number} archived`));
  const sprint = value.active_sprint as Sprint | undefined;
  lines.push(
    '',
    `${p.bold('Sprint')}   ${sprint ? `${sprint.id} ${sprint.name}${sprint.end ? p.dim(`, ends ${sprint.end}`) : ''}` : p.dim('none active')}`,
  );
  lines.push(
    `${p.bold('Review')}   ${review.mode}${review.reviewer ? ` by ${review.reviewer}` : ''}`,
  );
  const checks = value.checks as string[];
  lines.push(`${p.bold('Checks')}   ${checks.length > 0 ? checks.join(', ') : p.dim('none')}`);
  const people = value.people as string[];
  lines.push(
    `${p.bold('People')}   ${people.length > 0 ? people.join(', ') : p.dim('none listed')}`,
  );
  const problems = value.problems as { path: string; message: string }[];
  if (problems.length > 0) {
    lines.push(
      '',
      `${p.yellow(plural(problems.length, 'file'))} cannot be read. Run ${p.bold('clara doctor')} for how to fix them.`,
    );
  }
  return lines;
}

function migrate(pr: Printer, input: Value, value: Value): string[] {
  const p = pr.paint;
  const steps = value.steps as string[];
  if (steps.length === 0) return [`The board is already at format version ${value.to as number}.`];
  const verb = input.dry_run ? 'Would upgrade' : 'Upgraded';
  return [
    `${verb} the board from format version ${value.from as number} to ${value.to as number}:`,
    ...steps.map((step) => `  ${step}`),
    p.dim(
      `${plural((value.files as string[]).length, 'file')} ${input.dry_run ? 'would change' : 'changed'}.`,
    ),
  ];
}

/** Sprints, releases and views. */
function groupOutput(
  context: Context,
  spec: CommandSpec,
  input: Value,
  value: Value,
  hint: (line: string) => string[],
): string[] {
  const pr = context.printer;
  const quiet = context.globals.quiet;
  const p = pr.paint;
  const sprint = value.sprint as Sprint | undefined;
  const release = value.release as Release | undefined;
  switch (spec.name) {
    case 'sprint create':
      return [
        `Created sprint ${p.bold(sprintName(sprint as Sprint))}`,
        ...hint(`Start it with: clara sprint start ${(sprint as Sprint).id}`),
      ];
    case 'sprint edit':
      return [`Updated sprint ${p.bold(sprintName(sprint as Sprint))}`];
    case 'sprint start':
      return [
        `Started sprint ${p.bold(sprintName(sprint as Sprint))}${sprint?.end ? p.dim(`, ends ${sprint.end}`) : ''}`,
      ];
    case 'sprint close': {
      const s = sprint as Sprint;
      const result = s.result;
      const lines = [`Closed sprint ${p.bold(sprintName(s))}`];
      if (result !== undefined) {
        lines.push(
          `  ${plural(result.done.length, 'ticket')} done, ${plural(result.points, 'point')}`,
        );
        if (result.returned.length > 0)
          lines.push(
            `  ${plural(result.returned.length, 'ticket')} not finished: ${result.returned.join(', ')}`,
          );
      }
      return lines;
    }
    case 'sprint show': {
      const s = sprint as Sprint;
      const tickets = value.tickets as Ticket[];
      const lines = [
        `${p.bold(sprintName(s))} ${p.dim(`(${s.status})`)}`,
        ...(s.goal ? [s.goal] : []),
        p.dim(
          [s.start && `from ${s.start}`, s.end && `to ${s.end}`].filter(Boolean).join(' ') ||
            'no dates set',
        ),
        '',
        tickets.length === 0
          ? `No tickets in it yet. Add one with: clara edit <id> --sprint ${s.id}`
          : `${value.done as number} of ${plural(tickets.length, 'ticket')} done · ${value.points_done as number} of ${plural(value.points as number, 'point')}`,
      ];
      if (tickets.length > 0) lines.push('', ...ticketTable(pr, tickets));
      return lines;
    }
    case 'sprint list': {
      const sprints = value.sprints as (Sprint & {
        tickets: number;
        done: number;
        points: number;
      })[];
      if (sprints.length === 0)
        return [
          'There are no sprints yet.',
          ...hint('Create one with: clara sprint create "<name>"'),
        ];
      return table(
        sprints.map((s) => [
          p.bold(s.id),
          s.status === 'active' ? p.green(s.status) : s.status,
          s.name,
          `${s.done}/${s.tickets} done`,
          s.end ? p.dim(`ends ${s.end}`) : '',
        ]),
        pr.columns,
        2,
      );
    }
    case 'release create':
      return [
        `Created release ${p.bold((release as Release).id)}${release?.date ? p.dim(`, planned for ${release.date}`) : ''}`,
      ];
    case 'release ship':
      return [
        `Shipped ${p.bold((release as Release).id)}${release?.released ? p.dim(` on ${release.released}`) : ''}`,
      ];
    case 'release list': {
      const releases = value.releases as (Release & { tickets: number; done: number })[];
      if (releases.length === 0)
        return [
          'There are no releases yet.',
          ...hint('Create one with: clara release create v0.1.0'),
        ];
      return table(
        releases.map((r) => [
          p.bold(r.id),
          r.status === 'released' ? p.green(r.status) : r.status,
          r.name ?? '',
          `${r.done}/${r.tickets} done`,
          r.released ?? r.date ?? '',
        ]),
        pr.columns,
        2,
      );
    }
    case 'routine list': {
      const routines = value.routines as Due[];
      if (routines.length === 0)
        return [
          'The board has no routines.',
          ...hint('Add them to `routines` in .clara/config.json; FORMAT.md says how.'),
        ];
      return table(
        routines.map((r) => [
          p.bold(r.name),
          r.every,
          r.title,
          r.ticket === null ? p.yellow(`due ${r.occurrence}`) : `${r.ticket} for ${r.occurrence}`,
          p.dim(`next ${r.next}`),
        ]),
        pr.columns,
        2,
      );
    }
    case 'routine run': {
      const created = value.created as Due[];
      const existing = value.existing as Due[];
      const dry = value.dry_run === true;
      const lines = created.map((r) =>
        dry
          ? `Would create ${p.bold(r.title)} for ${r.name} (${r.occurrence})`
          : `Created ${p.bold(r.ticket ?? '')} ${r.title} ${p.dim(`for ${r.name}, ${r.occurrence}`)}`,
      );
      if (created.length === 0) {
        lines.push(
          existing.length === 0
            ? 'The board has no routines.'
            : 'Nothing is due: every routine has its ticket.',
        );
      } else if (existing.length > 0 && !quiet) {
        lines.push(p.dim(`${plural(existing.length, 'other routine')} already had its ticket.`));
      }
      return lines;
    }
    case 'view list': {
      const views = value.views as View[];
      if (views.length === 0)
        return [
          'There are no saved views.',
          ...hint('Save one with: clara view save mine assignee:me is:open'),
        ];
      return table(
        views.map((v) => [p.bold(v.name), v.query, p.dim(v.layout)]),
        pr.columns,
        1,
      );
    }
    case 'templates': {
      const templates = value.templates as TemplateOut[];
      if (templates.length === 0)
        return [
          'There are no ticket templates.',
          ...hint(
            'Add one as .clara/templates/bug.md, with the front matter of a ticket and a body. See docs/FORMAT.md.',
          ),
        ];
      return [
        ...table(
          templates.map((t) => [
            p.bold(t.name),
            [t.type, t.priority, t.points === undefined ? undefined : `${t.points} pt`]
              .filter((part) => part !== undefined)
              .join(' '),
            t.labels.join(', '),
            p.dim(`.clara/${t.path}`),
          ]),
          pr.columns,
          1,
        ),
        ...hint(`Use one with: clara add "Title" --template ${templates[0]?.name}`),
      ];
    }
    case 'view save': {
      const view = value.view as View;
      return [
        `Saved view ${p.bold(view.name)}: ${view.query}`,
        ...hint(`Use it with: clara list --view ${view.name}`),
      ];
    }
    case 'view delete':
      return [`Deleted view ${p.bold(String((value.deleted as string | undefined) ?? ''))}.`];
    case 'docs list': {
      const notes = value.notes as NoteSummary[];
      if (notes.length === 0) {
        return [
          input.status === 'draft'
            ? 'No playbook or decision is waiting for you.'
            : 'There are no playbooks or decisions yet.',
          ...hint(
            'Write one in .clara/playbooks/<name>.md or .clara/docs/decisions/<name>.md, or propose one: clara docs propose playbook "How to run the migrations" --body "…"',
          ),
        ];
      }
      return table(
        notes.map((note) => [
          note.status === 'draft' ? p.yellow('draft') : p.dim('accepted'),
          note.kind,
          p.bold(note.name),
          note.title,
        ]),
        pr.columns,
        3,
      );
    }
    case 'docs show':
      return noteLines(pr, value.note as NoteOut);
    case 'docs pages': {
      const pages = value.pages as PageSummary[];
      if (pages.length === 0) {
        return [
          'There are no pages in .clara/docs yet.',
          ...hint(
            'Write how this project works in .clara/docs/conventions.md, and every agent’s context pack carries it. Specs and retros go beside it.',
          ),
        ];
      }
      return table(
        pages.map((page) => [
          p.bold(page.name),
          page.title,
          page.in_context ? p.dim('in every context pack') : '',
        ]),
        pr.columns,
        1,
      );
    }
    case 'docs page': {
      const page = value.page as PageOut;
      return [
        p.bold(page.title),
        p.dim(`.clara/${page.path}`),
        ...(page.in_context
          ? ['Every agent’s context pack carries this page, cut to fit when it is long.']
          : []),
        '',
        ...underTitle(page.body, page.title).split('\n'),
      ];
    }
    case 'brain': {
      // A page the board makes from its tickets, or a file a note names, is not a written note.
      const notes = (
        value.notes as { path: string; kind: string; links: string[]; virtual?: true }[]
      ).filter((note) => note.virtual !== true && note.kind !== 'code');
      const folders = value.folders as { folder: string; holds: string }[];
      const project = value.project as { name: string };
      if (notes.length === 0) {
        return [
          `${project.name} has no notes yet.`,
          ...hint('Start its second brain with: clara brain init'),
        ];
      }
      const linked = new Set(notes.flatMap((note) => note.links));
      const alone = notes.filter((note) => note.links.length === 0 && !linked.has(note.path));
      const rows: string[][] = [];
      const top = notes.filter((note) => !note.path.includes('/'));
      if (top.length > 0)
        rows.push([p.bold('.'), String(top.length), 'Home, the brief and loose notes']);
      for (const folder of folders) {
        const count = notes.filter(
          (note) =>
            note.path.startsWith(`${folder.folder}/`) &&
            !folders.some(
              (other) =>
                other.folder.length > folder.folder.length &&
                other.folder.startsWith(`${folder.folder}/`) &&
                note.path.startsWith(`${other.folder}/`),
            ),
        ).length;
        if (count > 0) rows.push([p.bold(folder.folder), String(count), folder.holds]);
      }
      return [
        `${p.bold(project.name)}: ${notes.length} notes, ${linked.size} linked to.`,
        ...table(rows, pr.columns, 2),
        ...(alone.length === 0
          ? []
          : [p.dim(`${alone.length} link to nothing and nothing links to them.`)]),
      ];
    }
    case 'brain init': {
      const written = value.written as string[];
      if (written.length === 0) return ['The second brain is already started. Nothing changed.'];
      return [
        ...written.map((path) => `Wrote .clara/${path}`),
        ...hint('Open it with `clara serve`, or open .clara as a vault in Obsidian.'),
      ];
    }
    case 'brain lint': {
      const findings = value.findings as { kind: string; path: string; note: string }[];
      const total = value.total as number;
      if (total === 0) return ['The brain is in order: nothing to fix.'];
      if (quiet) return findings.map((finding) => `${finding.kind}\t${finding.path}`);
      return [
        `${total} ${total === 1 ? 'thing' : 'things'} to fix.`,
        ...findings.map(
          (finding) => `${p.bold(finding.path)}  ${p.dim(finding.kind)}  ${finding.note}`,
        ),
        ...(total > findings.length
          ? [p.dim(`${total - findings.length} more; pass --limit to see them.`)]
          : []),
      ];
    }
    case 'brain index': {
      if (quiet) return [value.path as string];
      const pages = value.pages as number;
      if (value.changed !== true) {
        return [
          `.clara/${value.path as string} already lists all ${pages} pages. Nothing changed.`,
        ];
      }
      return [
        `Wrote .clara/${value.path as string}: ${pages} ${pages === 1 ? 'page' : 'pages'}, and an entry in log.md.`,
      ];
    }
    case 'brain search': {
      const hits = value.hits as { path: string; title: string; snippet: string }[];
      if (hits.length === 0) return ['No note matches.'];
      return hits.flatMap((hit) => [
        `${p.bold(hit.path)}  ${hit.title}`,
        p.dim(`  ${hit.snippet}`),
      ]);
    }
    case 'brain read': {
      const note = value.note as { path: string };
      const named = (links: { path: string }[]) =>
        links.map((link) => link.path).join(', ') || 'none';
      const where = note.path.startsWith('@')
        ? `${note.path}  read only`
        : value.version === undefined
          ? `.clara/${note.path}  no page yet`
          : `.clara/${note.path}  version ${value.version as string}`;
      return [
        p.dim(where),
        p.dim(`Links to: ${named(value.links as { path: string }[])}`),
        p.dim(`Linked from: ${named(value.backlinks as { path: string }[])}`),
        '',
        ...(value.text as string).replace(/\n$/, '').split('\n'),
      ];
    }
    case 'brain write': {
      if (quiet) return [value.path as string];
      if (value.changed !== true)
        return [`.clara/${value.path as string} already says that. Nothing changed.`];
      return [`${value.created === true ? 'Wrote' : 'Saved'} .clara/${value.path as string}`];
    }
    case 'docs propose': {
      const note = value.note as NoteSummary;
      if (quiet) return [note.name];
      return [
        `Proposed the ${note.kind} "${note.title}" as a draft, in .clara/${note.path}.`,
        ...hint(`A person accepts it with: clara docs accept ${note.kind} ${note.name}`),
      ];
    }
    case 'docs accept': {
      const note = value.note as NoteSummary;
      if (value.changed === false) {
        return [`Nothing to do: the ${note.kind} ${p.bold(note.name)} is already accepted.`];
      }
      return [
        `Accepted the ${note.kind} "${note.title}".`,
        ...hint('It reaches the context pack of every ticket it bears on.'),
      ];
    }
    case 'docs reject': {
      const note = value.note as NoteSummary;
      return [`Rejected the draft ${note.kind} "${note.title}"; git history keeps its text.`];
    }
    case 'plan show':
      return planLines(pr, value as unknown as PlanShown, quiet);
    case 'plan list': {
      const plans = value.plans as PlanSummary[];
      if (plans.length === 0) {
        return [
          input.status === undefined
            ? 'There are no plans yet.'
            : `No plan is ${input.status === 'review' ? 'waiting for review' : input.status}.`,
          ...hint('Run clara plan, and an agent proposes one from the idea.'),
        ];
      }
      return planListLines(pr, plans);
    }
    case 'plan edit':
      return editedLines(pr, value as unknown as PlanShown, String(input.item));
    case 'plan apply':
      return appliedLines(pr, value as unknown as PlanApplied, quiet);
    case 'plan discard': {
      const plan = value.plan as Plan;
      if (value.changed === false)
        return [`Nothing to do: the plan ${plan.id} is already discarded.`];
      return [
        `Discarded the plan ${plan.id}; it stays in .clara/.local/plans until you delete it.`,
        ...hint('For a new one, run clara plan.'),
      ];
    }
    default:
      return [JSON.stringify(value, null, 2)];
  }
}

/** A playbook or decision in full: what it is, where it stands, what it is about, then its text. */
function noteLines(pr: Printer, note: NoteOut): string[] {
  const p = pr.paint;
  const kind = note.kind === 'decision' ? 'Decision' : 'Playbook';
  const standing =
    note.status === 'draft'
      ? `${p.yellow('Draft')}${note.proposed_by === undefined ? '' : ` from ${note.proposed_by}`}, waiting for a person: clara docs accept ${note.kind} ${note.name}`
      : `Accepted${note.accepted_by === undefined ? '' : ` by ${note.accepted_by}`}${note.accepted === undefined ? '' : ` ${when(note.accepted)}`}`;
  const about = (label: string, items: string[]) =>
    items.length === 0 ? [] : [`${p.dim(label.padEnd(8))}${items.join(', ')}`];
  return [
    p.bold(`${kind}: ${note.title}`),
    p.dim(`.clara/${note.path}`),
    standing,
    ...about('Tickets', note.tickets),
    ...about('Labels', note.labels),
    ...about('Paths', note.files),
    '',
    ...underTitle(note.body, note.title).split('\n'),
  ];
}

/** A routine as `routine.list` and `routine.run` give it. */
interface Due {
  name: string;
  title: string;
  every: string;
  occurrence: string;
  next: string;
  ticket: string | null;
}

function sprintName(sprint: Sprint): string {
  return sprint.name ? `${sprint.id} ${sprint.name}` : sprint.id;
}

export { indent, statusWord };
