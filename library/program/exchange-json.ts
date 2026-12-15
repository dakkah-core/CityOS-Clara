/** Lossless byte boundary for isolated exchange candidates. No filesystem access. */
import { createHash } from 'node:crypto';
import { parseDocument } from 'yaml';
import { assertJsonValue } from './merge.js';
import { refuseUnsafeKeys } from './model.js';

export const byteHash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function decimal(value: string): string {
  const parts = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(value);
  if (parts === null) throw new Error('Unsupported number');
  const exponent = Number(parts[4] ?? 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 1000)
    throw new Error('Unsupported number');
  let digits = `${parts[2]}${parts[3] ?? ''}`.replace(/^0+/, '');
  let scale = exponent - (parts[3]?.length ?? 0);
  if (digits === '') return parts[1] === '-' ? '-0' : '0';
  while (digits.endsWith('0')) {
    digits = digits.slice(0, -1);
    scale++;
  }
  return `${parts[1]}${digits}e${scale}`;
}

/** UTF-8 JSON only; preserve original bytes separately, including BOM and whitespace. */
export function parseExchangeJson(bytes: Uint8Array): unknown {
  if (bytes.byteLength > 2_000_000) throw new Error('Exchange exceeds byte limit');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const value: unknown = JSON.parse(text);
  const document = parseDocument(text, { uniqueKeys: true, schema: 'json' });
  if (document.errors.length > 0) throw new Error('Duplicate or unsupported JSON keys');
  for (const token of text.matchAll(
    /"(?:\\.|[^"\\])*"|(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/g,
  )) {
    const raw = token[1];
    if (raw !== undefined) {
      const number = Number(raw);
      if (
        raw.length > 128 ||
        !Number.isFinite(number) ||
        (Number.isInteger(number) && !Number.isSafeInteger(number)) ||
        decimal(raw) !== decimal(String(number))
      )
        throw new Error('Number cannot be preserved');
    }
  }
  assertJsonValue(value);
  refuseUnsafeKeys(value);
  const pending: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  while (pending.length > 0) {
    const frame = pending.pop();
    if (frame === undefined) continue;
    if (frame.depth > 64) throw new Error('JSON nesting exceeds limit');
    const entry = frame.value;
    if (entry === null || typeof entry !== 'object') continue;
    for (const [key, child] of Object.entries(entry)) {
      if (key === 'constructor' || key === 'prototype') throw new Error('Unsafe JSON key');
      pending.push({ value: child, depth: frame.depth + 1 });
    }
  }
  return value;
}
