/**
 * fast-check, seeded. Property tests are deterministic by default (E1): the same inputs on
 * every machine and every run. To explore, set `CLARA_PROPERTY_SEED=random`, or a number to
 * replay a failure, and `CLARA_PROPERTY_RUNS` to try more cases.
 */
import * as fc from 'fast-check';

const DEFAULT_SEED = 20261116;
const DEFAULT_RUNS = 200;

const seedText = process.env.CLARA_PROPERTY_SEED;
const runs = Number(process.env.CLARA_PROPERTY_RUNS ?? DEFAULT_RUNS);

fc.configureGlobal({
  numRuns: Number.isInteger(runs) && runs > 0 ? runs : DEFAULT_RUNS,
  ...(seedText === 'random' ? {} : { seed: Number(seedText ?? DEFAULT_SEED) || DEFAULT_SEED }),
});

export { fc };
