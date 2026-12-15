/** A reviewed, single-step edit to the linked Clara ticket, not the Program record. */
import { useEffect, useState } from 'preact/hooks';
import { STATUSES } from '../../../library/model/types.js';
import { Button } from '../../components/ui.js';
import { useClara } from '../../state/context.js';
import { isRefusal } from '../../state/store.js';
import type { ProgramReading } from './drafts.js';
import css from './program.module.css';

type Change =
  | { kind: 'title'; title: string }
  | { kind: 'status'; to: string }
  | { kind: 'assignee'; assignee: string | null };

export function LinkedTicketEdit({
  boardKey,
  ticket,
  observation,
  disabled,
  refresh,
}: {
  boardKey: string;
  ticket: NonNullable<ProgramReading['items'][number]['ticket']>;
  observation: number;
  disabled: boolean;
  refresh(): void;
}) {
  const clara = useClara();
  const [kind, setKind] = useState<Change['kind']>('title');
  const [value, setValue] = useState(ticket.title);
  const [review, setReview] = useState<Change>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [failedObservation, setFailedObservation] = useState<number>();
  const stale = failedObservation !== undefined;
  useEffect(() => {
    if (failedObservation !== undefined && observation > failedObservation) {
      setFailedObservation(undefined);
      setNotice('Ticket context refreshed. Check the current value and review any change again.');
    }
  }, [failedObservation, observation]);
  const choose = (next: Change['kind']) => {
    setKind(next);
    setValue(
      next === 'title' ? ticket.title : next === 'status' ? ticket.status : (ticket.assignee ?? ''),
    );
    setReview(undefined);
    setNotice(undefined);
  };
  const prepare = () => {
    const text = value.trim();
    if (kind === 'title' && text.length > 0) setReview({ kind, title: text });
    if (kind === 'status' && STATUSES.some((status) => status === text))
      setReview({ kind, to: text });
    if (kind === 'assignee') setReview({ kind, assignee: text === '' ? null : text });
    setNotice(undefined);
  };
  const apply = async () => {
    if (review === undefined || disabled || busy || stale) return;
    setBusy(true);
    try {
      const result = await clara.store.act(
        'ticket.edit_guarded',
        {
          board_key: boardKey,
          id: ticket.id,
          expected_tag: ticket.file_tag,
          change: review,
        },
        { quiet: true },
      );
      if (isRefusal(result)) throw result;
      const message = result.changed
        ? 'Ticket change saved. Review activity for associated changes.'
        : 'The ticket already has that value; no change was made.';
      setNotice(message);
      clara.store.notify({ tone: 'info', message });
    } catch (error) {
      setFailedObservation(observation);
      const message = isRefusal(error)
        ? `${error.message} ${error.hint} Refresh before reviewing again.`
        : 'Could not confirm the edit. Refresh and review the ticket before trying again.';
      setNotice(message);
      clara.store.notify({ tone: 'error', message });
    } finally {
      setReview(undefined);
      setBusy(false);
      refresh();
    }
  };
  return (
    <section class={css.panel} aria-label="Edit linked Clara ticket">
      <h4>Edit linked Clara ticket</h4>
      <p>
        This edits the ticket itself, not the Program record. The link is shown for context; this
        action does not verify Program membership.
      </p>
      <p>
        Status policy can also change the assignee, approve work or update an epic. Review activity
        after saving.
      </p>
      {review === undefined ? (
        <>
          <label>
            Field{' '}
            <select
              value={kind}
              disabled={disabled || busy || stale}
              onChange={(event) => choose(event.currentTarget.value as Change['kind'])}
            >
              <option value="title">Title</option>
              <option value="status">Status</option>
              <option value="assignee">Assignee</option>
            </select>
          </label>
          <label htmlFor="linked-ticket-value">
            New value{' '}
            {kind === 'status' ? (
              <select
                id="linked-ticket-value"
                value={value}
                disabled={disabled || busy || stale}
                onChange={(event) => setValue(event.currentTarget.value)}
              >
                {STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="linked-ticket-value"
                value={value}
                disabled={disabled || busy || stale}
                onInput={(event) => setValue(event.currentTarget.value)}
              />
            )}
          </label>
          <Button
            size="sm"
            disabled={disabled || busy || stale || (kind === 'title' && value.trim() === '')}
            onClick={prepare}
          >
            Review ticket change
          </Button>
        </>
      ) : (
        <>
          <p>
            Review {review.kind}:{' '}
            {kind === 'title'
              ? ticket.title
              : kind === 'status'
                ? ticket.status
                : (ticket.assignee ?? 'Unassigned')}{' '}
            →{' '}
            {review.kind === 'title'
              ? review.title
              : review.kind === 'status'
                ? review.to
                : (review.assignee ?? 'Unassigned')}
            . Ticket {ticket.id}; file tag {ticket.file_tag}.
          </p>
          <Button size="sm" disabled={disabled || busy || stale} onClick={apply}>
            Apply ticket change
          </Button>{' '}
          <Button size="sm" kind="quiet" disabled={busy} onClick={() => setReview(undefined)}>
            Cancel
          </Button>
        </>
      )}
      {notice ? <p role="status">{notice}</p> : null}
      {stale ? (
        <Button size="sm" kind="quiet" onClick={refresh}>
          Refresh ticket context
        </Button>
      ) : null}
    </section>
  );
}
