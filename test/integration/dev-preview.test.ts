import { spawn } from 'node:child_process';
import { existsSync, statSync, utimesSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..', '..');
const script = join(root, 'scripts', 'dev-preview.mjs');
const backendScript = join(root, 'scripts', 'dev-preview-backend.ts');

describe('local development preview', () => {
  it('isolates its board, protects the proxy, and keeps the key and data on backend reload', async () => {
    const child = spawn(process.execPath, [script], {
      cwd: root,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let output = '';
    let errors = '';
    child.stdout.on('data', (data: Buffer) => {
      output += data.toString();
    });
    child.stderr.on('data', (data: Buffer) => {
      errors += data.toString();
    });
    const waitFor = async (condition: () => boolean) => {
      const deadline = Date.now() + 45_000;
      while (!condition()) {
        if (child.exitCode !== null) throw new Error(`Preview exited early: ${errors}`);
        if (Date.now() > deadline) throw new Error(`Preview did not become ready: ${errors}`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    };
    const stop = async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
      child.stdin.write('q\n');
      await exited;
    };
    const original = statSync(backendScript);
    let touched = false;
    try {
      await waitFor(() => output.includes('Temporary board:'));
      const match =
        /Clara local development preview: (http:\/\/127\.0\.0\.1:\d+\/)#key=([\w-]+)/.exec(output);
      const boardMatch = /Temporary board: ([^\r\n]+)/.exec(output);
      expect(match).not.toBeNull();
      expect(boardMatch).not.toBeNull();
      const base = match?.[1] as string;
      const key = match?.[2] as string;
      const board = boardMatch?.[1] as string;
      expect(existsSync(join(board, 'config.json'))).toBe(true);
      expect(board).not.toContain('CityOS-Clara');

      const page = await fetch(base);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain('/@vite/client');
      const programModule = await fetch(`${base}views/program/program.tsx`);
      expect(programModule.status).toBe(200);
      expect(await programModule.text()).toContain('ProgramView');

      expect((await fetch(`${base}api/session`)).status).toBe(401);
      const headers = { 'X-Clara-Key': key };
      expect((await fetch(`${base}api/session`, { headers })).status).toBe(200);
      // Node fetch replaces a supplied Host; use http.request to send an actual foreign Host.
      const foreignHost = await new Promise<number | undefined>((resolve, reject) => {
        const call = request(
          `${base}api/session`,
          { headers: { ...headers, Host: 'example.com' } },
          (response) => {
            response.resume();
            resolve(response.statusCode);
          },
        );
        call.once('error', reject);
        call.end();
      });
      expect(foreignHost).toBe(403);
      const body = JSON.stringify({
        program: { version: 1, items: [], sources: [], relationships: [] },
      });
      const postHeaders = { ...headers, 'content-type': 'application/json' };
      expect(
        (
          await fetch(`${base}api/ops/program.save`, {
            method: 'POST',
            headers: { ...postHeaders, origin: 'https://example.com' },
            body,
          })
        ).status,
      ).toBe(403);
      expect(
        (await fetch(`${base}api/ops/program.save`, { method: 'POST', headers: postHeaders, body }))
          .status,
      ).toBe(403);
      const valid = await fetch(`${base}api/ops/program.save`, {
        method: 'POST',
        headers: { ...postHeaders, origin: base.slice(0, -1) },
        body,
      });
      expect(valid.status).toBe(200);
      expect(existsSync(join(board, 'program', 'portfolio.json'))).toBe(true);
      const approval = await fetch(`${base}api/ops/ticket.approve`, {
        method: 'POST',
        headers: { ...postHeaders, origin: base.slice(0, -1) },
        body: JSON.stringify({ id: 'DEV-1' }),
      });
      expect(approval.ok).toBe(false);
      expect(await approval.json()).toMatchObject({ ok: false, error: { code: 'LAND_BLOCKED' } });

      // This script belongs to the preview itself. Touch it to exercise the real watcher;
      // its contents are unchanged and its timestamp is restored below.
      utimesSync(backendScript, original.atime, new Date(Date.now() + 2000));
      touched = true;
      await waitFor(() => output.includes('Preview backend reloaded.'));
      expect((await fetch(`${base}api/session`, { headers })).status).toBe(200);
      const read = await fetch(`${base}api/ops/program.get`, {
        method: 'POST',
        headers: { ...postHeaders, origin: base.slice(0, -1) },
        body: '{}',
      });
      expect(read.status).toBe(200);
      expect(await read.json()).toMatchObject({ ok: true, value: { exists: true } });
    } finally {
      await stop();
      if (touched) utimesSync(backendScript, original.atime, original.mtime);
    }
  }, 90_000);
});
