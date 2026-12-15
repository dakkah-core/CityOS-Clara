import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { programSave } from '../../library/ops/program.js';
import type { Program } from '../../library/program/model.js';
import type {
  ModelProvider,
  ProviderModel,
  ResponsesEvent,
  ResponsesRequest,
} from '../../server/assistant/provider.js';
import { ProgramAssistantService } from '../../server/assistant/service.js';
import { AGENT, PERSON, testBoard } from '../helpers/board.js';
import { eventReader, testServer } from '../helpers/server.js';

const homes: string[] = [];

async function localHome(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'clara-assistant-http-'));
  homes.push(path);
  return path;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

class RouteProvider implements ModelProvider {
  readonly id = 'opencodex';
  readonly title = 'Synthetic OpenCodex';
  readonly disclosure = 'Synthetic model route only.';
  readonly models: readonly ProviderModel[] = [{ id: 'model-http-test', label: 'model-http-test' }];
  streamCalls = 0;
  lastRequest?: ResponsesRequest;

  async listModels(): Promise<readonly ProviderModel[]> {
    return this.models;
  }

  async *stream(request: ResponsesRequest): AsyncGenerator<ResponsesEvent> {
    this.streamCalls++;
    this.lastRequest = request;
    yield { type: 'completed', output: [] };
  }
}

async function makeService(board: ReturnType<typeof testBoard>, provider: RouteProvider) {
  const program: Program = {
    version: 1,
    items: [
      {
        id: 'http-synthetic-item',
        title: 'HTTP synthetic context',
        kind: 'workstream',
        child_inventory: 'complete',
      },
    ],
    sources: [],
    relationships: [],
  };
  await board.run(programSave, PERSON, { program });
  const service = new ProgramAssistantService(provider, await localHome());
  const status = await service.chooseModel('model-http-test', null);
  const projection = (
    await board.run((await import('../../library/ops/program.js')).programProject, PERSON, {})
  ).value;
  const input = {
    item_id: 'http-synthetic-item',
    question: 'How should this synthetic item be scheduled?',
    expected_board_key: projection.board_key,
    expected_board_version: projection.board_version,
    expected_portfolio_file_tag: projection.portfolio_file_tag,
    expected_model: status.selected_model,
    expected_preference_tag: status.preference_tag,
    acknowledged: true,
  };
  return { service, status, input };
}

describe('the local person-only Program assistant API', () => {
  it('is absent when an embedding does not provide the local guards', async () => {
    const board = testBoard();
    const provider = new RouteProvider();
    const { service } = await makeService(board, provider);
    const server = testServer(board, { assistant: service, local: false });
    const response = await server.request('/api/assistant/status');
    expect(response.status).toBe(404);
    expect(provider.streamCalls).toBe(0);
  });

  it('streams a disclosed synthetic request for a person and refuses agents before provider use', async () => {
    const board = testBoard();
    const provider = new RouteProvider();
    const { service, status, input } = await makeService(board, provider);
    const before = board.storage.snapshot();
    const person = testServer(board, { assistant: service });
    const statusResponse = await person.request('/api/assistant/status');
    const statusBody = await statusResponse.json();
    expect(statusResponse.status).toBe(200);
    expect(statusBody.value).toMatchObject({
      provider: 'opencodex',
      selected_model: 'model-http-test',
      preference_tag: status.preference_tag,
    });

    const response = await person.request('/api/assistant/program', {
      method: 'POST',
      headers: { accept: 'text/event-stream' },
      body: JSON.stringify(input),
    });
    expect(response.status).toBe(200);
    const events = eventReader(response);
    expect(await events.next()).toMatchObject({
      event: 'disclosure',
      data: {
        type: 'disclosure',
        disclosure: { item_id: 'http-synthetic-item', model: 'model-http-test' },
      },
    });
    expect(await events.next()).toMatchObject({ event: 'completed', data: { type: 'completed' } });
    await events.cancel();
    expect(provider.streamCalls).toBe(1);
    expect(board.storage.snapshot()).toEqual(before);

    const agent = testServer(board, { actor: AGENT, assistant: service });
    const refused = await agent.request('/api/assistant/status');
    expect(refused.status).toBe(403);
    expect(provider.streamCalls).toBe(1);
    expect(person.bugs).toEqual([]);
    expect(agent.bugs).toEqual([]);
  });

  it('sends stale acknowledgement failures on the stream without invoking provider inference', async () => {
    const board = testBoard();
    const provider = new RouteProvider();
    const { service, input } = await makeService(board, provider);
    const server = testServer(board, { assistant: service });
    const response = await server.request('/api/assistant/program', {
      method: 'POST',
      body: JSON.stringify({ ...input, expected_portfolio_file_tag: 'stale-tag' }),
    });
    expect(response.status).toBe(200);
    const events = eventReader(response);
    expect(await events.next()).toMatchObject({
      event: 'error',
      data: { code: 'PROVIDER_STALE_CONTEXT' },
    });
    await events.cancel();
    expect(provider.streamCalls).toBe(0);
    expect(server.bugs).toEqual([]);
  });

  it('rejects a changed selected model and malformed request before the provider prompt call', async () => {
    const board = testBoard();
    const provider = new RouteProvider();
    const { service, input } = await makeService(board, provider);
    const server = testServer(board, { assistant: service });
    const changed = await server.request('/api/assistant/program', {
      method: 'POST',
      body: JSON.stringify({ ...input, expected_model: 'different-model' }),
    });
    const changedEvents = eventReader(changed);
    expect(await changedEvents.next()).toMatchObject({
      event: 'error',
      data: { code: 'PROVIDER_STALE_CONTEXT' },
    });
    await changedEvents.cancel();
    const malformed = await server.request('/api/assistant/program', {
      method: 'POST',
      body: JSON.stringify({ ...input, acknowledged: false, surprise: 'discard-me' }),
    });
    const malformedEvents = eventReader(malformed);
    expect(await malformedEvents.next()).toMatchObject({
      event: 'error',
      data: { code: 'PROVIDER_BAD_REQUEST' },
    });
    await malformedEvents.cancel();
    expect(provider.streamCalls).toBe(0);
  });
});
