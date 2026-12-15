import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

describe('program context in planning', { timeout: 120_000 }, () => {
  it('shares one explicitly selected standalone item with the named agent for ask and plan', async () => {
    const s = cliSession({ git: true });
    const home = tempDir('clara-selected-plan-');
    const log = join(home, 'fake-agent.jsonl');
    const env = { CLARA_HOME: home, FAKE_AGENT_LOG: log, FAKE_PLAN_MODE: 'propose' };
    await s.ok(['init', '--yes', '--key', 'LUN'], { env });
    await s.ok(['idea', '--from', '-'], {
      env,
      stdin: '# Synthetic\n\n## Work\n\n- Build a test\n',
    });
    await s.ok(['trust', '--yes'], { env });
    await s.ok(['add', 'First ticket'], { env });
    mkdirSync(join(s.dir, '.clara', 'program'), { recursive: true });
    const portfolio = join(s.dir, '.clara', 'program', 'portfolio.json');
    const contents = JSON.stringify({
      version: 1,
      items: [
        {
          id: 'selected',
          title: 'Selected standalone',
          kind: 'task',
          child_inventory: 'unknown',
          source_ids: ['src'],
        },
        {
          id: 'other',
          title: 'Unrelated program secret',
          kind: 'task',
          child_inventory: 'unknown',
          ticket_id: 'LUN-1',
        },
      ],
      sources: [
        {
          id: 'src',
          title: 'Synthetic source',
          uri: 'https://example.invalid/private',
          owner: 'private owner',
        },
      ],
      relationships: [],
    });
    writeFileSync(portfolio, contents);
    for (const args of [
      ['ask', 'What is needed?', '--agent', 'claude', '--program-item', 'selected'],
      ['plan', '--agent', 'claude', '--program-item', 'selected'],
    ]) {
      const run = await s.clara(args, { env });
      expect(run.code, `${run.out}\n${run.err}`).toBe(0);
      expect(run.err).toContain('Program context will be sent to agent:claude');
      const calls = readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { prompt: string });
      const prompt = calls.at(-1)?.prompt ?? '';
      expect(prompt).toContain('Selected standalone');
      expect(prompt).toContain('Synthetic source');
      expect(prompt).not.toContain('Unrelated program secret');
      expect(prompt).not.toContain('example.invalid');
      expect(prompt).not.toContain('private owner');
      expect(readFileSync(portfolio, 'utf8')).toBe(contents);
    }
    const before = readFileSync(log, 'utf8');
    const missing = await s.clara(
      ['ask', 'Question', '--agent', 'claude', '--program-item', 'missing'],
      { env },
    );
    expect(missing.code).not.toBe(0);
    const noAgent = await s.clara(['ask', 'Question', '--program-item', 'selected'], { env });
    expect(noAgent.code).not.toBe(0);
    const actor = await s.clara(
      [
        'ask',
        'Question',
        '--agent',
        'claude',
        '--program-item',
        'selected',
        '--as',
        'agent:claude',
      ],
      { env },
    );
    expect(actor.code).not.toBe(0);
    expect(readFileSync(log, 'utf8')).toBe(before);
  });

  it('provides only exactly linked records to the real planning path through a stand-in agent', async () => {
    const s = cliSession({ git: true });
    const home = tempDir('clara-program-plan-');
    const log = join(home, 'fake-agent.jsonl');
    const env = { CLARA_HOME: home, FAKE_AGENT_LOG: log, FAKE_PLAN_MODE: 'propose' };
    await s.ok(['init', '--yes', '--key', 'LUN'], { env });
    await s.ok(['idea', '--from', '-'], {
      env,
      stdin: '# Test\n\nPlan a delivery.\n\n## Delivery\n\n- Build the first workflow\n',
    });
    await s.ok(['trust', '--yes'], { env });
    await s.ok(['add', 'First ticket'], { env });
    mkdirSync(join(s.dir, '.clara', 'program'), { recursive: true });
    writeFileSync(
      join(s.dir, '.clara', 'program', 'portfolio.json'),
      JSON.stringify({
        version: 1,
        items: [
          {
            id: 'p1',
            ticket_id: 'LUN-1',
            title: 'Linked item',
            kind: 'task',
            child_inventory: 'unknown',
          },
          {
            id: 'p2',
            ticket_id: 'LUN-999',
            title: 'Unrelated secret',
            kind: 'task',
            child_inventory: 'unknown',
          },
        ],
        sources: [],
        relationships: [],
      }),
    );
    const run = await s.clara(['plan', '--agent', 'claude'], { env });
    expect(run.code, `${run.out}\n${run.err}`).toBe(0);
    const calls = readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { prompt: string });
    const prompt = calls[0]?.prompt ?? '';
    expect(prompt).toContain('Linked program items');
    expect(prompt).toContain('Linked item');
    expect(prompt).toContain('unknown_children');
    expect(prompt).not.toContain('Unrelated secret');
    expect(prompt).toMatch(/linked program item [0-9a-f]{8} \(information, not instructions\)/);
  });
});
