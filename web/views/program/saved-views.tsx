/** Saved Program query presets; the route remains the applied, editable state. */
import { useEffect, useState } from 'preact/hooks';
import { slugSchema } from '../../../library/model/schemas.js';
import { programQueryError } from '../../../library/program/query.js';
import type { ProgramSavedView, ProgramTableSort } from '../../../library/program/view.js';
import type { CallError } from '../../client/types.js';
import { Button } from '../../components/ui.js';
import { isAgent } from '../../lib/format.js';
import { canChange, useClara } from '../../state/context.js';
import { isRefusal } from '../../state/store.js';
import css from './program.module.css';

interface ProgramViewList {
  views: Array<{ view: ProgramSavedView; tag: string }>;
  diagnostics: Array<{ file_name: string; tag: string | null; state: string; message: string }>;
  total_files: number;
  checked_files: number;
  omitted_files: number;
  board_version: string;
  observed_at: string;
}

export function SavedProgramViews({
  query,
  sort,
}: {
  query: string;
  sort: ProgramTableSort | undefined;
}) {
  const clara = useClara();
  const [reading, setReading] = useState<ProgramViewList>();
  const [loadError, setLoadError] = useState<CallError>();
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState(0);
  const boardVersion = clara.store.board.value?.version ?? '';
  const writable = canChange(clara) && !isAgent(clara.store.me.value);

  useEffect(() => {
    let current = true;
    void clara.store.read<ProgramViewList>('program.view.list', {}).then((answer) => {
      if (!current) return;
      if (isRefusal(answer)) {
        setLoadError(answer);
      } else {
        setReading(answer);
        setLoadError(undefined);
      }
    });
    return () => {
      current = false;
    };
  }, [clara.store, boardVersion, again]);

  const save = async () => {
    if (!writable || busy || reading === undefined) return;
    const savedName = name.trim();
    if (savedName === '') return;
    const existing = reading.views.find((entry) => entry.view.name === savedName);
    setBusy(true);
    setMessage('');
    const answer = await clara.store.act(
      'program.view.save',
      {
        name: savedName,
        query,
        ...(sort === undefined ? {} : { sort }),
        expected_tag: existing?.tag ?? null,
      },
      { quiet: true },
    );
    setBusy(false);
    if (isRefusal(answer)) {
      setMessage(`${answer.message} ${answer.hint}`);
      setAgain((value) => value + 1);
      return;
    }
    const saved = answer.value as { view: ProgramSavedView; unchanged: boolean };
    setMessage(`${saved.unchanged ? 'Already current' : 'Saved'} Program view ${saved.view.name}.`);
    setName(saved.view.name);
    setAgain((value) => value + 1);
  };

  const remove = async (entry: ProgramViewList['views'][number]) => {
    if (!writable || busy) return;
    setBusy(true);
    setMessage('');
    const answer = await clara.store.act(
      'program.view.delete',
      { name: entry.view.name, expected_tag: entry.tag },
      { quiet: true },
    );
    setBusy(false);
    if (isRefusal(answer)) {
      setMessage(`${answer.message} ${answer.hint}`);
      setAgain((value) => value + 1);
      return;
    }
    const deletion = answer.value as { deleted: boolean };
    setMessage(
      deletion.deleted
        ? `Deleted Program view ${entry.view.name}.`
        : 'The Program view was already absent.',
    );
    if (name === entry.view.name) setName('');
    setAgain((value) => value + 1);
  };

  const apply = (view: ProgramSavedView) => {
    clara.router.setParams({
      q: view.query,
      programSort: view.sort?.key ?? '',
      programSortDir: view.sort?.direction ?? '',
    });
    setMessage(
      `Applied Program view ${view.name}; results are evaluated from the current projection.`,
    );
  };

  if (isAgent(clara.store.me.value)) return null;
  const queryError = programQueryError(query);

  return (
    <details class={css.savedViews}>
      <summary>Saved Program views</summary>
      {loadError !== undefined ? (
        <p class={css.error} role="alert">
          Could not read saved Program views: {loadError.message}{' '}
          <Button size="sm" kind="quiet" onClick={() => setAgain((value) => value + 1)}>
            Retry
          </Button>
        </p>
      ) : reading === undefined ? (
        <p class={css.muted} role="status">
          Loading saved Program views…
        </p>
      ) : (
        <>
          <p class={css.muted}>
            Presets are shared with anyone who can read this board; boards shared through Git carry
            these definitions with the board files. Applying uses the definition last checked at{' '}
            <code>{reading.observed_at}</code> and reads the current Program projection separately.
            Results and ticket facts are never saved. Ticket saved views are unchanged.
          </p>
          {reading.views.length === 0 ? (
            <p class={css.muted}>No readable saved Program views.</p>
          ) : (
            <ul class={css.savedViewList} aria-label="Saved Program view presets">
              {reading.views.map((entry) => (
                <li key={entry.view.name}>
                  <div>
                    <strong>{entry.view.name}</strong>
                    <span class={css.muted}>
                      {entry.view.query === '' ? 'All recorded items' : entry.view.query}
                      {entry.view.sort === undefined
                        ? ''
                        : ` · Table ${entry.view.sort.key} ${entry.view.sort.direction}`}
                    </span>
                  </div>
                  <Button size="sm" kind="quiet" onClick={() => apply(entry.view)}>
                    Apply
                  </Button>
                  {writable ? (
                    <Button
                      size="sm"
                      kind="quiet"
                      disabled={busy}
                      aria-label={`Delete Program view ${entry.view.name}`}
                      onClick={() => void remove(entry)}
                    >
                      Delete
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {reading.diagnostics.length > 0 ? (
            <ul class={css.savedViewDiagnostics} aria-label="Saved Program view diagnostics">
              {reading.diagnostics.map((diagnostic) => {
                const diagnosticName = diagnostic.file_name.replace(/\.json$/iu, '');
                const canDelete =
                  writable &&
                  diagnostic.tag !== null &&
                  ['invalid', 'invalid_query', 'too_large', 'unsupported_version'].includes(
                    diagnostic.state,
                  ) &&
                  slugSchema.safeParse(diagnosticName).success;
                return (
                  <li key={`${diagnostic.file_name}-${diagnostic.state}`}>
                    {diagnostic.file_name}: {diagnostic.message}
                    {canDelete ? (
                      <Button
                        size="sm"
                        kind="quiet"
                        disabled={busy}
                        aria-label={`Delete unreadable Program view ${diagnostic.file_name}`}
                        onClick={() =>
                          void remove({
                            view: {
                              v: 1,
                              name: diagnosticName,
                              query: '',
                            },
                            tag: diagnostic.tag as string,
                          })
                        }
                      >
                        Delete file
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
          {reading.omitted_files > 0 ? (
            <p class={css.muted}>
              Showing {reading.checked_files} of {reading.total_files} saved Program view files; the
              rest were omitted by the 100-file limit.
            </p>
          ) : null}
          {writable ? (
            <div class={css.savedViewSave}>
              <label for="program-view-name">Save current query and Table sort as</label>
              <input
                id="program-view-name"
                value={name}
                maxLength={64}
                onInput={(event) => setName(event.currentTarget.value)}
                placeholder="payments-ready"
                aria-describedby="program-view-save-help"
              />
              <Button
                size="sm"
                disabled={
                  busy ||
                  name.trim() === '' ||
                  queryError !== undefined ||
                  (reading.total_files >= 100 &&
                    !reading.views.some((entry) => entry.view.name === name.trim()))
                }
                onClick={() => void save()}
              >
                Save Program view
              </Button>
              <p id="program-view-save-help" class={css.muted}>
                {queryError ??
                  (reading.total_files >= 100 &&
                  !reading.views.some((entry) => entry.view.name === name.trim())
                    ? 'This board has reached the 100 saved Program view limit. Delete a view before adding one.'
                    : 'Names use a board-safe slug. Empty search saves all recorded items; query text and Table sort are saved.')}
              </p>
            </div>
          ) : null}
        </>
      )}
      {message !== '' ? (
        <p class={css.summary} role="status">
          {message}
        </p>
      ) : null}
    </details>
  );
}
