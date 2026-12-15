/** Read-only review of explicitly supplied exchange files. This command never writes a board. */
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { parseArgs } from 'node:util';
import {
  captureExchange,
  type GraphExchangeMapping,
  planGraphExchange,
} from '../../library/program/exchange-candidate.js';
import { parseExchangeJson } from '../../library/program/exchange-json.js';

function readBoundedFile(path: string, limit: number): Uint8Array {
  const before = lstatSync(path);
  if (!before.isFile() || before.isSymbolicLink() || before.size > limit)
    throw new Error('Expected a regular file within the size limit');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino)
      throw new Error('File changed while opening');
    const buffer = Buffer.alloc(limit + 1);
    let size = 0;
    while (size < buffer.length) {
      const count = readSync(fd, buffer, size, buffer.length - size, null);
      if (count === 0) break;
      size += count;
    }
    const after = fstatSync(fd);
    if (size > limit || after.size !== opened.size || after.mtimeMs !== opened.mtimeMs)
      throw new Error('File changed or exceeds the size limit');
    return buffer.subarray(0, size);
  } finally {
    closeSync(fd);
  }
}

try {
  const { values } = parseArgs({
    options: {
      source: { type: 'string' },
      mapping: { type: 'string' },
      target: { type: 'string' },
      namespace: { type: 'string' },
      revision: { type: 'string' },
      'observed-at': { type: 'string' },
    },
    strict: true,
  });
  const { source, mapping, target, namespace, revision } = values;
  const observed_at = values['observed-at'];
  if (!source || !mapping || !target || !namespace || !revision || !observed_at)
    throw new Error('Missing arguments');
  const envelope = captureExchange(readBoundedFile(source, 2_000_000), {
    namespace,
    revision,
    observed_at,
  });
  const rules = parseExchangeJson(readBoundedFile(mapping, 1_000_000)) as GraphExchangeMapping;
  const plan = planGraphExchange(envelope, rules, readBoundedFile(target, 2_000_000));
  // The full plan contains source and target bytes. Print only the review summary.
  process.stdout.write(
    `${JSON.stringify(
      {
        version: plan.version,
        mapper_version: plan.mapper_version,
        source_namespace: plan.source_namespace,
        source_revision: plan.source_revision,
        source_observed_at: plan.source_observed_at,
        source_sha256: plan.source_sha256,
        target_sha256: plan.target_sha256,
        post_sha256: plan.post_sha256,
        digest: plan.digest,
        applicable: plan.applicable,
        rows: plan.rows,
        issues: plan.issues,
      },
      null,
      2,
    )}\n`,
  );
  if (!plan.applicable) process.exitCode = 2;
} catch {
  // Parser errors can contain input excerpts. Keep them out of diagnostics.
  process.stderr.write(
    'Could not prepare exchange review. Check the required arguments, file sizes, JSON and mapping schema.\n',
  );
  process.exitCode = 1;
}
