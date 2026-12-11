import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  createBatchEvidence,
  createSpecifiedPolicy,
  runEvidenceBatch,
  replayEvidencePath,
  locateFirstDeviation,
  enumerateStart,
  buildBackward,
  closeEnough,
  compareShape,
  doubleToFraction,
  multiplyFractions,
} from '../src/index.js';
import { followOutcomes } from '../src/analysis/replay.js';
import {
  EVIDENCE_STATES,
  EVIDENCE_STOP_STATES,
  evidencePolicy,
  EVIDENCE_STARTS,
  MAIN_RECORDS,
  HAND,
  buildMainSession,
} from '../examples/evidence-cases.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOL = { atol: 1e-10, rtol: 1e-10 };

function makeSession(starts = EVIDENCE_STARTS, overrides = {}) {
  return createBatchEvidence(EVIDENCE_STATES, evidencePolicy, starts, {
    horizon: 3,
    discount: 0.9,
    stopStates: EVIDENCE_STOP_STATES,
    ...overrides,
  });
}

test('input validation rejects malformed model, starts, policy and fragments', () => {
  assert.throws(() => createBatchEvidence(EVIDENCE_STATES, evidencePolicy, EVIDENCE_STARTS, { stopStates: ['NOPE'] }), /unknown state/);
  assert.throws(() => createBatchEvidence(EVIDENCE_STATES, evidencePolicy, [{ id: 'x', state: 'A', weight: -1 }]), /weight/);
  assert.throws(() => createBatchEvidence(EVIDENCE_STATES, evidencePolicy, [{ id: 'x', state: 'A', weight: 0 }]), /positive weight/);
  assert.throws(() => createBatchEvidence(EVIDENCE_STATES, evidencePolicy, [
    { id: 'x', state: 'A', weight: 1 }, { id: 'x', state: 'B', weight: 1 },
  ]), /Duplicate start/);
  assert.throws(() => createBatchEvidence(EVIDENCE_STATES, evidencePolicy, [{ id: 'x', state: 'GHOST', weight: 1 }]), /Unknown dynamics state/);
  const badPolicySession = createBatchEvidence(
    EVIDENCE_STATES, () => ({ go: 0.5, wait: 0.4 }), [{ id: 'x', state: 'A', weight: 1 }],
    { horizon: 1 },
  );
  assert.throws(() => badPolicySession.report(), /sum to 1/);
  assert.throws(() => makeSession().addFragments({ start: 'ghost', step: 0, action: 'go' }), /unknown start/);
  assert.throws(() => makeSession().addFragments({ start: 'alpha', step: -1, action: 'go' }), /non-negative integer/);
  assert.throws(() => makeSession().addFragments({ start: 'alpha', step: 0, ordinal: -2 }), /ordinal/);
  assert.throws(() => createBatchEvidence(EVIDENCE_STATES, evidencePolicy, EVIDENCE_STARTS, { tolerances: { atol: -1 } }), /tolerances must be non-negative/);
});

test('termination taxonomy respects stop > natural > expire and step-zero stop', () => {
  // Start is itself a designated stop with no actions: step 0, class stop.
  const s0 = createBatchEvidence(EVIDENCE_STATES, evidencePolicy, [{ id: 'halt', state: 'HALT', weight: 1 }], {
    horizon: 3, discount: 0.9, stopStates: EVIDENCE_STOP_STATES,
  });
  const r0 = s0.report().starts[0];
  assert.equal(r0.compatible, true);
  assert.equal(r0.endings.stop.mass, 1);
  assert.deepEqual(r0.endings.stop.byTime, [{ time: 0, probability: 1 }]);
  assert.equal(r0.return.mean, 0);
  const sample0 = s0.sample({ startId: 'halt', seed: 1 });
  assert.deepEqual(sample0.path, []);
  assert.deepEqual(sample0.termination, { kind: 'stop', time: 0 });

  // Arrival at horizon time H into a designated-stop state that still lists
  // actions: stop wins over expire; the edge reward (7) is counted.
  const tieStates = [
    { id: 'S', actions: [{ id: 'go', outcomes: [{ next: 'R', reward: 7, probability: 1 }] }] },
    { id: 'R', actions: [{ id: 'escape', outcomes: [{ next: 'S', reward: 99, probability: 1 }] }] },
    { id: 'N', actions: [] },
  ];
  const tiePolicy = (_s, _t, ids) => Object.fromEntries(ids.map((id) => [id, 1]));
  const s1 = createBatchEvidence(tieStates, tiePolicy, [{ id: 'tie', state: 'S', weight: 1 }], { horizon: 1, discount: 1, stopStates: ['R'] });
  const r1 = s1.report().starts[0];
  assert.deepEqual(r1.endings.stop.byTime, [{ time: 1, probability: 1 }]);
  assert.equal(r1.endings.expire.mass, 0);
  assert.equal(r1.return.mean, 7);

  // Arrival at H into an actionless state: natural end beats expiry.
  const naturalAtH = [
    { id: 'S', actions: [{ id: 'go', outcomes: [{ next: 'N', reward: 1, probability: 1 }] }] },
    { id: 'N', actions: [] },
  ];
  const s2 = createBatchEvidence(naturalAtH, tiePolicy, [{ id: 'nat', state: 'S', weight: 1 }], { horizon: 1, discount: 1, stopStates: [] });
  const r2 = s2.report().starts[0];
  assert.deepEqual(r2.endings.natural.byTime, [{ time: 1, probability: 1 }]);
  assert.equal(r2.endings.expire.mass, 0);
  assert.equal(r2.return.mean, 1);

  // Cyclic self-loop with horizon 3 expires exactly at step 3.
  const r3 = makeSession([{ id: 'iota', state: 'L', weight: 1 }]).report().starts[0];
  assert.deepEqual(r3.endings.expire.byTime, [{ time: 3, probability: 1 }]);
  assert.ok(Math.abs(r3.return.mean - HAND.iotaReturn) < 1e-12);
});

test('action-only evidence gives hand-computed conditional distribution and moments', () => {
  const session = makeSession([{ id: 'alpha', state: 'A', weight: 1 }]);
  session.addFragments([{ start: 'alpha', step: 0, action: 'go', source: 'demo' }]);
  const r = session.report().starts[0];
  const h = HAND.actionGoOnly;
  assert.ok(closeEnough(r.compatibilityProbability, h.q, TOL));
  assert.ok(closeEnough(r.endings.stop.mass, h.stopTime2, TOL));
  assert.ok(closeEnough(r.endings.natural.mass, h.naturalTime2, TOL));
  assert.ok(closeEnough(r.return.mean, h.mean, { atol: 1e-9, rtol: 1e-9 }));
  assert.ok(closeEnough(r.return.variance, h.variance, { atol: 1e-9, rtol: 1e-9 }));
  // Conditional time distribution within the stop class is concentrated at t=2.
  assert.deepEqual(r.endings.stop.conditionalTime, [{ time: 2, probability: 1 }]);

  const oracle = enumerateStart(
    session.model, session.policy, { id: 'alpha', state: 'A' }, 3, 0.9,
    new Map([[0, { action: { value: 'go' } }]]),
  );
  assert.ok(closeEnough(oracle.q, r.compatibilityProbability, TOL));
  assert.ok(closeEnough(oracle.mean, r.return.mean, TOL));
  assert.ok(closeEnough(oracle.variance, r.return.variance, TOL));
});

test('cumulative compatibility ledger and per-step trace match hand values and batches', () => {
  const session = buildMainSession(createBatchEvidence);
  const report = session.report();
  const alpha = report.starts.find((s) => s.id === 'alpha');

  assert.equal(report.ledger.length, 2);
  const row1Alpha = report.ledger[0].starts.find((r) => r.startId === 'alpha');
  assert.ok(closeEnough(row1Alpha.compatibilityProbability, 8e-4, TOL));
  // After batch 1 the bad delta fragment has not arrived: delta still q=1.
  const row1Delta = report.ledger[0].starts.find((r) => r.startId === 'delta');
  assert.equal(row1Delta.compatible, true);
  assert.equal(row1Delta.compatibilityProbability, 1);
  // Batch Q after batch 1: (2*8e-4 + 1 + 0 + 3*1 + 1) / 7.
  assert.ok(closeEnough(report.ledger[0].batch.compatibilityProbability, 5.0016 / 7, TOL));

  assert.equal(alpha.stepTrace.length, 2);
  assert.equal(alpha.stepTrace[0].step, 0);
  assert.equal(alpha.stepTrace[0].action, 'go');
  assert.equal(alpha.stepTrace[0].ordinal, 1);
  assert.ok(closeEnough(alpha.stepTrace[0].cumulativeProbability, 8e-4, TOL));
  assert.equal(alpha.stepTrace[1].step, 1);
  assert.ok(closeEnough(alpha.stepTrace[1].cumulativeProbability, 8e-4, TOL));
  // Same-step member fragments are both recorded with sources, in seq order.
  assert.deepEqual(alpha.stepTrace[0].fragments.map((f) => f.id), ['alpha-action-0', 'alpha-ordinal-0']);
});

test('batch Q and posterior shares use original weights times compatibility', () => {
  const session = buildMainSession(createBatchEvidence);
  const batch = session.report().batch;
  assert.ok(closeEnough(batch.compatibilityProbability, HAND.batchQ, { atol: 1e-12, rtol: 1e-12 }));
  assert.ok(closeEnough(batch.return.mean, HAND.batchMean, { atol: 1e-10, rtol: 1e-10 }));
  const shares = Object.fromEntries(batch.shares.map((r) => [r.id, r.share]));
  assert.ok(closeEnough(shares.alpha, HAND.alphaShare, { atol: 1e-10, rtol: 1e-10 }));
  assert.ok(closeEnough(shares.beta, HAND.betaShare, { atol: 1e-10, rtol: 1e-10 }));
  assert.ok(closeEnough(shares.iota, HAND.betaShare, { atol: 1e-10, rtol: 1e-10 }));
  assert.equal(shares.gamma, 0); // zero original weight
  assert.equal(shares.delta, 0); // incompatible
  assert.ok(closeEnough(Object.values(shares).reduce((a, b) => a + b, 0), 1, TOL));

  // Batch ending mixture is the share-weighted mixture of start distributions.
  const report = session.report();
  const expectedStop = HAND.betaShare * 1; // beta stops at 0
  const expectedNatural = HAND.alphaShare * 1; // alpha natural at 2
  const expectedExpire = HAND.betaShare * 1; // iota expires at 3
  assert.ok(closeEnough(batch.endings.stop.mass, expectedStop, TOL));
  assert.ok(closeEnough(batch.endings.natural.mass, expectedNatural, TOL));
  assert.ok(closeEnough(batch.endings.expire.mass, expectedExpire, TOL));
  assert.deepEqual(batch.endings.stop.byTime.map((c) => c.time), [0]);
  assert.deepEqual(batch.endings.natural.byTime.map((c) => c.time), [2]);
  assert.deepEqual(batch.endings.expire.byTime.map((c) => c.time), [3]);
});

test('every compatible start matches the exponential enumeration oracle', () => {
  const session = buildMainSession(createBatchEvidence);
  const cache = session._cache();
  for (const start of EVIDENCE_STARTS) {
    const evalResult = cache.evals.get(start.id);
    if (!evalResult.compatible) continue;
    const groups = cache.groups.byStart.get(start.id) ?? new Map();
    const oracle = enumerateStart(session.model, session.policy, start, 3, 0.9, groups);
    const report = session.report().starts.find((s) => s.id === start.id);
    assert.ok(closeEnough(oracle.q, report.compatibilityProbability, { atol: 1e-12, rtol: 1e-12 }), `${start.id} q`);
    assert.ok(closeEnough(oracle.mean, report.return.mean, { atol: 1e-10, rtol: 1e-10 }), `${start.id} mean`);
    assert.ok(closeEnough(oracle.variance, report.return.variance, { atol: 1e-10, rtol: 1e-10 }), `${start.id} var`);
    for (const kind of ['stop', 'natural', 'expire']) {
      for (let t = 0; t <= 3; t++) {
        assert.ok(closeEnough(oracle.endings[kind].vector[t], report.endings[kind].vector[t], { atol: 1e-12, rtol: 1e-12 }),
          `${start.id} ${kind}@${t}`);
      }
    }
  }
});

test('conditional sampling matches the posterior without rejection and bounded work', () => {
  const session = makeSession([{ id: 'alpha', state: 'A', weight: 1 }]);
  session.addFragments([{ start: 'alpha', step: 0, action: 'go' }]);
  const samples = session.sample({ startId: 'alpha', count: 4000, seed: 42 });
  const stopFreq = samples.filter((s) => s.termination.kind === 'stop').length / samples.length;
  assert.ok(Math.abs(stopFreq - 0.999) < 0.03, `stop frequency ${stopFreq}`);
  const meanReturn = samples.reduce((sum, s) => sum + s.return, 0) / samples.length;
  assert.ok(Math.abs(meanReturn - HAND.actionGoOnly.mean) < 0.15, `sample mean ${meanReturn}`);
  for (const sample of samples) {
    assert.ok(session.verifySample(sample).ok);
    assert.ok(sample.samplingWork <= sample.workBoundPerSample);
    assert.equal(sample.path.length, sample.termination.time);
  }

  // Extremely rare fully-specified evidence: conditional sample is the exact
  // unique path, and per-sample work stays bounded by H*A*O (q-independent).
  const rare = buildMainSession(createBatchEvidence);
  const rareSamples = rare.sample({ startId: 'alpha', count: 200, seed: 11 });
  for (const s of rareSamples) {
    assert.deepEqual(s.path, [
      { action: 'go', ordinal: 1 },
      { action: 'collect', ordinal: 0 },
    ]);
    assert.equal(s.termination.kind, 'natural');
    assert.ok(s.samplingWork <= s.workBoundPerSample);
    assert.ok(closeEnough(s.return, HAND.alphaReturn, TOL));
    assert.ok(rare.verifySample(s).ok);
  }
});

test('sampling stays exact and bounded for astronomically rare chains', () => {
  const chain = (rareProbability, L) => {
    const states = [];
    for (let i = 0; i < L; i++) {
      states.push({ id: `c${i}`, actions: [{ id: 'go', outcomes: [
        { next: `c${i + 1}`, reward: 0, probability: rareProbability },
        { next: 'dead', reward: 0, probability: 1 - rareProbability },
      ] }] });
    }
    states.push({ id: `c${L}`, actions: [] });
    states.push({ id: 'dead', actions: [] });
    const policy = (_s, _t, ids) => Object.fromEntries(ids.map((id) => [id, 1]));
    const session = createBatchEvidence(states, policy, [{ id: 'chain', state: 'c0', weight: 1 }], { horizon: L });
    session.addFragments(Array.from({ length: L }, (_, i) => ({ start: 'chain', step: i, ordinal: 0 })));
    return session;
  };
  const tiny = chain(1e-6, 60);
  const tinySample = tiny.sample({ startId: 'chain', count: 1, seed: 7 });
  assert.equal(tinySample.path.length, 60);
  assert.ok(tinySample.priorPathProbability.log < -800);
  assert.equal(tinySample.priorPathProbability.probability, 0); // ordinary product underflows
  assert.ok(tiny.verifySample(tinySample).ok);

  const absurd = chain(1e-300, 8);
  const absurdReport = absurd.report().starts[0];
  assert.equal(absurdReport.compatible, true);
  assert.ok(absurdReport.logCompatibility < -5000);
  const absurdSample = absurd.sample({ startId: 'chain', count: 1, seed: 3 });
  assert.equal(absurdSample.path.length, 8);
  assert.ok(absurdSample.samplingWork <= absurdSample.workBoundPerSample);
  assert.ok(absurd.verifySample(absurdSample).ok);
});

test('batch sampling draws starts with weight-times-compatibility shares', () => {
  const session = buildMainSession(createBatchEvidence);
  const samples = session.sample({ batch: true, count: 6000, seed: 99 });
  const counts = new Map();
  for (const s of samples) counts.set(s.startId, (counts.get(s.startId) ?? 0) + 1);
  assert.ok(Math.abs(counts.get('beta') / 6000 - HAND.betaShare) < 0.03);
  assert.ok(Math.abs(counts.get('iota') / 6000 - HAND.betaShare) < 0.03);
  assert.ok((counts.get('alpha') ?? 0) < 40);
  assert.equal(counts.get('delta') ?? 0, 0);
  assert.equal(counts.get('gamma') ?? 0, 0);
  const shareById = new Map(session.report().batch.shares.map((r) => [r.id, r.share]));
  for (const s of samples) assert.ok(closeEnough(s.share, shareById.get(s.startId), TOL));
});

test('samples replay by action and ordinal with checkable original policy probability', () => {
  const session = makeSession([{ id: 'alpha', state: 'A', weight: 1 }]);
  session.addFragments([{ start: 'alpha', step: 0, action: 'go' }]);
  const sample = session.sample({ startId: 'alpha', count: 1, seed: 5 });

  const replay = replayEvidencePath(session.model, session.policy, 'A', 3, 0.9, sample.path);
  assert.equal(replay.trace.length, sample.path.length);
  assert.equal(replay.termination?.kind, sample.termination.kind);
  assert.equal(replay.termination?.time, sample.termination.time);
  // Original policy path probability for the sampled (go, ordinal 0 -> B) path:
  // pi(go|A,0)=0.8, p(go,0)=0.999, pi(finish|B,1)=1, p=1.
  const expectedLog = Math.log(0.8) + Math.log(0.999);
  assert.ok(closeEnough(replay.logProbability, expectedLog, 1e-12));
  assert.ok(closeEnough(sample.priorPathProbability.log, expectedLog, 1e-12));

  // Exact BigInt rational agrees with an independent factor multiplication.
  const factors = sample.trace.flatMap((edge) => [edge.actionProbability, edge.outcomeProbability]);
  const exact = multiplyFractions(factors.map(doubleToFraction));
  assert.equal(sample.priorPathProbability.exact.numerator, exact.numerator.toString(10));
  assert.equal(sample.priorPathProbability.exact.denominator, exact.denominator.toString(10));

  // Cross-check against the pre-existing replay helper on the original demo model.
  const demoStates = [
    { id: 'start', actions: [
      { id: 'hold', outcomes: [{ next: 'end', reward: 1.6, probability: 1 }] },
      { id: 'branch', outcomes: [
        { next: 'boost', reward: 0, probability: 0.75 },
        { next: 'end', reward: -1, probability: 0.25 },
      ] },
    ] },
    { id: 'boost', actions: [{ id: 'collect', outcomes: [{ next: 'end', reward: 5, probability: 1 }] }] },
    { id: 'end', actions: [] },
  ];
  const legacy = followOutcomes({ actions: (id) => demoStates.find((s) => s.id === id).actions }, 'start', 2,
    [{ action: 'branch', ordinal: 0 }], 0.8);
  const replayed = replayEvidencePath(
    { states: demoStates.map((s) => s.id), actions: (id) => demoStates.find((s) => s.id === id).actions, isStop: () => false, stop: new Set() },
    { mode: 'deterministic', table: { start: 'branch', boost: 'collect' } },
    'start', 2, 0.8, [{ action: 'branch', ordinal: 0 }],
  );
  assert.equal(legacy.likelihood, 0.75);
  assert.ok(closeEnough(replayed.logProbability, Math.log(0.75), 1e-12));
  assert.equal(replayed.state, 'boost');
  assert.equal(replayed.remaining, 1);

  // Replaying an action after a natural/step-zero stop is rejected.
  assert.throws(
    () => replayEvidencePath(session.model, session.policy, 'HALT', 3, 0.9, [{ action: 'go', ordinal: 0 }]),
    /recorded after stop/,
  );
  assert.throws(
    () => replayEvidencePath(session.model, session.policy, 'A', 3, 0.9, [{ action: 'nope', ordinal: 0 }]),
    /Unknown action/,
  );
  assert.throws(
    () => replayEvidencePath(session.model, session.policy, 'A', 3, 0.9, [{ action: 'wait', ordinal: 3 }]),
    /Unknown result ordinal/,
  );
});

test('late fragments classify old samples and flips start compatibility', () => {
  const session = createBatchEvidence(EVIDENCE_STATES, evidencePolicy, [
    { id: 'alpha', state: 'A', weight: 2 },
    { id: 'beta', state: 'HALT', weight: 1 },
  ], { horizon: 3, discount: 0.9, stopStates: EVIDENCE_STOP_STATES });
  session.addFragments([{ id: 'go0', start: 'alpha', step: 0, action: 'go' }]);
  const alphaSamples = session.sample({ startId: 'alpha', count: 3000, seed: 21 });
  session.sample({ startId: 'beta', count: 1, seed: 22 });

  const late = session.addFragments([
    { id: 'rare-ord', start: 'alpha', step: 0, ordinal: 1, source: 'field-team-2' },
    { id: 'beta-go', start: 'beta', step: 0, action: 'go', source: 'late-inspector' },
  ]);

  const byId = new Map(session.samples().map((s) => [s.sampleId, s]));
  const alphaRows = late.late.samples.filter((r) => r.startId === 'alpha');
  const retained = alphaRows.filter((r) => r.retained);
  const rejected = alphaRows.filter((r) => !r.retained);
  assert.ok(retained.length > 0, 'seed 21 should produce a few rare-branch samples');
  assert.equal(retained.length, 4); // deterministic PRNG stream
  assert.ok(retained.every((r) => byId.get(r.sampleId).path[0].ordinal === 1));
  assert.ok(rejected.every((r) => byId.get(r.sampleId).path[0].ordinal === 0));
  assert.equal(session.samples({ compatibleOnly: true }).length, retained.length);

  const betaRow = late.late.samples.find((r) => r.startId === 'beta');
  assert.equal(betaRow.retained, false);
  assert.equal(betaRow.violation.reason, 'processEndedBeforeRecordedStep');
  const betaStart = late.late.starts.find((r) => r.startId === 'beta');
  assert.equal(betaStart.compatibleBefore, true);
  assert.equal(betaStart.compatibleAfter, false);
  assert.equal(session.report().starts.find((s) => s.id === 'beta').compatible, false);
});

test('batching partition and start order preserve compatibility and attribution', () => {
  const make = (starts) => createBatchEvidence(EVIDENCE_STATES, evidencePolicy, starts, {
    horizon: 3, discount: 0.9, stopStates: EVIDENCE_STOP_STATES,
  });
  const allAtOnce = make(EVIDENCE_STARTS);
  allAtOnce.addFragments(MAIN_RECORDS);
  const oneByOne = make(EVIDENCE_STARTS);
  for (const f of MAIN_RECORDS) oneByOne.addFragments([f]);
  const grouped = make(EVIDENCE_STARTS);
  grouped.addFragments(MAIN_RECORDS.slice(0, 2));
  grouped.addFragments(MAIN_RECORDS.slice(2, 4));
  grouped.addFragments(MAIN_RECORDS.slice(4));
  const reversed = make([...EVIDENCE_STARTS].reverse());
  reversed.addFragments(MAIN_RECORDS);

  const reference = allAtOnce.report();
  for (const other of [oneByOne, grouped, reversed]) {
    const dev = locateFirstDeviation(reference, other.report(), { atol: 1e-12, rtol: 1e-12 });
    assert.ok(dev.ok, `divergence: ${JSON.stringify(dev)}`);
  }
  // Compatibility flags and event attribution are identical by start id.
  const byId = (report) => new Map(report.starts.map((s) => [s.id, s]));
  for (const other of [oneByOne.report(), grouped.report(), reversed.report()]) {
    for (const id of EVIDENCE_STARTS.map((s) => s.id)) {
      assert.equal(byId(other).get(id).compatible, byId(reference).get(id).compatible);
      for (const kind of ['stop', 'natural', 'expire']) {
        assert.deepEqual(byId(other).get(id).endings[kind].vector, byId(reference).get(id).endings[kind].vector);
      }
    }
  }
});

test('first probability deviation is located by start and step against reference', () => {
  const session = buildMainSession(createBatchEvidence);
  const reference = session.report();

  const mutatedStep = JSON.parse(JSON.stringify(reference));
  mutatedStep.starts.find((s) => s.id === 'alpha').stepTrace[0].cumulativeProbability *= 1.001;
  let dev = locateFirstDeviation(reference, mutatedStep, TOL);
  assert.equal(dev.ok, false);
  assert.equal(dev.level, 'step');
  assert.equal(dev.startId, 'alpha');
  assert.equal(dev.step, 0);
  assert.equal(dev.cell, 'cumulativeCompatibility');

  const mutatedEnding = JSON.parse(JSON.stringify(reference));
  const stopVector = mutatedEnding.starts.find((s) => s.id === 'alpha').endings.stop.vector;
  stopVector[2] = 0.5;
  dev = locateFirstDeviation(reference, mutatedEnding, TOL);
  assert.equal(dev.ok, false);
  assert.equal(dev.level, 'start');
  assert.equal(dev.startId, 'alpha');
  assert.equal(dev.kind, 'stop');
  assert.equal(dev.time, 2);

  const tight = locateFirstDeviation(reference, JSON.parse(JSON.stringify(reference)), { atol: 0, rtol: 0 });
  assert.equal(tight.ok, true);
});

test('all-positive incompatibility yields sufficient cores with sources; zero weights do not block batch', () => {
  const conflict = createBatchEvidence(EVIDENCE_STATES, evidencePolicy, [
    { id: 'P', state: 'A', weight: 1 },
    { id: 'Q', state: 'HALT', weight: 2 },
  ], { horizon: 3, discount: 0.9, stopStates: EVIDENCE_STOP_STATES });
  conflict.addFragments([
    { id: 'p-bad', start: 'P', step: 0, ordinal: 9, source: 'team-a' },
    { id: 'p-go', start: 'P', step: 0, action: 'go', source: 'team-a' },
    { id: 'q-stop', start: 'Q', step: 0, action: 'go', source: 'team-b' },
  ]);
  const diagnosis = conflict.contradiction();
  assert.equal(diagnosis.batchContradiction, true);
  assert.deepEqual(diagnosis.sources, ['team-a', 'team-b']);
  const pCore = diagnosis.cores.find((c) => c.startId === 'P');
  assert.deepEqual(pCore.core.map((f) => f.id), ['p-bad']); // redundant action fragment dropped
  const qCore = diagnosis.cores.find((c) => c.startId === 'Q');
  assert.deepEqual(qCore.core.map((f) => f.id), ['q-stop']);
  assert.equal(conflict.report().batch.compatible, false);
  assert.equal(conflict.report().batch.compatibilityProbability, 0);

  // Two fragments are jointly necessary (action wait + ordinal 1 is impossible
  // even though each constraint alone is satisfiable).
  const joint = createBatchEvidence(EVIDENCE_STATES, evidencePolicy, [{ id: 'J', state: 'A', weight: 1 }], {
    horizon: 3, discount: 0.9, stopStates: EVIDENCE_STOP_STATES,
  });
  joint.addFragments([
    { id: 'j-action', start: 'J', step: 0, action: 'wait', source: 's1' },
    { id: 'j-ord', start: 'J', step: 0, ordinal: 1, source: 's2' },
  ]);
  const jd = joint.contradiction();
  const jCore = jd.cores[0].core.map((f) => f.id).sort();
  assert.deepEqual(jCore, ['j-action', 'j-ord']);

  // A zero-weight incompatible start is marked but does not make the batch
  // contradictory while a positive start remains compatible.
  const mixed = makeSession(EVIDENCE_STARTS); // delta (w=3) is incompatible via MAIN_RECORDS
  mixed.addFragments(MAIN_RECORDS);
  assert.equal(mixed.report().batch.compatible, true);
  const delta = mixed.report().starts.find((s) => s.id === 'delta');
  assert.equal(delta.compatible, false);
  assert.ok(delta.conflictCore.length >= 1);
});

test('exact DP work grows linearly with horizon for fixed per-step scales', () => {
  const cyclic = [
    { id: 'loop', actions: [{ id: 'spin', outcomes: [
      { next: 'loop', reward: 1, probability: 0.5 },
      { next: 'end', reward: 0, probability: 0.5 },
    ] }] },
    { id: 'end', actions: [] },
  ];
  const policy = createSpecifiedPolicy((_s, _t, ids) => Object.fromEntries(ids.map((id) => [id, 1])));
  const groups = new Map();
  const workAt = (H) => buildBackward(createEvidenceModelLike(cyclic), policy, 'loop', H, groups).work.enumeratedOutcomes;
  const w40 = workAt(40);
  const w80 = workAt(80);
  const w160 = workAt(160);
  assert.ok(w80 >= w40 * 1.8 && w80 <= w40 * 2.2, `w40=${w40} w80=${w80}`);
  assert.ok(w160 <= w80 * 2.2, `w80=${w80} w160=${w160}`);

  const t0 = Date.now();
  const longSession = createBatchEvidence(cyclic, policy, [{ id: 'loop-start', state: 'loop', weight: 1 }], { horizon: 500, discount: 1 });
  const longReport = longSession.report().starts[0];
  assert.ok(Date.now() - t0 < 5000, 'horizon 500 exact evaluation should be fast');
  const massSum = ['stop', 'natural', 'expire'].reduce((sum, k) => sum + longReport.endings[k].mass, 0);
  assert.ok(closeEnough(massSum, 1, 1e-10));
  assert.equal(longReport.endings.expire.byTime.length > 0 || longReport.endings.natural.byTime.length > 0, true);
});

function createEvidenceModelLike(states) {
  return {
    states: states.map((s) => s.id),
    stop: new Set(),
    isStop: () => false,
    actions: (id) => states.find((s) => s.id === id).actions,
  };
}

test('caller absolute/relative tolerances drive reference checks', () => {
  const session = makeSession([{ id: 'alpha', state: 'A', weight: 1 }]);
  session.addFragments([{ start: 'alpha', step: 0, action: 'go' }]);
  const ok = session.checkReference({
    batch: { return: { mean: 6.2984, variance: 0.00255744 } },
    starts: [{ id: 'alpha', return: { mean: 6.2984 } }],
  }, { atol: 1e-6, rtol: 1e-6 });
  assert.equal(ok.ok, true, JSON.stringify(ok.mismatches));

  const bad = compareShape(session.report(), { batch: { return: { mean: 123 } } }, { atol: 1e-9, rtol: 1e-9 });
  assert.equal(bad.ok, false);
  assert.ok(bad.mismatches.some((m) => m.path === '$.batch.return.mean'));
  assert.ok(closeEnough(1.000000001, 1, { atol: 1e-8, rtol: 0 }));
  assert.ok(!closeEnough(1.001, 1, { atol: 1e-10, rtol: 1e-10 }));
});

test('one-shot runEvidenceBatch and the JSON CLI agree', () => {
  const spec = {
    model: EVIDENCE_STATES,
    policy: evidencePolicy,
    starts: EVIDENCE_STARTS,
    horizon: 3, discount: 0.9, stopStates: EVIDENCE_STOP_STATES, seed: 11,
    fragments: MAIN_RECORDS,
  };
  const { report, samples } = runEvidenceBatch({ ...spec, sample: { startId: 'alpha', count: 4, seed: 11 } });
  assert.ok(closeEnough(report.batch.compatibilityProbability, HAND.batchQ, 1e-12));
  assert.equal(samples.length, 4);

  const stdout = execFileSync(process.execPath, ['examples/evidence-cli.js', 'examples/evidence-spec.json'], {
    cwd: ROOT, encoding: 'utf8',
  });
  const cli = JSON.parse(stdout);
  assert.ok(closeEnough(cli.report.batch.compatibilityProbability, HAND.batchQ, 1e-12));
  assert.equal(cli.samples.length, 3);
  assert.equal(cli.batchSamples.length, 200);
  assert.equal(cli.contradiction.batchContradiction, false);
});
