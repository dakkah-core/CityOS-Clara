import { useEffect, useRef, useState } from 'preact/hooks';
import type { AssistantProviderId, AssistantStatus } from '../../../library/assistant/types.js';
import { Button } from '../../components/ui.js';
import { useClara } from '../../state/context.js';
import { Section } from './parts.js';

export function ModelProviderSettings() {
  const clara = useClara();
  const [status, setStatus] = useState<AssistantStatus>();
  const [model, setModel] = useState('');
  const [provider, setProvider] = useState<AssistantProviderId>('opencodex');
  const generation = useRef(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  const load = async (signal?: AbortSignal, requested?: AssistantProviderId) => {
    const read = clara.store.assistantStatus;
    if (read === undefined) return;
    setLoading(true);
    setError(undefined);
    const current = ++generation.current;
    try {
      const next = await read(signal, requested);
      if (current !== generation.current) return;
      setStatus(next);
      setProvider(next.provider);
      setModel(next.selected_model ?? '');
    } catch (cause) {
      if (current === generation.current && !signal?.aborted)
        setError(cause instanceof Error ? cause.message : 'Clara could not check the provider.');
    } finally {
      if (current === generation.current) setLoading(false);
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
      const next = await choose(model, status.preference_tag, provider);
      setStatus(next);
      setModel(next.selected_model ?? '');
      const label = next.provider === 'opencodex' ? 'OpenCodex' : next.title;
      setNotice(`Selected ${model} for this machine’s ${label} assistant.`);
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
        OpenCodex can route requests to its configured upstream provider. Direct OpenAI sends
        requests over HTTPS and may incur charges. Enable it with CLARA_OPENAI_API_KEY in the Clara
        server process. Clara stores only the provider and model choice locally. Review the exact
        context and data-policy notice before asking. API storage settings do not guarantee zero
        retention.
      </p>
      <div class="settings-row">
        <div class="settings-row-text">
          <label class="settings-label" for="settings-model-provider-choice">
            Provider
          </label>
          <p class="settings-help">
            Choosing a provider checks its model list. No Program context is sent.
          </p>
        </div>
        <div class="settings-row-field">
          <select
            id="settings-model-provider-choice"
            class="input input-sm"
            value={provider}
            disabled={saving}
            onChange={(event) => {
              const next = event.currentTarget.value as AssistantProviderId;
              setProvider(next);
              setStatus(undefined);
              setModel('');
              setNotice(undefined);
              void load(undefined, next);
            }}
          >
            <option value="opencodex">OpenCodex local gateway</option>
            <option value="openai">OpenAI direct API</option>
          </select>
        </div>
      </div>
      {loading ? <p role="status">Checking the selected provider’s model list…</p> : null}
      {status?.unavailable ? (
        <p role="alert" class="settings-error">
          {status.unavailable.message} The provider is optional. Board and Program views remain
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
              {status.provider === 'opencodex' ? 'OpenCodex model' : 'OpenAI direct API model'}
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
                onClick={() => void load(undefined, provider)}
              >
                Refresh model list
              </Button>
            </div>
          </div>
        </div>
      ) : null}
      {status?.available && status.models.length === 0 ? (
        <p role="status">The provider answered, but did not list an available model.</p>
      ) : null}
      {status?.available && status.selected_model === null ? (
        <p role="status">
          No model is selected yet. Choose one before asking the Program assistant.
        </p>
      ) : null}
    </Section>
  );
}
