// Shared synthetic batch for the evidence demo workflows and CLI spec.
//
// Timeline convention: step t is the action epoch at state s_t (start = t=0).
//   A      : go (0.999 -> B reward 0; 0.001 -> C reward 2), wait (-> A, 0)
//   B      : finish -> STOP (designated stop, reward 7)
//   C      : collect -> END (natural end, reward 3)
//   STOP   : marked designated stop (still lists `leave`, but stop wins)
//   END    : no actions (natural end)
//   HALT   : marked designated stop with no actions (step-zero stop start)
//   X      : only -> END (reward 1)
//   L      : loop -> L (reward 1), so with horizon 3 it expires at step 3
//
// The shared specified policy is stochastic and step-dependent at A.

export const EVIDENCE_STATES = [
  {
    id: 'A',
    actions: [
      {
        id: 'go',
        outcomes: [
          { next: 'B', reward: 0, probability: 0.999 },
          { next: 'C', reward: 2, probability: 0.001 },
        ],
      },
      { id: 'wait', outcomes: [{ next: 'A', reward: 0, probability: 1 }] },
    ],
  },
  { id: 'B', actions: [{ id: 'finish', outcomes: [{ next: 'STOP', reward: 7, probability: 1 }] }] },
  { id: 'C', actions: [{ id: 'collect', outcomes: [{ next: 'END', reward: 3, probability: 1 }] }] },
  {
    id: 'STOP',
    actions: [{ id: 'leave', outcomes: [{ next: 'A', reward: 100, probability: 1 }] }],
  },
  { id: 'END', actions: [] },
  { id: 'HALT', actions: [] },
  { id: 'X', actions: [{ id: 'only', outcomes: [{ next: 'END', reward: 1, probability: 1 }] }] },
  { id: 'L', actions: [{ id: 'loop', outcomes: [{ next: 'L', reward: 1, probability: 1 }] }] },
];

export const EVIDENCE_STOP_STATES = ['STOP', 'HALT'];

export function evidencePolicy(state, step, actionIds) {
  if (state === 'A') {
    if (step === 0) return { go: 0.8, wait: 0.2 };
    return { go: 1, wait: 0 };
  }
  // Every other reachable decision state has a single intended action.
  return Object.fromEntries(actionIds.map((id) => [id, 1]));
}

export const EVIDENCE_STARTS = [
  { id: 'alpha', state: 'A', weight: 2 },
  { id: 'beta', state: 'HALT', weight: 1 },
  { id: 'gamma', state: 'X', weight: 0 },
  { id: 'delta', state: 'A', weight: 3 },
  { id: 'iota', state: 'L', weight: 1 },
];

// Hand-computed reference values (discount 0.9, horizon 3).
export const HAND = {
  actionGoOnly: {
    q: 0.8,
    stopTime2: 0.999,
    naturalTime2: 0.001,
    mean: 6.2984,
    variance: 0.00255744,
  },
  rareFullPath: { q: 0.8 * 0.001, naturalTime2: 1, return: 2 + 0.9 * 3 },
  batchQ: (2 * 0.0008 + 1 + 0 * 1 + 3 * 0 + 1) / 7,
  batchLogNumerator: Math.log(2 * 0.0008 + 1 + 1),
  alphaShare: (2 * 0.0008) / (2 * 0.0008 + 1 + 1),
  betaShare: 1 / (2 * 0.0008 + 1 + 1),
  iotaReturn: 1 + 0.9 + 0.81,
  alphaReturn: 2 + 0.9 * 3,
  batchMean: (0.0016 * 4.7 + 1 * 0 + 1 * (1 + 0.9 + 0.81)) / (2 * 0.0008 + 1 + 1),
};

// The canonical two-batch record set. Batch 1 carries two same-step fragments
// for alpha step 0; batch 2 carries alpha step 1 plus delta's bad ordinal.
export const MAIN_RECORDS = [
  { id: 'alpha-action-0', start: 'alpha', step: 0, action: 'go', source: 'field-team-1' },
  { id: 'alpha-ordinal-0', start: 'alpha', step: 0, ordinal: 1, source: 'field-team-1' },
  { id: 'alpha-action-1', start: 'alpha', step: 1, action: 'collect', source: 'field-team-2' },
  { id: 'alpha-ordinal-1', start: 'alpha', step: 1, ordinal: 0, source: 'field-team-2' },
  { id: 'delta-bad-ordinal', start: 'delta', step: 0, ordinal: 5, source: 'inspector-z' },
];

export function buildMainSession(createBatchEvidence, { seed = 11 } = {}) {
  const session = createBatchEvidence(EVIDENCE_STATES, evidencePolicy, EVIDENCE_STARTS, {
    horizon: 3,
    discount: 0.9,
    stopStates: EVIDENCE_STOP_STATES,
    seed,
    tolerances: { atol: 1e-10, rtol: 1e-10 },
  });
  // Deliver in the canonical two batches (same-step fragments together).
  session.addFragments(MAIN_RECORDS.slice(0, 2));
  session.addFragments(MAIN_RECORDS.slice(2));
  return session;
}
