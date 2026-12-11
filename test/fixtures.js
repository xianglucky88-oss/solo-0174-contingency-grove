import { createDynamics } from '../src/index.js';

// Canonical demo scenario from examples/workflows.js (horizon 2, discount 0.8).
export function demoStates(branchOutcomes) {
  return [
    {
      id: 'start',
      actions: [
        { id: 'hold', outcomes: [{ next: 'end', reward: 1.6, probability: 1 }] },
        { id: 'branch', outcomes: branchOutcomes ?? [
          { next: 'boost', reward: 0, probability: 0.75 },
          { next: 'end', reward: -1, probability: 0.25 },
        ] },
      ],
    },
    { id: 'boost', actions: [{ id: 'collect', outcomes: [{ next: 'end', reward: 5, probability: 1 }] }] },
    { id: 'end', actions: [] },
  ];
}

export const demoOptions = { horizon: 2, discount: 0.8, seed: 51 };

// Equivalent writings of the same branch distribution over (next, reward).
export const equivalentWritings = {
  original: [
    { next: 'boost', reward: 0, probability: 0.75 },
    { next: 'end', reward: -1, probability: 0.25 },
  ],
  reordered: [
    { next: 'end', reward: -1, probability: 0.25 },
    { next: 'boost', reward: 0, probability: 0.75 },
  ],
  splitRows: [
    { next: 'boost', reward: 0, probability: 0.3 },
    { next: 'boost', reward: 0, probability: 0.45 },
    { next: 'end', reward: -1, probability: 0.25 },
  ],
  rawWeights: [
    { next: 'boost', reward: 0, probability: 3 },
    { next: 'boost', reward: 0, probability: 4.5 },
    { next: 'end', reward: -1, probability: 2.5 },
  ],
  splitBoth: [
    { next: 'boost', reward: 0, probability: 0.1 },
    { next: 'boost', reward: 0, probability: 0.2 },
    { next: 'boost', reward: 0, probability: 0.45 },
    { next: 'end', reward: -1, probability: 0.1 },
    { next: 'end', reward: -1, probability: 0.15 },
  ],
};

export function buildDemoModel(writing) {
  return createDynamics(demoStates(writing));
}

// Order-independent canonical ledger of a root report: action visits plus
// per-canonical-branch draw/residency/fallback accounting. Includes the
// table-specific member ordinals (valid when comparing the SAME original table
// across chunked/one-shot runs).
export function canonicalLedger(report) {
  return report.actions.map((action) => ({
    id: action.id,
    visits: action.visits,
    branches: action.branches.map((branch) => ({
      key: branch.key,
      draws: branch.draws,
      resident: branch.resident,
      simulated: branch.simulated,
      fallbackDraws: branch.fallbackDraws,
      ordinals: branch.ordinals,
    })),
  }));
}

// Cross-writing equivalence ledger: canonical identity and accounting only.
// Original ordinal identities intentionally differ across reorder/split
// writings, so they are excluded here. Moments and continuation-node visits are
// included because canonical traces must be numerically identical.
export function equivalenceLedger(report) {
  return report.actions.map((action) => ({
    id: action.id,
    visits: action.visits,
    mean: action.mean,
    variance: action.variance,
    branches: action.branches.map((branch) => [
      branch.key,
      branch.draws,
      branch.nodeVisits,
      branch.resident,
      branch.simulated,
      branch.fallbackDraws,
    ]),
  }));
}

// Map every recorded path to its canonical continuation-class sequence using
// the model's own frozen tables.
export function recordClassSequences(model, start, records) {
  return records.map((record) => {
    let state = start;
    return record.path.map((step) => {
      const action = model.actions(state).find((candidate) => candidate.id === step.action);
      if (!action) throw new Error(`Unknown action ${step.action}`);
      const group = action.canonical.groups.find((candidate) => candidate.ordinals.includes(step.ordinal));
      const event = action.outcomes[step.ordinal];
      state = event.next;
      return group.key;
    });
  });
}
