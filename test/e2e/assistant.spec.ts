import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  PROGRAM_ASSISTANT_EXCLUDED_CATEGORIES,
  programAssistantDisclosureCategories,
  programAssistantModelContext,
  programAssistantSources,
} from '../../library/assistant/context.js';
import type { ProgramProjection } from '../../library/program/projection.js';
import { expect, seriousViolations, test } from './clara.js';

test('Settings keeps direct provider and model choices paired without sending Program context', async ({
  page,
  board,
}) => {
  let selectedProvider: 'opencodex' | 'openai' = 'opencodex';
  let selectedModel: string | null = null;
  let tag: string | null = null;
  const reads: string[] = [];
  const writes: unknown[] = [];
  const status = (provider: 'opencodex' | 'openai') => ({
    provider,
    title: provider === 'openai' ? 'OpenAI direct API' : 'OpenCodex local gateway',
    disclosure: provider === 'openai' ? 'Direct HTTPS may incur charges.' : 'Local gateway.',
    available: true,
    models: [{ id: `${provider}-synthetic`, label: `${provider}-synthetic` }],
    selected_model: provider === selectedProvider ? selectedModel : null,
    preference_tag: tag,
  });
  await page.route('**/api/assistant/status*', async (route) => {
    const url = new URL(route.request().url());
    const provider =
      url.searchParams.get('provider') === 'openai'
        ? 'openai'
        : url.searchParams.get('provider') === 'opencodex'
          ? 'opencodex'
          : selectedProvider;
    reads.push(provider);
    await route.fulfill({ json: { ok: true, value: status(provider) } });
  });
  await page.route('**/api/assistant/preference', async (route) => {
    const input = route.request().postDataJSON() as {
      provider: 'opencodex' | 'openai';
      model: string;
      expected_tag: string | null;
    };
    writes.push(input);
    expect(input.expected_tag).toBe(tag);
    selectedProvider = input.provider;
    selectedModel = input.model;
    tag = 'synthetic-preference-tag';
    await route.fulfill({ json: { ok: true, value: status(selectedProvider) } });
  });
  await board.open(page, 'settings?section=settings-model-provider');
  await page.getByLabel('Provider', { exact: true }).selectOption('openai');
  await page.getByLabel('OpenAI direct API model').selectOption('openai-synthetic');
  await page.getByRole('button', { name: 'Save model choice' }).click();
  await expect(
    page.getByText('Selected openai-synthetic for this machine’s OpenAI direct API assistant.'),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Provider', { exact: true })).toHaveValue('openai');
  await expect(page.getByLabel('OpenAI direct API model')).toHaveValue('openai-synthetic');
  expect(reads).toContain('openai');
  expect(writes).toEqual([{ provider: 'openai', model: 'openai-synthetic', expected_tag: null }]);
});

test('Settings selection, reviewed disclosure and human Apply stay on one local Program item', async ({
  page,
  board,
}) => {
  const portfolioPath = join(board.dir, '.clara', 'program', 'portfolio.json');
  const portfolio = {
    version: 1,
    items: [
      {
        id: 'assistant-schedule-item',
        title: 'Synthetic schedule work',
        kind: 'workstream',
        child_inventory: 'complete',
        progress: 40,
        weight: 2,
        status: 'program-active',
        owner: 'program-owner',
        schedule_state: 'unknown',
        source_ids: ['assistant-source'],
      },
      {
        id: 'assistant-second-item',
        title: 'Second synthetic item',
        kind: 'task',
        child_inventory: 'unknown',
      },
    ],
    sources: [
      {
        id: 'assistant-source',
        title: 'Synthetic schedule note',
        owner: 'Do not send this source owner',
        revision: 'synthetic-rev-1',
        observed_at: '2026-12-14T10:00:00Z',
        classification: 'synthetic',
        uri: 'https://synthetic.example/private-document',
      },
    ],
    relationships: [],
  };
  mkdirSync(dirname(portfolioPath), { recursive: true });
  writeFileSync(portfolioPath, `${JSON.stringify(portfolio, null, 2)}\n`, 'utf8');
  const ticketPath = join(board.dir, '.clara', 'tickets', 'PAY-3.md');
  const ticketBefore = readFileSync(ticketPath, 'utf8');

  let selectedModel: string | null = null;
  let preferenceTag: string | null = null;
  const statusValue = () => ({
    provider: 'opencodex',
    title: 'OpenCodex local gateway',
    disclosure:
      'Clara sends the selected item context and question to this local gateway and its configured upstream provider.',
    available: true,
    models: [
      { id: 'model-synthetic-a', label: 'model-synthetic-a' },
      { id: 'model-synthetic-b', label: 'model-synthetic-b' },
    ],
    selected_model: selectedModel,
    preference_tag: preferenceTag,
  });
  let latestReading: ProgramProjection | undefined;
  let assistantRequest: Record<string, unknown> | undefined;
  await page.route('**/api/assistant/status', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, value: statusValue() }),
    });
  });
  await page.route('**/api/assistant/preference', async (route) => {
    const input = route.request().postDataJSON() as { model: string; expected_tag: string | null };
    expect(input.expected_tag).toBe(preferenceTag);
    selectedModel = input.model;
    preferenceTag = `preference-${input.model}`;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, value: statusValue() }),
    });
  });
  await page.route('**/api/ops/program.project', async (route) => {
    const response = await route.fetch();
    const result = (await response.json()) as { value: ProgramProjection };
    latestReading = result.value;
    await route.fulfill({ response });
  });
  await page.route('**/api/assistant/program', async (route) => {
    assistantRequest = route.request().postDataJSON() as Record<string, unknown>;
    const reading = latestReading;
    const itemId = assistantRequest.item_id as string;
    const question = assistantRequest.question as string;
    const item = reading?.program.items.find((candidate) => candidate.id === itemId);
    if (reading === undefined || item === undefined) {
      await route.fulfill({ status: 409, contentType: 'application/json', body: '{}' });
      return;
    }
    const sources = programAssistantSources(reading.program, item);
    const disclosure = {
      provider: 'opencodex' as const,
      provider_title: 'OpenCodex local gateway',
      model: assistantRequest.expected_model as string,
      preference_tag: assistantRequest.expected_preference_tag as string,
      external_transmission: statusValue().disclosure,
      item_id: itemId,
      ticket_reference_recorded: item.ticket_id ?? null,
      board_key: reading.board_key,
      board_identity_state: 'unbound' as const,
      board_version: reading.board_version,
      portfolio_file_tag: reading.portfolio_file_tag,
      observed_at: new Date(Date.parse(reading.observed_at) + 1000).toISOString(),
      included: {
        program_items: 1 as const,
        ticket_summaries: 0 as const,
        source_metadata: sources.length,
        omitted_source_metadata: Math.max((item.source_ids?.length ?? 0) - sources.length, 0),
      },
      data_categories: programAssistantDisclosureCategories(reading.program, item, question),
      excluded_categories: [...PROGRAM_ASSISTANT_EXCLUDED_CATEGORIES],
    };
    const proposal = {
      item_id: itemId,
      schedule_state: 'scheduled',
      start_date: '2026-12-21',
      due_date: '2026-12-28',
      board_version: reading.board_version,
      portfolio_file_tag: reading.portfolio_file_tag,
      observed_at: reading.observed_at,
      model: assistantRequest.expected_model,
    };
    const events = [
      { type: 'disclosure', disclosure },
      { type: 'text_delta', delta: 'Synthetic proposal, pending your review.' },
      { type: 'proposal', proposal },
      { type: 'completed' },
    ];
    await route.fulfill({
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      contentType: 'text/event-stream; charset=utf-8',
      body: events
        .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
        .join(''),
    });
  });

  await board.open(page, 'settings?section=settings-model-provider');
  await page.getByLabel('OpenCodex model').selectOption('model-synthetic-a');
  await page.getByRole('button', { name: 'Save model choice' }).click();
  await expect(
    page.getByText('Selected model-synthetic-a for this machine’s OpenCodex assistant.'),
  ).toBeVisible();
  await page.evaluate(() => {
    location.hash = '#/program';
  });
  await expect(page.getByRole('heading', { name: 'Program tracker' })).toBeVisible();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  const table = page.getByRole('table');
  await table.getByRole('button', { name: 'Synthetic schedule work' }).click();
  const assistant = page.getByRole('region', { name: 'Program assistant' });
  await expect(assistant.getByText('Before you ask')).toBeVisible();
  const exactContext = assistant.locator('pre');
  await expect(exactContext).toContainText('assistant-source');
  await expect(exactContext).toContainText('Synthetic schedule note');
  await expect(exactContext).not.toContainText('private-document');
  await expect(exactContext).not.toContainText('Do not send this source owner');
  await expect(
    assistant.getByText(
      /Board key, version, portfolio tag and observation time are local Clara checks/,
    ),
  ).toBeVisible();
  await expect(await seriousViolations(page)).toEqual([]);
  expect(JSON.parse((await exactContext.textContent()) ?? '{}')).toEqual(
    programAssistantModelContext(latestReading?.program as ProgramProjection['program'], {
      id: 'assistant-schedule-item',
      title: 'Synthetic schedule work',
      kind: 'workstream',
      child_inventory: 'complete',
      progress: 40,
      weight: 2,
      status: 'program-active',
      owner: 'program-owner',
      schedule_state: 'unknown',
      source_ids: ['assistant-source'],
    }),
  );

  const question = assistant.getByRole('textbox', { name: 'Ask about this Program item' });
  const acknowledgement = assistant.getByRole('checkbox', {
    name: 'I reviewed the scope above and confirm sending it with my question to OpenCodex.',
  });
  const ask = assistant.getByRole('button', { name: 'Ask OpenCodex' });
  await question.fill('What is a cautious synthetic schedule?');
  await expect(ask).toBeDisabled();
  await acknowledgement.check();
  await expect(ask).toBeEnabled();
  await question.fill('What changed in the request?');
  await expect(acknowledgement).not.toBeChecked();
  await expect(ask).toBeDisabled();
  await acknowledgement.check();

  await table.getByRole('button', { name: 'Second synthetic item' }).click();
  const secondAssistant = page.getByRole('region', { name: 'Program assistant' });
  await expect(secondAssistant.getByRole('checkbox')).not.toBeChecked();
  await expect(secondAssistant.getByRole('button', { name: 'Ask OpenCodex' })).toBeDisabled();
  await table.getByRole('button', { name: 'Synthetic schedule work' }).click();
  await expect(assistant.getByRole('checkbox')).not.toBeChecked();

  await assistant.getByRole('checkbox').check();
  selectedModel = 'model-synthetic-b';
  preferenceTag = 'preference-model-synthetic-b';
  await assistant.getByRole('button', { name: 'Refresh availability' }).click();
  await expect(assistant.getByText(/model-synthetic-b/)).toBeVisible();
  await expect(assistant.getByRole('checkbox')).not.toBeChecked();
  selectedModel = 'model-synthetic-a';
  preferenceTag = 'preference-model-synthetic-a';
  await assistant.getByRole('button', { name: 'Refresh availability' }).click();
  await expect(assistant.getByText(/model-synthetic-a/)).toBeVisible();
  await expect(assistant.getByRole('checkbox')).not.toBeChecked();
  await assistant.getByRole('checkbox').check();

  const beforeAskText = readFileSync(portfolioPath, 'utf8');
  await ask.click();
  await expect(assistant.getByText('Synthetic proposal, pending your review.')).toBeVisible();
  await expect(
    assistant.getByRole('heading', { name: 'Review proposed schedule change' }),
  ).toBeVisible();
  await expect(await seriousViolations(page)).toEqual([]);
  expect(assistantRequest).toMatchObject({
    item_id: 'assistant-schedule-item',
    expected_board_key: latestReading?.board_key,
    expected_board_version: latestReading?.board_version,
    expected_portfolio_file_tag: latestReading?.portfolio_file_tag,
    expected_model: 'model-synthetic-a',
    expected_preference_tag: 'preference-model-synthetic-a',
    acknowledged: true,
    question: 'What changed in the request?',
  });
  expect(readFileSync(portfolioPath, 'utf8')).toBe(beforeAskText);
  const review = assistant.getByRole('checkbox', {
    name: 'I reviewed this exact diff and want to save it to the recorded portfolio.',
  });
  await expect(
    assistant.getByRole('button', { name: 'Apply schedule to recorded portfolio' }),
  ).toBeDisabled();
  await review.check();
  await assistant.getByRole('button', { name: 'Apply schedule to recorded portfolio' }).click();
  await expect(
    assistant.getByText('Saved only the schedule fields for Program item assistant-schedule-item.'),
  ).toBeVisible();
  const beforeObject = JSON.parse(beforeAskText) as {
    items: { id: string; [key: string]: unknown }[];
    [key: string]: unknown;
  };
  const expected = structuredClone(beforeObject);
  const expectedItem = expected.items.find((entry) => entry.id === 'assistant-schedule-item');
  if (expectedItem === undefined) throw new Error('Synthetic Program item fixture was lost.');
  expectedItem.schedule_state = 'scheduled';
  expectedItem.start_date = '2026-12-21';
  expectedItem.due_date = '2026-12-28';
  expect(JSON.parse(readFileSync(portfolioPath, 'utf8'))).toEqual(expected);
  expect(readFileSync(ticketPath, 'utf8')).toBe(ticketBefore);
  expect(await seriousViolations(page)).toEqual([]);
});

test.describe('the Program assistant on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('cancelling the stream leaves no proposal or portfolio write', async ({ page, board }) => {
    const portfolioPath = join(board.dir, '.clara', 'program', 'portfolio.json');
    const portfolio = {
      version: 1,
      items: [
        {
          id: 'cancel-item',
          title: 'Synthetic cancellable work',
          kind: 'task',
          child_inventory: 'complete',
        },
      ],
      sources: [],
      relationships: [],
    };
    mkdirSync(dirname(portfolioPath), { recursive: true });
    writeFileSync(portfolioPath, `${JSON.stringify(portfolio, null, 2)}\n`, 'utf8');
    const before = readFileSync(portfolioPath, 'utf8');
    await page.route('**/api/assistant/status', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          value: {
            provider: 'opencodex',
            title: 'OpenCodex local gateway',
            disclosure: 'Synthetic local route.',
            available: true,
            models: [{ id: 'model-synthetic', label: 'model-synthetic' }],
            selected_model: 'model-synthetic',
            preference_tag: 'synthetic-pref-tag',
          },
        }),
      }),
    );
    let requestStartedResolve: (() => void) | undefined;
    let releaseRoute: (() => void) | undefined;
    const requestStarted = new Promise<void>((resolve) => {
      requestStartedResolve = resolve;
    });
    await page.route('**/api/assistant/program', async (route) => {
      requestStartedResolve?.();
      await new Promise<void>((resolve) => {
        releaseRoute = resolve;
      });
      try {
        await route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' });
      } catch {
        // The page intentionally cancelled the pending fetch.
      }
    });
    await board.open(page, 'program');
    await page.getByRole('button', { name: 'Table', exact: true }).click();
    await page
      .getByRole('table')
      .getByRole('button', { name: 'Synthetic cancellable work' })
      .click();
    const assistant = page.getByRole('region', { name: 'Program assistant' });
    await expect(assistant.getByText('Before you ask')).toBeVisible();
    await expect(assistant).toContainText('Synthetic local route.');
    const question = assistant.getByRole('textbox', { name: 'Ask about this Program item' });
    const questionBox = await question.boundingBox();
    expect(questionBox?.height).toBeGreaterThanOrEqual(40);
    expect(
      await question.evaluate((field) => Number.parseFloat(getComputedStyle(field).fontSize)),
    ).toBeGreaterThanOrEqual(16);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await expect(await seriousViolations(page)).toEqual([]);
    await question.fill('Cancel this synthetic request.');
    await assistant.getByRole('checkbox').check();
    const ask = assistant.getByRole('button', { name: 'Ask OpenCodex' });
    expect(
      Number.parseFloat(
        await ask.evaluate((button) => getComputedStyle(button, '::before').height),
      ),
    ).toBeGreaterThanOrEqual(40);
    await ask.tap();
    await requestStarted;
    const cancel = assistant.getByRole('button', { name: 'Cancel request' });
    await expect(cancel).toBeVisible();
    expect(
      Number.parseFloat(
        await cancel.evaluate((button) => getComputedStyle(button, '::before').height),
      ),
    ).toBeGreaterThanOrEqual(40);
    await cancel.tap();
    await expect(
      assistant.getByText('Cancelled. No proposal was completed or saved.'),
    ).toBeVisible();
    await expect(
      assistant.getByRole('button', { name: 'Apply schedule to recorded portfolio' }),
    ).toHaveCount(0);
    expect(readFileSync(portfolioPath, 'utf8')).toBe(before);
    await expect(await seriousViolations(page)).toEqual([]);
    releaseRoute?.();
    await expect(page.getByRole('heading', { name: 'Program tracker' })).toBeVisible();
  });
});

test('a changed portfolio discards a completed proposal and requires a fresh request', async ({
  page,
  board,
}) => {
  const portfolioPath = join(board.dir, '.clara', 'program', 'portfolio.json');
  const portfolio = {
    version: 1,
    items: [
      {
        id: 'stale-apply-item',
        title: 'Synthetic work with a stale proposal',
        kind: 'task',
        child_inventory: 'complete',
        schedule_state: 'unknown',
      },
    ],
    sources: [],
    relationships: [],
  };
  mkdirSync(dirname(portfolioPath), { recursive: true });
  writeFileSync(portfolioPath, `${JSON.stringify(portfolio, null, 2)}\n`, 'utf8');

  let latestReading: ProgramProjection | undefined;
  const requests: Record<string, unknown>[] = [];
  let saveOperations = 0;
  await page.route('**/api/assistant/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        value: {
          provider: 'opencodex',
          title: 'OpenCodex local gateway',
          disclosure: 'Synthetic local route.',
          available: true,
          models: [{ id: 'model-synthetic', label: 'model-synthetic' }],
          selected_model: 'model-synthetic',
          preference_tag: 'synthetic-pref-tag',
        },
      }),
    }),
  );
  await page.route('**/api/ops/program.project', async (route) => {
    const response = await route.fetch();
    const result = (await response.json()) as { value: ProgramProjection };
    latestReading = result.value;
    await route.fulfill({ response });
  });
  await page.route('**/api/ops/program.save', async (route) => {
    saveOperations += 1;
    await route.continue();
  });
  await page.route('**/api/assistant/program', async (route) => {
    const request = route.request().postDataJSON() as Record<string, unknown>;
    requests.push(request);
    const reading = latestReading;
    const itemId = request.item_id as string;
    const question = request.question as string;
    const item = reading?.program.items.find((candidate) => candidate.id === itemId);
    if (reading === undefined || item === undefined) {
      await route.fulfill({ status: 409, contentType: 'application/json', body: '{}' });
      return;
    }
    const sources = programAssistantSources(reading.program, item);
    const disclosure = {
      provider: 'opencodex' as const,
      provider_title: 'OpenCodex local gateway',
      model: request.expected_model as string,
      preference_tag: request.expected_preference_tag as string,
      external_transmission: 'Synthetic local route.',
      item_id: itemId,
      ticket_reference_recorded: item.ticket_id ?? null,
      board_key: reading.board_key,
      board_identity_state: 'unbound' as const,
      board_version: reading.board_version,
      portfolio_file_tag: reading.portfolio_file_tag,
      observed_at: reading.observed_at,
      included: {
        program_items: 1 as const,
        ticket_summaries: 0 as const,
        source_metadata: sources.length,
        omitted_source_metadata: Math.max((item.source_ids?.length ?? 0) - sources.length, 0),
      },
      data_categories: programAssistantDisclosureCategories(reading.program, item, question),
      excluded_categories: [...PROGRAM_ASSISTANT_EXCLUDED_CATEGORIES],
    };
    const proposal = {
      item_id: itemId,
      schedule_state: 'scheduled',
      start_date: '2026-12-21',
      due_date: '2026-12-28',
      board_version: reading.board_version,
      portfolio_file_tag: reading.portfolio_file_tag,
      observed_at: reading.observed_at,
      model: request.expected_model,
    };
    const events = [
      { type: 'disclosure', disclosure },
      { type: 'text_delta', delta: 'Synthetic schedule proposal.' },
      { type: 'proposal', proposal },
      { type: 'completed' },
    ];
    await route.fulfill({
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      contentType: 'text/event-stream; charset=utf-8',
      body: events
        .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
        .join(''),
    });
  });

  await board.open(page, 'program');
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page
    .getByRole('table')
    .getByRole('button', { name: 'Synthetic work with a stale proposal' })
    .click();
  const assistant = page.getByRole('region', { name: 'Program assistant' });
  await assistant
    .getByRole('textbox', { name: 'Ask about this Program item' })
    .fill('Suggest one synthetic schedule.');
  await assistant.getByRole('checkbox').check();
  await assistant.getByRole('button', { name: 'Ask OpenCodex' }).click();
  await expect(
    assistant.getByRole('heading', { name: 'Review proposed schedule change' }),
  ).toBeVisible();
  const firstTag = requests[0]?.expected_portfolio_file_tag;
  expect(typeof firstTag).toBe('string');

  const changed = JSON.parse(readFileSync(portfolioPath, 'utf8')) as {
    items: { id: string; [key: string]: unknown }[];
    [key: string]: unknown;
  };
  changed.items.push({
    id: 'concurrent-item',
    title: 'Preserved concurrent portfolio edit',
    kind: 'task',
    child_inventory: 'unknown',
  });
  writeFileSync(portfolioPath, `${JSON.stringify(changed, null, 2)}\n`, 'utf8');
  const concurrentBytes = readFileSync(portfolioPath, 'utf8');

  await assistant
    .getByRole('checkbox', {
      name: 'I reviewed this exact diff and want to save it to the recorded portfolio.',
    })
    .check();
  await assistant.getByRole('button', { name: 'Apply schedule to recorded portfolio' }).click();
  await expect(
    assistant.getByText(/The selected item or portfolio changed\. The proposal was discarded/),
  ).toBeVisible();
  await expect(
    assistant.getByRole('heading', { name: 'Review proposed schedule change' }),
  ).toHaveCount(0);
  await expect(
    assistant.getByRole('button', { name: 'Apply schedule to recorded portfolio' }),
  ).toHaveCount(0);
  expect(saveOperations).toBe(0);
  expect(readFileSync(portfolioPath, 'utf8')).toBe(concurrentBytes);
  const afterConflict = JSON.parse(concurrentBytes) as {
    items: { id: string; [key: string]: unknown }[];
    [key: string]: unknown;
  };
  expect(afterConflict.items.find((entry) => entry.id === 'concurrent-item')).toBeDefined();
  expect(afterConflict.items[0]).not.toHaveProperty('start_date');
  expect(afterConflict.items[0]).not.toHaveProperty('due_date');

  await page.evaluate(() => {
    location.hash = '#/program';
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Program tracker' })).toBeVisible();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page
    .getByRole('table')
    .getByRole('button', { name: 'Synthetic work with a stale proposal' })
    .click();
  const refreshedAssistant = page.getByRole('region', { name: 'Program assistant' });
  await refreshedAssistant
    .getByRole('textbox', { name: 'Ask about this Program item' })
    .fill('Suggest one synthetic schedule.');
  await refreshedAssistant.getByRole('checkbox').check();
  await refreshedAssistant.getByRole('button', { name: 'Ask OpenCodex' }).click();
  await expect(
    refreshedAssistant.getByRole('heading', { name: 'Review proposed schedule change' }),
  ).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[1]?.expected_portfolio_file_tag).toBe(latestReading?.portfolio_file_tag);
  expect(requests[1]?.expected_portfolio_file_tag).not.toBe(firstTag);
  expect(saveOperations).toBe(0);
  expect(readFileSync(portfolioPath, 'utf8')).toBe(concurrentBytes);
});
