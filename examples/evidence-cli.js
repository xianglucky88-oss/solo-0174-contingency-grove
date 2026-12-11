#!/usr/bin/env node
// JSON command-line interface for batch evidence inference.
//
// Usage:
//   node examples/evidence-cli.js path/to/spec.json
//
// The spec is a plain JSON document (no functions):
// {
//   "horizon": 3, "discount": 0.9, "seed": 11,
//   "stopStates": ["STOP"],
//   "states": [ { "id": "A", "actions": [ { "id": "go", "outcomes": [...] } ] } ],
//   "policy": { "mode": "table", "table": { "A": { "0": { "go": 0.8 }, "*": {...} } } },
//              or { "mode": "uniform" } / { "mode": "deterministic", "table": {...} },
//   "starts": [ { "id": "alpha", "state": "A", "weight": 2 } ],
//   "batches": [ [fragments...], [fragments...] ],   // preferred: preserves batch arrival
//   "fragments": [ ... ],                            // alternative: one batch
//   "sample": { "startId": "alpha", "count": 10, "seed": 1 },
//   "batchSample": { "count": 10, "seed": 2 }
// }
// stdout receives one JSON object with the report, optional samples and the
// contradiction diagnosis.

import { readFile } from 'node:fs/promises';
import { createBatchEvidence } from '../src/index.js';
import { bigintReplacer } from '../src/evidence/compare.js';

async function main() {
  const specPath = process.argv[2];
  if (!specPath) {
    process.stderr.write('Usage: node examples/evidence-cli.js <spec.json>\n');
    process.exit(2);
  }
  const spec = JSON.parse(await readFile(specPath, 'utf8'));
  if (!Array.isArray(spec.states)) throw new Error('spec.states must be the dynamics input array');
  if (!spec.policy) throw new Error('spec.policy is required');
  if (!Array.isArray(spec.starts) || !spec.starts.length) throw new Error('spec.starts is required');

  const session = createBatchEvidence(spec.states, spec.policy, spec.starts, {
    horizon: spec.horizon,
    discount: spec.discount,
    seed: spec.seed,
    stopStates: spec.stopStates ?? [],
    tolerances: spec.tolerances,
  });

  if (Array.isArray(spec.batches)) {
    for (const batch of spec.batches) session.addFragments(batch);
  } else if (Array.isArray(spec.fragments)) {
    session.addFragments(spec.fragments);
  }

  const output = { report: session.report() };
  if (spec.sample) output.samples = session.sample(spec.sample);
  if (spec.batchSample) output.batchSamples = session.sample({ batch: true, ...spec.batchSample });
  output.contradiction = session.contradiction();

  process.stdout.write(`${JSON.stringify(output, bigintReplacer, 2)}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error?.stack ?? error}\n`);
  process.exit(1);
});
