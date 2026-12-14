import type { ProjectedProgramItem } from '../../../library/program/projection.js';
import type { Program, ProgramItem, ProgramSource } from '../../../library/program/model.js';

export const PROGRAM_QUERY_FIELDS = [
  'program.id',
  'program.title',
  'program.kind',
  'program.status',
  'program.health',
  'program.owner',
  'program.progress',
  'program.schedule',
  'program.source',
  'program.relationship',
  'ticket.id',
  'ticket.title',
  'ticket.type',
  'ticket.status',
  'ticket.priority',
  'ticket.assignee',
] as const;

export type ProgramQueryField = (typeof PROGRAM_QUERY_FIELDS)[number];

interface Term {
  field?: ProgramQueryField;
  value: string;
}

interface ParsedQuery {
  terms: Term[];
  error?: string;
}

type Truth = 'match' | 'no_match' | 'unknown';

export interface ProgramSelection {
  valid: boolean;
  error?: string;
  query: string;
  /** All known matches, in portfolio order. */
  matches: ProgramItem[];
  matchIds: ReadonlySet<string>;
  /** Primary-parent ancestors needed to explain matching items. */
  contextIds: ReadonlySet<string>;
  /** Items that cannot be evaluated for a ticket-specific query. */
  unknownIds: ReadonlySet<string>;
}

function parseQuery(query: string): ParsedQuery {
  const terms: Term[] = [];
  const fields = new Set<string>(PROGRAM_QUERY_FIELDS);
  let index = 0;
  while (index < query.length) {
    while (/\s/.test(query[index] ?? '')) index += 1;
    if (index >= query.length) break;

    const start = index;
    while (index < query.length && !/[\s:]/.test(query[index] ?? '')) index += 1;
    let field: ProgramQueryField | undefined;
    if (query[index] === ':') {
      const candidate = query.slice(start, index).toLowerCase();
      index += 1;
      if (!fields.has(candidate)) {
        return {
          terms,
          error: `Unknown Program search field “${candidate}”. Use one of ${PROGRAM_QUERY_FIELDS.join(', ')}.`,
        };
      }
      field = candidate as ProgramQueryField;
    } else {
      index = start;
    }

    let value = '';
    if (query[index] === '"') {
      index += 1;
      const valueStart = index;
      while (index < query.length && query[index] !== '"') index += 1;
      if (index >= query.length) return { terms, error: 'Close the quoted search value with a double quote.' };
      value = query.slice(valueStart, index);
      index += 1;
      if (index < query.length && !/\s/.test(query[index] ?? '')) {
        return { terms, error: 'Put a space after a quoted search value.' };
      }
    } else {
      const valueStart = index;
      while (index < query.length && !/\s/.test(query[index] ?? '')) index += 1;
      value = query.slice(valueStart, index);
    }
    if (value.trim() === '') return { terms, error: 'Search terms cannot be empty.' };
    terms.push({ ...(field === undefined ? {} : { field }), value: value.toLowerCase() });
  }
  return { terms };
}

function ticketIsResolved(link: ProjectedProgramItem | undefined): boolean {
  return (
    link?.ticket !== undefined &&
    (link.state === 'resolved_live' || link.state === 'resolved_archived')
  );
}

function valuesFor(
  item: ProgramItem,
  field: ProgramQueryField | undefined,
  links: ReadonlyMap<string, ProjectedProgramItem>,
  sources: ReadonlyMap<string, ProgramSource>,
  program: Program,
): readonly string[] | undefined {
  const link = links.get(item.id);
  const ticket = ticketIsResolved(link) ? link?.ticket : undefined;
  const linked = item.ticket_id != null && item.ticket_id.trim() !== '';
  const sourceValues = (item.source_ids ?? []).flatMap((id) => {
    const source = sources.get(id);
    return source === undefined
      ? [id]
      : [
          source.id,
          source.title,
          source.owner ?? '',
          source.uri ?? '',
          source.revision ?? '',
          source.observed_at ?? '',
          source.classification ?? '',
        ];
  });
  const relationships = program.relationships
    .filter((relation) => relation.from_id === item.id || relation.to_id === item.id)
    .flatMap((relation) => [relation.id, relation.kind, relation.from_id, relation.to_id]);
  const progress = item.progress == null ? [] : [String(item.progress), `${item.progress}%`];
  const schedule = [
    item.schedule_state ?? '',
    item.start_date ?? '',
    item.due_date ?? '',
  ];

  if (field === undefined) {
    return [
      item.id,
      item.kind,
      item.health ?? '',
      item.child_inventory,
      item.parent_id ?? '',
      ...progress,
      ...schedule,
      ...sourceValues,
      ...relationships,
      item.ticket_id ?? '',
      ...(linked
        ? ticket === undefined
          ? []
          : [ticket.id, ticket.title, ticket.type, ticket.status, ticket.priority, ticket.assignee ?? '']
        : [item.title, item.status ?? '', item.owner ?? '']),
    ];
  }

  if (field === 'program.id') return [item.id];
  if (field === 'program.kind') return [item.kind];
  if (field === 'program.health') return item.health === undefined ? [] : [item.health];
  if (field === 'program.progress') return progress;
  if (field === 'program.schedule') return schedule;
  if (field === 'program.source') return sourceValues;
  if (field === 'program.relationship') return relationships;
  if (field === 'program.title') return linked ? undefined : [item.title];
  if (field === 'program.status') return linked ? undefined : item.status === undefined ? [] : [item.status];
  if (field === 'program.owner') return linked ? undefined : item.owner == null ? [] : [item.owner];
  if (field === 'ticket.id') return item.ticket_id == null ? [] : [item.ticket_id, ticket?.id ?? ''];

  if (!linked) return [];
  if (ticket === undefined) return undefined;
  if (field === 'ticket.title') return [ticket.title];
  if (field === 'ticket.type') return [ticket.type];
  if (field === 'ticket.status') return [ticket.status];
  if (field === 'ticket.priority') return [ticket.priority];
  if (field === 'ticket.assignee') return ticket.assignee == null ? [] : [ticket.assignee];
  return [];
}

function evaluate(
  item: ProgramItem,
  terms: readonly Term[],
  links: ReadonlyMap<string, ProjectedProgramItem>,
  sources: ReadonlyMap<string, ProgramSource>,
  program: Program,
): Truth {
  let unknown = false;
  for (const term of terms) {
    const values = valuesFor(item, term.field, links, sources, program);
    if (values === undefined) {
      unknown = true;
      continue;
    }
    if (!values.some((value) => value.toLowerCase().includes(term.value))) return 'no_match';
  }
  return unknown ? 'unknown' : 'match';
}

function ancestorsOf(program: Program, matchIds: ReadonlySet<string>): Set<string> {
  const byId = new Map(program.items.map((item) => [item.id, item]));
  const context = new Set<string>();
  for (const matchId of matchIds) {
    const seen = new Set([matchId]);
    let cursor = byId.get(matchId);
    while (cursor?.parent_id != null && !seen.has(cursor.parent_id)) {
      const parentId = cursor.parent_id;
      seen.add(parentId);
      if (!matchIds.has(parentId)) context.add(parentId);
      cursor = byId.get(parentId);
    }
  }
  return context;
}

/**
 * Search the complete loaded Program file, never just the first projected-ticket page.
 * Ticket-specific values are searchable only when the selected-board projection resolved them.
 * Unknown links are reported separately instead of being treated as false matches.
 */
export function selectProgramItems(input: {
  program: Program;
  projection: readonly ProjectedProgramItem[];
  query: string;
}): ProgramSelection {
  const { program, query } = input;
  const parsed = parseQuery(query.trim());
  if (parsed.error !== undefined) {
    const matchIds = new Set(program.items.map((item) => item.id));
    return {
      valid: false,
      error: parsed.error,
      query,
      matches: program.items,
      matchIds,
      contextIds: new Set(),
      unknownIds: new Set(),
    };
  }

  const links = new Map(input.projection.map((entry) => [entry.item_id, entry]));
  const sources = new Map(program.sources.map((source) => [source.id, source]));
  const matches: ProgramItem[] = [];
  const matchIds = new Set<string>();
  const unknownIds = new Set<string>();
  for (const item of program.items) {
    const result = evaluate(item, parsed.terms, links, sources, program);
    if (result === 'match') {
      matches.push(item);
      matchIds.add(item.id);
    } else if (result === 'unknown') unknownIds.add(item.id);
  }
  return {
    valid: true,
    query,
    matches,
    matchIds,
    contextIds: ancestorsOf(program, matchIds),
    unknownIds,
  };
}

/** Select map nodes with matching work prioritized, then add ancestor context within the bound. */
export function mapItemsForSelection(
  program: Program,
  selection: ProgramSelection,
  limit: number,
): { program: Program; matches: ReadonlySet<string>; renderedMatches: number; context: number } {
  const selected = new Set<string>();
  const matching = selection.matches.slice(0, limit);
  for (const item of matching) selected.add(item.id);
  let context = 0;
  const byId = new Map(program.items.map((item) => [item.id, item]));
  for (const item of matching) {
    const seen = new Set([item.id]);
    let cursor = byId.get(item.id);
    while (
      cursor?.parent_id != null &&
      !seen.has(cursor.parent_id) &&
      selected.size < limit
    ) {
      const parentId = cursor.parent_id;
      seen.add(parentId);
      if (!selection.matchIds.has(parentId) && !selected.has(parentId)) {
        selected.add(parentId);
        context += 1;
      }
      cursor = byId.get(parentId);
    }
  }
  return {
    program: {
      ...program,
      items: program.items.filter((item) => selected.has(item.id)),
    },
    matches: selection.matchIds,
    renderedMatches: matching.length,
    context,
  };
}

/** Hierarchy retains all known matches plus the full primary-parent paths needed for context. */
export function hierarchyProgramForSelection(
  program: Program,
  selection: ProgramSelection,
): Program {
  const visibleIds = new Set([...selection.matchIds, ...selection.contextIds]);
  return {
    ...program,
    items: program.items.filter((item) => visibleIds.has(item.id)),
  };
}
