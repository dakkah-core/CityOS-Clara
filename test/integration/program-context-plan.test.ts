import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cliSession } from '../helpers/cli.js';
import { tempDir } from '../helpers/tmp.js';

describe('program context in planning', { timeout: 120_000 }, () => {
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
