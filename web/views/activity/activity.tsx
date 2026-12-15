/**
 * Activity (SPEC D7): one feed of everything people and agents did, newest first, under the
 * day it happened, narrowed to one ticket or to one person or agent. The filters live in the
 * address (`#/activity?ticket=CLA-12&actor=agent:claude`), so a narrowed feed can be linked.
 * Replay shows the board at any moment the feed holds (`?at=…`, replay.tsx).
 *
 * The feed is read from the log (`activity.list`) again whenever the board changes, keeping
 * the last reading until the new one arrives, so a change made anywhere appears here without
 * a blink. Each line is plain text: the words an event carries were written by agents and
 * strangers, and the ticket shows them in full, as Markdown made safe.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Event } from '../../client/types.js';
import { lazy } from '../../components/lazy.js';
import { Button, EmptyState, Mark } from '../../components/ui.js';
import { ChevronDownIcon, CloseIcon, ReplayIcon } from '../../icons.js';
import { actorName, isAgent, plural } from '../../lib/format.js';
import { type Clara, useClara } from '../../state/context.js';
import { formatRoute } from '../../state/router.js';
import { isRefusal } from '../../state/store.js';
import type { Choice } from '../../state/ui.js';
import { CurrentTicketMembership } from '../program/membership.js';
import { useReading } from '../reading.js';
import { actorsOf, byDay, localDay, MOST, newest, PAGE } from './facts.js';
import { Line } from './line.js';
import type { ReplayFocus } from './replay.js';

const Replay = lazy(() => import('./replay.js').then((module) => module.Replay));

interface Feed {
  events: Event[];
  more: boolean;
}

function chooseTicket(clara: Clara, current: string | undefined): void {
  const choices: Choice[] = [
    {
      id: 'ticket-any',
      label: 'Any ticket',
      keywords: 'all every',
      current: current === undefined,
      run: () => clara.router.setParams({ ticket: '' }),
    },
  ];
  for (const card of clara.store.cards.value) {
    choices.push({
      id: `ticket-${card.id}`,
      label: `${card.id} ${card.title}`,
      keywords: card.id,
      current: card.id === current,
      run: () => clara.router.setParams({ ticket: card.id }),
    });
  }
  clara.ui.picker.value = {
    title: 'Show the activity of a ticket',
    placeholder: 'Find a ticket',
    choices,
  };
}

function chooseActor(clara: Clara, current: string | undefined, seen: readonly Event[]): void {
  const board = clara.store.board.value;
  const actors = actorsOf(
    board?.config.people ?? [],
    (board?.agents ?? []).map((agent) => agent.name),
    seen,
  );
  if (current !== undefined && !actors.includes(current)) actors.push(current);
  const me = clara.store.me.value;
  const choices: Choice[] = [
    {
      id: 'actor-any',
      label: 'Anyone',
      keywords: 'all everyone',
      current: current === undefined,
      run: () => clara.router.setParams({ actor: '' }),
    },
    ...actors.map((actor) => ({
      id: `actor-${actor}`,
      label: actorName(actor),
      keywords: actor,
      group: actor === 'system' ? 'Clara' : isAgent(actor) ? 'Agents' : 'People',
      icon: <Mark actor={actor} size="sm" />,
      ...(actor === me ? { hint: 'you' } : {}),
      current: actor === current,
      run: () => clara.router.setParams({ actor }),
    })),
  ];
  clara.ui.picker.value = {
    title: 'Show what one person or agent did',
    placeholder: 'Find a person or agent',
    choices,
  };
}

/** One filter: a button that opens its picker, and a way to take it off when it is on. */
function Filter({
  label,
  value,
  shown,
  onChoose,
  onClear,
}: {
  label: string;
  value: string | undefined;
  shown: string;
  onChoose: () => void;
  onClear: () => void;
}) {
  return (
    <div class={value === undefined ? 'activity-filter' : 'activity-filter activity-filter-on'}>
      <Button size="sm" onClick={onChoose}>
        <span class="activity-filter-text">
          <span class="activity-filter-label">{label}</span> {shown}
          <ChevronDownIcon />
        </span>
      </Button>
      {value === undefined ? null : (
        <Button
          size="sm"
          kind="quiet"
          icon={<CloseIcon />}
          aria-label={`Show ${label === 'Ticket' ? 'every ticket' : 'everyone'}`}
          onClick={onClear}
        />
      )}
    </div>
  );
}

export function ActivityView() {
  const clara = useClara();
  const { store, router } = clara;
  const params = router.route.value.params;
  const ticket = params.ticket === undefined || params.ticket === '' ? undefined : params.ticket;
  const actor = params.actor === undefined || params.actor === '' ? undefined : params.actor;
  const replaying = params.at !== undefined && params.at !== '';
  const version = store.board.value?.version ?? '';
  const subject = `${ticket ?? ''}|${actor ?? ''}`;
  // Older events shown for one filter are not kept for the next: it starts from a page again.
  const [paged, setPaged] = useState({ subject, limit: PAGE });
  // A replay steps through as many moments as one reading holds.
  const limit = replaying ? MOST : paged.subject === subject ? paged.limit : PAGE;
  const setLimit = (next: number) => setPaged({ subject, limit: next });
  const input: Record<string, unknown> = { limit };
  if (ticket !== undefined) input.ticket = ticket;
  if (actor !== undefined) input.actor = actor;
  const reading = useReading<Feed>(
    clara,
    subject,
    'activity.list',
    input,
    `${subject}|${limit}@${version}`,
  );
  const clear = () => router.setParams({ ticket: '', actor: '' });
  const narrowed = ticket !== undefined || actor !== undefined;
  const seen = reading === undefined || isRefusal(reading) ? [] : reading.events;
  const card = ticket === undefined ? undefined : store.byId.value.get(ticket);
  // The replay opens on its scrubber and closes back to the button that opened it.
  const focus = useRef<ReplayFocus['current']>(null);
  const replayButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (replaying || focus.current !== 'replay' || replayButton.current === null) return;
    focus.current = null;
    replayButton.current.focus();
  });
  const replay = () => {
    const moment = newest(seen);
    if (moment === undefined) return;
    focus.current = 'slider';
    router.setParams({ at: moment });
  };

  const filters = (
    <div class="activity-filters">
      <Filter
        label="Ticket"
        value={ticket}
        shown={ticket ?? 'any'}
        onChoose={() => chooseTicket(clara, ticket)}
        onClear={() => router.setParams({ ticket: '' })}
      />
      <Filter
        label="Who"
        value={actor}
        shown={actor === undefined ? 'anyone' : actorName(actor)}
        onChoose={() => chooseActor(clara, actor, seen)}
        onClear={() => router.setParams({ actor: '' })}
      />
      {card === undefined ? null : <p class="activity-subject">{card.title}</p>}
      {card === undefined || replaying ? null : (
        <CurrentTicketMembership key={card.id} id={card.id} />
      )}
      {replaying || seen.length === 0 ? null : (
        <Button
          ref={replayButton}
          size="sm"
          class="activity-replay"
          icon={<ReplayIcon />}
          onFocus={() => void Replay.preload()}
          onPointerEnter={() => void Replay.preload()}
          onClick={replay}
        >
          Replay
        </Button>
      )}
    </div>
  );

  if (reading === undefined) {
    return (
      <div class="activity" aria-busy="true">
        {filters}
      </div>
    );
  }
  if (isRefusal(reading)) {
    return (
      <div class="activity">
        {filters}
        <EmptyState
          title={reading.message}
          action={narrowed ? <Button onClick={clear}>Show everything</Button> : undefined}
        >
          {reading.hint}
        </EmptyState>
      </div>
    );
  }
  if (replaying) {
    return (
      <div class="activity">
        {filters}
        <Replay events={reading.events} more={reading.more} focus={focus} />
      </div>
    );
  }
  if (reading.events.length === 0) {
    return (
      <div class="activity">
        {filters}
        {narrowed ? (
          <EmptyState
            title="Nothing matches."
            action={<Button onClick={clear}>Show everything</Button>}
          />
        ) : (
          <EmptyState
            title="Nothing has happened yet."
            action={
              <a class="button button-secondary" href={formatRoute({ view: 'board', params: {} })}>
                Open the board
              </a>
            }
          >
            Everything people and agents do on this board shows here as it happens.
          </EmptyState>
        )}
      </div>
    );
  }

  const today = localDay(new Date(store.clock.value).toISOString());
  const groups = byDay(reading.events, today);
  const titles = store.byId.value;
  return (
    <div class="activity">
      {filters}
      {groups.map((group) => (
        <section key={group.day} class="activity-day" aria-labelledby={`day-${group.day}`}>
          <h2 class="activity-heading" id={`day-${group.day}`}>
            {group.heading}
          </h2>
          <ol class="activity-list">
            {group.events.map((event) => (
              <Line
                key={event.id}
                event={event}
                title={
                  // Narrowed to one ticket, its title is above the feed and not on each line.
                  event.ticket === undefined || ticket !== undefined
                    ? undefined
                    : titles.get(event.ticket)?.title
                }
              />
            ))}
          </ol>
        </section>
      ))}
      <div class="activity-foot">
        <p class="activity-count">
          {reading.more
            ? `The newest ${plural(reading.events.length, 'event')}.`
            : `${plural(reading.events.length, 'event')}, back to the first.`}
        </p>
        {reading.more && limit < MOST ? (
          <Button onClick={() => setLimit(Math.min(MOST, limit + PAGE))}>Show older</Button>
        ) : null}
        {reading.more && limit >= MOST ? (
          <p class="activity-count">Narrow by ticket or by who did it to see further back.</p>
        ) : null}
      </div>
    </div>
  );
}
