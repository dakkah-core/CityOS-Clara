import { useEffect, useState } from 'preact/hooks';
import type { AssistantStatus } from '../../../library/assistant/types.js';
import { Button } from '../../components/ui.js';
import { useClara } from '../../state/context.js';
import { Section } from './parts.js';

export function ModelProviderSettings() {
  const clara = useClara();
  const [status, setStatus] = useState<AssistantStatus>();
  const [model, setModel] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  const load = async (signal?: AbortSignal) => {
    const read = clara.store.assistantStatus;
    if (read === undefined) return;
    setLoading(true);
    setError(undefined);
    try {
      const next = await read(signal);
      setStatus(next);
      setModel(next.selected_model ?? '');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Clara could not check OpenCodex.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [clara.store]);

  const save = async () => {
    if (status === undefined || model === '' || saving) return;
    const choose = clara.store.saveAssistantPreference;
    if (choose === undefined) return;
    setSaving(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const next = await choose(model, status.preference_tag);
      setStatus(next);
      setModel(next.selected_model ?? '');
      setNotice(`Selected ${model} for this machine’s OpenCodex assistant.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Clara could not save this model choice.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Section
      id="settings-model-provider"
      title="Model provider"
      intro="Choose the model used for explicit Program assistant requests on this machine. This is separate from Routing, which selects a coding agent CLI."
    >
      <p class="settings-note">
        Clara connects through the local OpenCodex gateway. OpenCodex manages its upstream provider
        credentials; Clara stores only your model choice in machine-local settings. The selected
        Program item and question are sent to the gateway when you ask. Direct API providers are not
        configured in this Clara version.
      </p>
      {loading ? <p role="status">Checking the local OpenCodex model list…</p> : null}
      {status?.unavailable ? (
        <p role="alert" class="settings-error">
          {status.unavailable.message} OpenCodex is optional; board and Program views remain
          available.
        </p>
      ) : null}
      {status?.preference_error ? (
        <p role="alert" class="settings-error">
          {status.preference_error.message}
        </p>
      ) : null}
      {error ? (
        <p role="alert" class="settings-error">
          {error}
        </p>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
      {status?.available ? (
        <div class="settings-row">
          <div class="settings-row-text">
            <label class="settings-label" for="settings-model-provider-model">
              OpenCodex model
            </label>
            <p class="settings-help" id="settings-model-provider-model-help">
              The model is rechecked before each request. If it disappears, Clara sends no Program
              context.
            </p>
          </div>
          <div class="settings-row-field">
            <select
              id="settings-model-provider-model"
              class="input input-sm"
              value={model}
              disabled={loading || saving || status.models.length === 0}
              aria-describedby="settings-model-provider-model-help"
              onChange={(event) => setModel(event.currentTarget.value)}
            >
              <option value="">Choose a model</option>
              {status.models.map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.label}
                </option>
              ))}
            </select>
            <div class="settings-add">
              <Button
                size="sm"
                disabled={loading || saving || model === ''}
                onClick={() => void save()}
              >
                {saving ? 'Saving…' : 'Save model choice'}
              </Button>
              <Button
                size="sm"
                kind="quiet"
                disabled={loading || saving}
                onClick={() => void load()}
              >
                Refresh model list
              </Button>
            </div>
          </div>
        </div>
      ) : null}
      {status?.available && status.models.length === 0 ? (
        <p role="status">OpenCodex answered, but did not list an available model.</p>
      ) : null}
      {status?.available && status.selected_model === null ? (
        <p role="status">
          No model is selected yet. Choose one before asking the Program assistant.
        </p>
      ) : null}
    </Section>
  );
}
