import { useEffect, useRef, useState } from 'preact/hooks';
import {
  PROGRAM_ASSISTANT_EXCLUDED_CATEGORIES,
  programAssistantDisclosureCategories,
  programAssistantSources,
  serializeProgramAssistantContext,
} from '../../../library/assistant/context.js';
import type {
  AssistantDisclosure,
  AssistantStatus,
  AssistantStreamEvent,
  ProgramScheduleProposal,
} from '../../../library/assistant/types.js';
import type { ProgramItem } from '../../../library/program/model.js';
import { Button } from '../../components/ui.js';
import { useClara } from '../../state/context.js';
import { formatRoute } from '../../state/router.js';
import { isRefusal } from '../../state/store.js';
import type { ProgramReading } from './drafts.js';
import css from './program.module.css';

const DISPLAY_FIELDS =
  'recorded title, kind, parent ID, status, health, owner, child-inventory declaration, stored progress, weight and schedule fields';

function safeError(error: unknown): string {
  if (isRefusal(error)) return `${error.message} ${error.hint}`;
  return error instanceof Error ? error.message : 'Clara could not complete the assistant request.';
}

function expectedDisclosure(
  status: AssistantStatus,
  reading: ProgramReading,
  item: ProgramItem,
  question: string,
): AssistantDisclosure | undefined {
  if (status.selected_model === null || status.preference_tag === null) return undefined;
  const sourceIds = item.source_ids ?? [];
  const sourceCount = programAssistantSources(reading.program, item).length;
  return {
    provider: status.provider,
    provider_title: status.title,
    model: status.selected_model,
    preference_tag: status.preference_tag,
    external_transmission: status.disclosure,
    item_id: item.id,
    ticket_reference_recorded: item.ticket_id ?? null,
    board_key: reading.board_key,
    board_identity_state: reading.board_identity_state,
    board_version: reading.board_version,
    portfolio_file_tag: reading.portfolio_file_tag,
    observed_at: reading.observed_at,
    included: {
      program_items: 1,
      ticket_summaries: 0,
      source_metadata: sourceCount,
      omitted_source_metadata: Math.max(sourceIds.length - sourceCount, 0),
    },
    data_categories: programAssistantDisclosureCategories(reading.program, item, question),
    excluded_categories: [...PROGRAM_ASSISTANT_EXCLUDED_CATEGORIES],
  };
}

function sameObservation(a: AssistantDisclosure, b: AssistantDisclosure): boolean {
  return (
    a.provider === b.provider &&
    a.provider_title === b.provider_title &&
    a.model === b.model &&
    a.preference_tag === b.preference_tag &&
    a.external_transmission === b.external_transmission &&
    a.item_id === b.item_id &&
    a.board_key === b.board_key &&
    a.board_identity_state === b.board_identity_state &&
    a.board_version === b.board_version &&
    a.portfolio_file_tag === b.portfolio_file_tag &&
    // Each projection is read separately. Its observation time can advance while
    // the fenced board and portfolio revisions remain identical.
    a.ticket_reference_recorded === b.ticket_reference_recorded &&
    a.included.program_items === b.included.program_items &&
    a.included.ticket_summaries === b.included.ticket_summaries &&
    a.included.source_metadata === b.included.source_metadata &&
    a.included.omitted_source_metadata === b.included.omitted_source_metadata &&
    JSON.stringify(a.data_categories) === JSON.stringify(b.data_categories) &&
    JSON.stringify(a.excluded_categories) === JSON.stringify(b.excluded_categories)
  );
}

export function ProgramAssistant({
  reading,
  item,
  enabled,
  refresh,
}: {
  reading: ProgramReading;
  item: ProgramItem;
  enabled: boolean;
  refresh(): void;
}) {
  const clara = useClara();
  const [status, setStatus] = useState<AssistantStatus>();
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [question, setQuestion] = useState('');
  const [confirmedFingerprint, setConfirmedFingerprint] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');
  const [disclosure, setDisclosure] = useState<AssistantDisclosure>();
  const [pendingProposal, setPendingProposal] = useState<ProgramScheduleProposal>();
  const [proposal, setProposal] = useState<ProgramScheduleProposal>();
  const [reviewConfirmed, setReviewConfirmed] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const controller = useRef<AbortController | undefined>(undefined);

  const loadStatus = async (signal?: AbortSignal) => {
    const read = clara.store.assistantStatus;
    if (read === undefined) {
      setLoadingStatus(false);
      return;
    }
    setLoadingStatus(true);
    setError(undefined);
    try {
      setStatus(await read(signal));
    } catch (cause) {
      if (!signal?.aborted) setError(safeError(cause));
    } finally {
      setLoadingStatus(false);
    }
  };

  useEffect(() => {
    const statusController = new AbortController();
    void loadStatus(statusController.signal);
    return () => {
      statusController.abort();
      controller.current?.abort();
    };
  }, [clara.store, item.id]);

  const plannedDisclosure =
    status === undefined ? undefined : expectedDisclosure(status, reading, item, question.trim());
  const consentFingerprint =
    plannedDisclosure === undefined
      ? undefined
      : JSON.stringify({ disclosure: plannedDisclosure, question: question.trim() });
  const confirmed = consentFingerprint !== undefined && confirmedFingerprint === consentFingerprint;
  const selectedModelAvailable =
    status?.selected_model !== null &&
    status?.selected_model !== undefined &&
    status.models.some((model) => model.id === status.selected_model);
  useEffect(() => {
    setConfirmedFingerprint(undefined);
  }, [consentFingerprint]);
  const canAsk =
    enabled &&
    status?.available === true &&
    selectedModelAvailable &&
    plannedDisclosure !== undefined &&
    question.trim() !== '' &&
    confirmed &&
    !busy;

  const ask = async () => {
    const run = clara.store.assistantProgram;
    if (!canAsk || run === undefined || plannedDisclosure === undefined) return;
    const active = new AbortController();
    controller.current = active;
    setBusy(true);
    setText('');
    setDisclosure(undefined);
    setPendingProposal(undefined);
    setProposal(undefined);
    setReviewConfirmed(false);
    setError(undefined);
    setNotice(undefined);
    let complete = false;
    let disclosureMismatch = false;
    let heldProposal: ProgramScheduleProposal | undefined;
    try {
      const events: AsyncGenerator<AssistantStreamEvent> = run(
        {
          item_id: item.id,
          question: question.trim(),
          expected_board_key: reading.board_key,
          expected_board_version: reading.board_version,
          expected_portfolio_file_tag: reading.portfolio_file_tag,
          expected_model: status?.selected_model ?? '',
          expected_preference_tag: status?.preference_tag ?? null,
          acknowledged: true,
        },
        active.signal,
      );
      for await (const event of events) {
        if (active.signal.aborted) break;
        if (event.type === 'disclosure') {
          if (!sameObservation(plannedDisclosure, event.disclosure)) {
            disclosureMismatch = true;
            active.abort();
            throw new Error(
              'The Program context changed before the request. Refresh the Program view, review the disclosure and ask again.',
            );
          }
          setDisclosure(event.disclosure);
        } else if (event.type === 'text_delta') {
          setText((old) => old + event.delta);
        } else if (event.type === 'proposal') {
          heldProposal = event.proposal;
          setPendingProposal(event.proposal);
        } else if (event.type === 'completed') {
          complete = true;
        } else {
          setError(event.message);
          heldProposal = undefined;
          setPendingProposal(undefined);
          setProposal(undefined);
          return;
        }
      }
      if (!active.signal.aborted && complete) {
        setProposal(heldProposal);
        setNotice(
          heldProposal === undefined
            ? 'The reply completed without a schedule change proposal.'
            : 'The proposal is a draft for this recorded portfolio item. Review the exact fields before applying.',
        );
      } else if (active.signal.aborted) {
        setNotice('Cancelled. No proposal was completed or saved.');
        setPendingProposal(undefined);
        setProposal(undefined);
      }
    } catch (cause) {
      setPendingProposal(undefined);
      setProposal(undefined);
      if (active.signal.aborted && !disclosureMismatch) {
        setNotice('Cancelled. No proposal was completed or saved.');
      } else {
        setError(safeError(cause));
      }
    } finally {
      setBusy(false);
      if (controller.current === active) controller.current = undefined;
    }
  };

  const cancel = () => controller.current?.abort();

  const apply = async () => {
    if (!proposal || !reviewConfirmed || busy) return;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      // Read the current projection again. The proposal is never rebased onto changed data.
      const current = await clara.store.read<ProgramReading>('program.project', {});
      if (isRefusal(current)) throw current;
      const currentItem = current.program.items.find((entry) => entry.id === item.id);
      if (
        currentItem === undefined ||
        current.board_key !== reading.board_key ||
        proposal.portfolio_file_tag === null ||
        current.board_version !== proposal.board_version ||
        current.portfolio_file_tag !== proposal.portfolio_file_tag
      ) {
        throw new Error(
          'The selected item or portfolio changed. The proposal was discarded; refresh and ask again.',
        );
      }
      const next: ProgramReading['program'] = {
        ...current.program,
        items: current.program.items.map((entry) =>
          entry.id === item.id
            ? {
                ...entry,
                schedule_state: proposal.schedule_state,
                start_date: proposal.start_date,
                due_date: proposal.due_date,
              }
            : entry,
        ),
      };
      const result = await clara.store.act(
        'program.save',
        {
          program: next,
          ...(proposal.portfolio_file_tag === null ? {} : { version: proposal.portfolio_file_tag }),
        },
        { quiet: true },
      );
      if (isRefusal(result)) throw result;
      setProposal(undefined);
      setPendingProposal(undefined);
      setReviewConfirmed(false);
      setNotice(`Saved only the schedule fields for Program item ${item.id}.`);
      refresh();
    } catch (cause) {
      setProposal(undefined);
      setPendingProposal(undefined);
      setReviewConfirmed(false);
      setError(
        `${safeError(cause)} The proposal is no longer available; refresh and create a new one before applying.`,
      );
    } finally {
      setBusy(false);
    }
  };

  if (!clara.store.assistantEnabled.value || clara.store.assistantStatus === undefined) return null;
  const oldSchedule = {
    state: item.schedule_state ?? 'unknown',
    start: item.start_date ?? null,
    due: item.due_date ?? null,
  };
  const currentSchedule = (state: string, start: string | null, due: string | null) =>
    `${state}; start ${start ?? 'not set'}; due ${due ?? 'not set'}`;

  return (
    <section class={css.panel} aria-labelledby={`program-assistant-${item.id}`}>
      <h4 id={`program-assistant-${item.id}`}>Program assistant</h4>
      <p class={css.muted}>
        Requests use the provider selected in Settings. Any schedule change is a draft for this
        recorded Program portfolio. It carries no CityOS baseline commitment.
      </p>
      {loadingStatus ? <p role="status">Checking model provider availability…</p> : null}
      {status?.unavailable ? (
        <p role="alert" class={css.error}>
          {status.unavailable.message}
        </p>
      ) : null}
      {status?.preference_error ? (
        <p role="alert" class={css.error}>
          {status.preference_error.message}
        </p>
      ) : null}
      {error ? (
        <p role="alert" class={css.error}>
          {error}
        </p>
      ) : null}
      {!enabled ? (
        <p role="status">Refresh the Program projection before asking or applying.</p>
      ) : null}
      {status?.available && status.selected_model === null ? (
        <p>
          Choose a model in{' '}
          <a
            href={formatRoute({ view: 'settings', params: { section: 'settings-model-provider' } })}
          >
            Model provider Settings
          </a>{' '}
          before asking.
        </p>
      ) : null}
      {status?.available && status.selected_model !== null && !selectedModelAvailable ? (
        <p role="alert" class={css.error}>
          The selected model is no longer in the available list. Refresh availability or choose a
          current model in Settings.
        </p>
      ) : null}

      {plannedDisclosure && status?.available && status.selected_model !== null ? (
        <section class={css.summary} aria-labelledby={`program-assistant-disclosure-${item.id}`}>
          <h5 id={`program-assistant-disclosure-${item.id}`}>Before you ask</h5>
          <p>
            Provider/model: {plannedDisclosure.provider_title} · {plannedDisclosure.model}.{' '}
            {plannedDisclosure.external_transmission}
          </p>
          <p>
            Selected item {item.id}: {item.title}. Board key {reading.board_key} (identity remains
            unbound); board version {reading.board_version}; portfolio tag{' '}
            {reading.portfolio_file_tag ?? 'no saved file'}; observed {reading.observed_at}.
          </p>
          <p>
            Included: this item’s {DISPLAY_FIELDS}
            {item.ticket_id == null
              ? ''
              : ` and its recorded ticket reference ${item.ticket_id} (not live ticket data)`}
            ; {plannedDisclosure.included.source_metadata} bounded source metadata record(s); and
            your question. No canonical ticket summaries are sent.
          </p>
          <details>
            <summary>Exact Program record and source fields to send</summary>
            <pre class={css.assistantContext}>
              {serializeProgramAssistantContext(reading.program, item)}
            </pre>
          </details>
          <p class={css.muted}>
            Question sent (control and format characters escaped):{' '}
            <code>{plannedDisclosure.data_categories.at(-1)}</code>
          </p>
          <p class={css.muted}>
            Board key, version, portfolio tag and observation time are local Clara checks; those
            opaque revision values are not sent in the provider prompt.
          </p>
          <p>
            Excluded: source URIs/documents, other Program items and relationships, and ticket
            contents.
          </p>
        </section>
      ) : null}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void ask();
        }}
      >
        <label class={css.assistantField} for={`program-assistant-question-${item.id}`}>
          Ask about this Program item
          <textarea
            class="textarea"
            id={`program-assistant-question-${item.id}`}
            value={question}
            maxLength={1000}
            rows={3}
            disabled={!enabled || busy || status?.available !== true || !selectedModelAvailable}
            onInput={(event) => setQuestion(event.currentTarget.value)}
          />
        </label>
        {plannedDisclosure && status?.available && status.selected_model !== null ? (
          <label class={css.assistantConfirm}>
            <input
              type="checkbox"
              checked={confirmed}
              disabled={!enabled || busy}
              onChange={(event) => {
                if (event.currentTarget.checked && consentFingerprint !== undefined) {
                  setConfirmedFingerprint(consentFingerprint);
                } else {
                  setConfirmedFingerprint(undefined);
                }
              }}
            />
            <span>
              I reviewed the scope above and confirm sending it with my question to{' '}
              {status.provider === 'opencodex' ? 'OpenCodex' : 'OpenAI direct API'}.
            </span>
          </label>
        ) : null}
        <div class={css.mapControls}>
          <Button type="submit" kind="primary" disabled={!canAsk}>
            Ask {status?.provider === 'openai' ? 'OpenAI' : 'OpenCodex'}
          </Button>
          {busy ? <Button onClick={cancel}>Cancel request</Button> : null}
          <Button
            size="sm"
            kind="quiet"
            disabled={busy || loadingStatus}
            onClick={() => void loadStatus()}
          >
            Refresh availability
          </Button>
        </div>
      </form>
      {disclosure ? (
        <p class={css.muted} role="status">
          Verified the reviewed scope for item {disclosure.item_id} at portfolio tag{' '}
          {disclosure.portfolio_file_tag ?? 'no saved file'} (observed {disclosure.observed_at}).
        </p>
      ) : null}
      {text ? (
        <div class={css.summary} role="status" aria-label="Assistant reply">
          {text}
        </div>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
      {pendingProposal ? <p role="status">Validating the completed proposal…</p> : null}
      {proposal ? (
        <section class={css.summary} aria-labelledby={`program-assistant-proposal-${item.id}`}>
          <h5 id={`program-assistant-proposal-${item.id}`}>Review proposed schedule change</h5>
          <p>Schedule proposal for recorded Program item {proposal.item_id}</p>
          <p>
            Based on {proposal.model}; observed {proposal.observed_at}; board version{' '}
            {proposal.board_version}; portfolio tag {proposal.portfolio_file_tag ?? 'no saved file'}
            .
          </p>
          <dl>
            <dt>Current schedule</dt>
            <dd>{currentSchedule(oldSchedule.state, oldSchedule.start, oldSchedule.due)}</dd>
            <dt>Proposed schedule</dt>
            <dd>
              {currentSchedule(proposal.schedule_state, proposal.start_date, proposal.due_date)}
            </dd>
          </dl>
          <p>
            Apply changes only to schedule_state, start_date and due_date. Clara will re-read this
            portfolio before saving; a changed portfolio discards the proposal.
          </p>
          <label class={css.assistantConfirm}>
            <input
              type="checkbox"
              checked={reviewConfirmed}
              disabled={busy}
              onChange={(event) => setReviewConfirmed(event.currentTarget.checked)}
            />
            <span>I reviewed this exact diff and want to save it to the recorded portfolio.</span>
          </label>
          <Button kind="primary" disabled={!reviewConfirmed || busy} onClick={() => void apply()}>
            Apply schedule to recorded portfolio
          </Button>
        </section>
      ) : null}
    </section>
  );
}
