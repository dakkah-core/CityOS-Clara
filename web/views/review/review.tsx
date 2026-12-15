/**
 * Review (SPEC D7, "Review"; D9): the queue of work handed in, oldest first, and for the
 * ticket chosen a room with what the reviewer needs to decide: the agent's summary, the
 * criteria with what ticks them, the checks recorded on the commit handed in, the diff its
 * branch makes, and what reviewers said before. Approve, request changes and reject are the
 * panel's own (web/components/review-actions.tsx); through `clara serve`, approving lands the
 * work as `conductor.on_approve` says, and the room says which before the button is pressed.
 *
 * The summary, the checks' output and the diff are written by agents: each is shown as text,
 * never as markup, and nothing in them is run.
 */
import type { CallError, Card, Changes, ReviewRoom, Runs } from '../../client/types.js';
import { knownFor, PullRequest } from '../../components/pull-request.js';
import { ReviewActions } from '../../components/review-actions.js';
import { Actor, EmptyState, Hidden, Skeleton, Time } from '../../components/ui.js';
import {
  AlertIcon,
  ArrowLeftIcon,
  BranchIcon,
  CheckIcon,
  PullRequestIcon,
  RunIcon,
  StatusIcon,
} from '../../icons.js';
import { type DiffFile, FOLDED_LINES, splitDiff } from '../../lib/diff.js';
import { criteriaMet } from '../../lib/format.js';
import { duration } from '../../lib/runs.js';
import { useClara } from '../../state/context.js';
import { formatRoute } from '../../state/router.js';
import { isRefusal } from '../../state/store.js';
import { CurrentTicketMembership } from '../program/membership.js';
import { useReading } from '../reading.js';
import { chatWords } from '../ticket/work.js';

const reviewRoute = (ticket?: string) =>
  formatRoute({ view: 'review', params: ticket === undefined ? {} : { ticket } });

/** The work waiting for review, the one changed longest ago first, so none waits forgotten. */
export function reviewQueue(cards: Iterable<Card>): Card[] {
  return [...cards]
    .filter((card) => card.status === 'in_review')
    .sort(
      (a, b) =>
        Date.parse(a.updated) - Date.parse(b.updated) ||
        a.id.localeCompare(b.id, 'en', { numeric: true }),
    );
}

/** What approving will do with the branch, as the page can tell before it is pressed. */
function landingNote(
  how: 'pr' | 'merge' | 'none',
  branch: string | undefined,
  base: string,
  epic: string | undefined,
): string | undefined {
  if (branch === undefined || how === 'none') return undefined;
  // Under `land_per: epic`, the work waits on its epic's branch, and lands with it (D-179).
  if (epic !== undefined) {
    return `Approving merges ${branch} into clara/epic/${epic}, which lands on ${base} with ${epic}.`;
  }
  return how === 'merge'
    ? `Approving merges ${branch} into ${base} on this machine.`
    : `Approving opens a pull request for ${branch} into ${base}.`;
}

function QueueRow({ card, chosen }: { card: Card; chosen: boolean }) {
  const { store } = useClara();
  const { done, total } = card.criteria;
  return (
    <li class="queue-row">
      <a class="queue-link" href={reviewRoute(card.id)} aria-current={chosen ? 'true' : undefined}>
        <StatusIcon status={card.status} size={16} />
        <span class="queue-ticket">
          <span class="queue-id">{card.id}</span>
          <span class="queue-title">{card.title}</span>
        </span>
      </a>
      <p class="queue-facts">
        {card.assignee === undefined ? null : <Actor actor={card.assignee} />}
        <span>{total === 0 ? 'No criteria' : `${done} of ${total} criteria`}</span>
        <span class="queue-when">
          waiting <Time iso={card.updated} now={store.clock.value} />
        </span>
      </p>
    </li>
  );
}

function Criteria({ room }: { room: ReviewRoom }) {
  const met = room.criteria.filter((one) => one.done).length;
  return (
    <section class="room-section" aria-labelledby="room-criteria">
      <h3 class="room-heading" id="room-criteria">
        Criteria <span class="room-count">{criteriaMet(met, room.criteria.length)}</span>
      </h3>
      {room.criteria.length === 0 ? (
        <p class="room-quiet">This ticket names no acceptance criteria.</p>
      ) : (
        <ul class="room-criteria">
          {room.criteria.map((one, n) => (
            <li key={n} class={one.done ? 'criterion criterion-met' : 'criterion'}>
              {one.done ? (
                <CheckIcon size={14} />
              ) : (
                <span class="criterion-open" aria-hidden="true" />
              )}
              <Hidden>{one.done ? 'Met: ' : 'Not met: '}</Hidden>
              <span>{one.text}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Checks({ room }: { room: ReviewRoom }) {
  const { store } = useClara();
  const checks = room.checks;
  return (
    <section class="room-section" aria-labelledby="room-checks">
      <h3 class="room-heading" id="room-checks">
        Checks
        {checks === undefined ? null : (
          <span class={checks.passed ? 'room-count room-passed' : 'room-count room-failed'}>
            {checks.passed ? 'passed' : 'failed'}
          </span>
        )}
      </h3>
      {checks === undefined ? (
        <p class="room-quiet">
          No checks were recorded for this work. <code>clara verify</code> runs the board’s checks
          and records them.
        </p>
      ) : (
        <>
          <p class="room-quiet">
            On <code>{checks.commit.slice(0, 7)}</code>, by <Actor actor={checks.actor} />,{' '}
            <Time iso={checks.ts} now={store.clock.value} />.
          </p>
          <ul class="room-checks">
            {checks.results.map((result) => (
              <li key={result.name} class={result.passed ? 'gate gate-passed' : 'gate gate-failed'}>
                {result.passed ? <CheckIcon size={14} /> : <AlertIcon size={14} />}
                <span class="gate-name">{result.name}</span>
                <span class="gate-word">
                  {result.passed
                    ? 'passed'
                    : result.exit_code === null
                      ? 'did not finish'
                      : `failed with ${result.exit_code}`}
                </span>
                <span class="gate-took">{duration(result.duration_ms)}</span>
                {result.passed || result.tail === '' ? null : (
                  <pre class="gate-tail">{result.tail}</pre>
                )}
              </li>
            ))}
          </ul>
          {checks.missing.length === 0 ? null : (
            <p class="room-warn">
              <AlertIcon size={14} />
              Not run: {checks.missing.join(', ')}.
            </p>
          )}
        </>
      )}
    </section>
  );
}

/** The chat open on the ticket, and the run going on it, each a link to where it is followed. */
function Working({ card, runs }: { card: Card; runs: Runs | undefined }) {
  const { store } = useClara();
  const chat = store.chatOn.value.get(card.id);
  const run = runs?.runs.find((one) => one.ticket === card.id && one.state !== 'finished');
  if (chat === undefined && run === undefined) return null;
  return (
    <p class="room-working">
      {chat === undefined ? null : (
        <a
          class={`room-link work-chat-${chat.state}`}
          href={formatRoute({ view: 'agents', params: {} })}
        >
          <span class="work-dot" aria-hidden="true" />
          {chatWords(chat)}
        </a>
      )}
      {run === undefined ? null : (
        <a class="room-link" href={formatRoute({ view: 'agents', params: { run: run.id } })}>
          <RunIcon tone="going" size={14} />A run is going on it. Follow or stop it
        </a>
      )}
    </p>
  );
}

/** What GitHub's checks said of the ticket's pull request, by name, when gh last answered. */
function GitHubChecks({ card }: { card: Card }) {
  const { store } = useClara();
  const known = knownFor(store.prs.value, card.id, card.pr);
  const named = known?.named ?? [];
  if (named.length === 0) return null;
  return (
    <section class="room-section" aria-labelledby="room-github">
      <h3 class="room-heading" id="room-github">
        On GitHub
        <span
          class={known?.checks === 'failing' ? 'room-count room-failed' : 'room-count room-passed'}
        >
          {known?.checks}
        </span>
      </h3>
      <ul class="room-checks">
        {named.map((check) => (
          <li
            key={check.name}
            class={
              check.result === 'passing'
                ? 'gate gate-passed'
                : check.result === 'failing'
                  ? 'gate gate-failed'
                  : 'gate gate-pending'
            }
          >
            {check.result === 'failing' ? (
              <AlertIcon size={14} />
            ) : check.result === 'pending' ? (
              <RunIcon tone="going" size={14} />
            ) : (
              <CheckIcon size={14} />
            )}
            <span class="gate-name">{check.name}</span>
            <span class="gate-word">
              {check.result === 'passing'
                ? 'passed'
                : check.result === 'failing'
                  ? 'failed'
                  : 'running'}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const SIGN = { add: '+', remove: '−', context: ' ', hunk: '', note: '' } as const;

function FileDiff({ file }: { file: DiffFile }) {
  const changed = file.added + file.removed;
  return (
    <details class="diff-file" open={changed <= FOLDED_LINES}>
      <summary class="diff-summary">
        <span class="diff-path">
          {file.from === undefined ? null : (
            <>
              {file.from}
              <span aria-hidden="true"> → </span>
              <Hidden> renamed to </Hidden>
            </>
          )}
          {file.path}
        </span>
        <span class="diff-counts">
          <span class="diff-added">+{file.added}</span>
          <span class="diff-removed">−{file.removed}</span>
        </span>
      </summary>
      <pre class="diff-lines">
        {file.lines.map((line, n) => (
          <span key={n} class={`diff-line diff-${line.sign}`}>
            {line.sign === 'hunk' || line.sign === 'note' ? null : (
              <span class="diff-sign">{SIGN[line.sign]}</span>
            )}
            {`${line.text}\n`}
          </span>
        ))}
      </pre>
    </details>
  );
}

function Diff({ changes }: { changes: Changes | CallError | undefined }) {
  if (changes === undefined)
    return (
      <section class="room-section" aria-busy="true">
        <Skeleton />
      </section>
    );
  if (isRefusal(changes)) {
    return (
      <section class="room-section" aria-labelledby="room-changes">
        <h3 class="room-heading" id="room-changes">
          Changes
        </h3>
        <p class="room-quiet">{changes.message}</p>
      </section>
    );
  }
  const files = splitDiff(changes.diff.text);
  const added = changes.files.reduce((sum, file) => sum + file.added, 0);
  const removed = changes.files.reduce((sum, file) => sum + file.removed, 0);
  return (
    <section class="room-section" aria-labelledby="room-changes">
      <h3 class="room-heading" id="room-changes">
        Changes{' '}
        <span class="room-count">
          {changes.files.length} {changes.files.length === 1 ? 'file' : 'files'},{' '}
          <span class="diff-added">+{added}</span> <span class="diff-removed">−{removed}</span>
        </span>
      </h3>
      <p class="room-quiet room-branch">
        <BranchIcon size={14} /> <code>{changes.branch}</code> since it left{' '}
        <code>{changes.base}</code>
      </p>
      {files.map((file) => (
        <FileDiff key={file.path} file={file} />
      ))}
      {changes.diff.cut ? (
        <p class="room-warn">
          <AlertIcon size={14} />
          The diff is too long to show whole; the rest is on the branch.
        </p>
      ) : null}
    </section>
  );
}

function Room({ card }: { card: Card }) {
  const clara = useClara();
  const { store } = clara;
  const now = store.clock.value;
  const key = `${card.id}@${card.updated}`;
  const room = useReading<ReviewRoom>(clara, card.id, 'ticket.review', { id: card.id }, key);
  const changes = useReading<Changes>(clara, card.id, 'ticket.changes', { id: card.id }, key);
  const me = store.me.value;
  const config = store.board.value?.config;
  const runs = store.runs.value;
  // Only `clara serve`, on a machine with the checkout, lands the work; it is also what keeps
  // runs, so a page that can read them is served from there.
  const lands = runs !== undefined && !isRefusal(runs);
  const handed = room === undefined || isRefusal(room) ? undefined : room.handed_in;
  const landing =
    lands && config !== undefined
      ? landingNote(
          config.conductor.on_approve,
          handed?.branch,
          config.conductor.base_branch,
          config.conductor.land_per === 'epic' ? card.epic : undefined,
        )
      : undefined;
  const own = me !== undefined && (card.assignee === me || handed?.actor === me);
  return (
    <section class="room" aria-labelledby="room-title">
      <a class="run-back" href={reviewRoute()}>
        <ArrowLeftIcon size={14} />
        All waiting
      </a>
      <header class="room-head">
        <h2 class="room-title" id="room-title">
          <StatusIcon status={card.status} size={18} />
          <a class="room-ticket" href={`#/ticket/${encodeURIComponent(card.id)}`}>
            <span class="room-id">{card.id}</span> {card.title}
          </a>
        </h2>
        {handed === undefined ? null : (
          <p class="room-by">
            <Actor actor={handed.actor} />
            <span>handed this in</span>
            <span class="room-when">
              <Time iso={handed.ts} now={now} />
            </span>
            {card.pr === undefined && handed.pr?.startsWith('https://') ? (
              <a class="room-pr" href={handed.pr} target="_blank" rel="noopener noreferrer">
                <PullRequestIcon size={14} />
                Pull request
              </a>
            ) : null}
            {card.pr === undefined ? null : (
              <span class="room-pr">
                <PullRequest ticket={card.id} pr={card.pr} label="Pull request" />
              </span>
            )}
          </p>
        )}
        <Working card={card} runs={lands ? runs : undefined} />
      </header>
      {room === undefined ? (
        <div class="room-section" aria-busy="true">
          <Skeleton />
        </div>
      ) : isRefusal(room) ? (
        <p class="room-warn" role="status">
          <AlertIcon size={14} />
          {room.message} {room.hint}
        </p>
      ) : (
        <>
          <section class="room-section" aria-labelledby="room-summary">
            <h3 class="room-heading" id="room-summary">
              Summary
            </h3>
            <p class="room-summary">{handed?.summary ?? 'Handed in without a summary.'}</p>
          </section>
          <Criteria room={room} />
          <Checks room={room} />
          <GitHubChecks card={card} />
        </>
      )}
      <Diff changes={changes} />
      {room === undefined || isRefusal(room) || room.reviews.length === 0 ? null : (
        <section class="room-section" aria-labelledby="room-reviews">
          <h3 class="room-heading" id="room-reviews">
            Said before
          </h3>
          <ul class="room-reviews">
            {room.reviews.map((review) => (
              <li key={review.ts} class="room-review">
                <p class="room-by">
                  <Actor actor={review.actor} />
                  <span>
                    {review.verdict === 'approved'
                      ? 'approved'
                      : review.verdict === 'rejected'
                        ? 'rejected'
                        : review.verdict === 'changes_requested'
                          ? 'asked for changes'
                          : 'commented'}
                  </span>
                  <span class="room-when">
                    <Time iso={review.ts} now={now} />
                  </span>
                </p>
                {review.note === undefined ? null : <p class="room-note">{review.note}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section class="room-section room-actions" aria-labelledby="room-decide">
        <h3 class="room-heading" id="room-decide">
          Your review
        </h3>
        {own ? (
          <p class="room-warn">
            <AlertIcon size={14} />
            This is your own work: approving it is recorded as a self-approval.
          </p>
        ) : null}
        {landing === undefined ? null : <p class="room-quiet">{landing}</p>}
        <ReviewActions card={card} />
      </section>
    </section>
  );
}

export function ReviewView() {
  const { store, router } = useClara();
  const chosen = router.route.value.params.ticket;
  if (store.board.value === undefined)
    return (
      <div class="review" aria-busy="true">
        <Skeleton />
      </div>
    );
  const queue = reviewQueue(store.byId.value.values());
  const card = chosen === undefined ? undefined : store.byId.value.get(chosen);
  if (queue.length === 0 && card === undefined) {
    return (
      <div class="review">
        <EmptyState
          title="Nothing is waiting for review."
          action={
            <a class="button button-secondary" href={formatRoute({ view: 'board', params: {} })}>
              Back to the board
            </a>
          }
        >
          Work an agent or a person hands in with <code>clara complete</code> lands here, with its
          diff, its checks and what it claims to meet.
        </EmptyState>
      </div>
    );
  }
  return (
    <div class={chosen === undefined ? 'review runs-split' : 'review runs-split runs-chosen'}>
      <div class="runs-list-pane">
        <section aria-labelledby="review-queue">
          <h2 class="runs-heading" id="review-queue">
            Waiting for review <span class="runs-count">{queue.length}</span>
          </h2>
          {queue.length === 0 ? (
            <p class="run-quiet">Nothing else is waiting.</p>
          ) : (
            <ol class="runs-list">
              {queue.map((one) => (
                <QueueRow key={one.id} card={one} chosen={one.id === chosen} />
              ))}
            </ol>
          )}
        </section>
      </div>
      {chosen === undefined ? (
        <div class="run-detail run-detail-none">
          <p class="run-quiet">
            <Hidden>No ticket chosen. </Hidden>Choose a ticket to review its work.
          </p>
        </div>
      ) : card === undefined ? (
        <div class="run-detail">
          <EmptyState
            title={`${chosen} is not on the board.`}
            action={
              <a class="button button-secondary" href={reviewRoute()}>
                All waiting
              </a>
            }
          />
        </div>
      ) : card.status !== 'in_review' ? (
        <div class="run-detail">
          <EmptyState
            title={`${card.id} is not waiting for review.`}
            action={
              <a class="button button-secondary" href={reviewRoute()}>
                All waiting
              </a>
            }
          >
            It is {card.status === 'done' ? 'done' : 'back in work'}; its history is on the ticket.
          </EmptyState>
        </div>
      ) : (
        <div class="run-detail">
          <CurrentTicketMembership key={card.id} id={card.id} />
          <Room key={card.id} card={card} />
        </div>
      )}
    </div>
  );
}
