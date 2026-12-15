/** Shared projection for the full and batched `ticket.get` read. */
import { parseCriteria } from '../format/body.js';
import type { TicketLookup } from '../model/board.js';
import type { Event, Ticket } from '../model/types.js';
import { unmetDependencies } from '../rules/deps.js';
import { epicProgress } from '../rules/epics.js';
import { codeOf } from '../rules/sync.js';

export interface TicketDetailIndex {
  dependentsByDependency: ReadonlyMap<string, readonly Ticket[]>;
  epicChildrenByParent: ReadonlyMap<string, readonly Ticket[]>;
  syncedEventsByTicket: ReadonlyMap<string, readonly Event[]>;
}

/** Build reverse lookups once for one set of ticket records and one effective activity log. */
export function indexTicketDetails(
  liveTickets: Iterable<Ticket>,
  events: readonly Event[],
): TicketDetailIndex {
  const dependentsByDependency = new Map<string, Ticket[]>();
  const epicChildrenByParent = new Map<string, Ticket[]>();
  for (const ticket of liveTickets) {
    for (const dependency of ticket.depends_on) {
      const children = dependentsByDependency.get(dependency) ?? [];
      children.push(ticket);
      dependentsByDependency.set(dependency, children);
    }
    if (ticket.epic !== undefined) {
      const children = epicChildrenByParent.get(ticket.epic) ?? [];
      children.push(ticket);
      epicChildrenByParent.set(ticket.epic, children);
    }
  }
  const syncedEventsByTicket = new Map<string, Event[]>();
  for (const event of events) {
    if (event.kind !== 'synced' || event.ticket === undefined) continue;
    const ticketEvents = syncedEventsByTicket.get(event.ticket) ?? [];
    ticketEvents.push(event);
    syncedEventsByTicket.set(event.ticket, ticketEvents);
  }
  return { dependentsByDependency, epicChildrenByParent, syncedEventsByTicket };
}

/** The exact value shape returned by `ticket.get`, shared with `ticket.get_many`. */
export function projectTicketDetail(
  ticket: Ticket,
  archived: boolean,
  lookup: TicketLookup,
  index: TicketDetailIndex,
) {
  const result = {
    ticket,
    archived,
    waiting_for: unmetDependencies(ticket, lookup),
    blocks: (index.dependentsByDependency.get(ticket.id) ?? []).map((other) => other.id),
    criteria: parseCriteria(ticket.body),
    code: codeOf(index.syncedEventsByTicket.get(ticket.id) ?? [], ticket.id),
  };
  const children = index.epicChildrenByParent.get(ticket.id);
  return ticket.type === 'epic' ? { ...result, progress: epicProgress(children ?? []) } : result;
}
