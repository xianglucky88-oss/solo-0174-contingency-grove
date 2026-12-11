import assert from 'node:assert/strict';

function close(value, expected, tolerance = 1e-8) {
  assert.ok(Math.abs(value - expected) <= tolerance, `Expected ${value} within ${tolerance} of ${expected}`);
}

import { createDynamics, startPlanning, replanAfter, exactPolicy, evaluatePolicy, actionRegret, createBatchEvidence, locateFirstDeviation, enumerateStart } from '../src/index.js';
import { EVIDENCE_STATES, EVIDENCE_STOP_STATES, evidencePolicy, EVIDENCE_STARTS, MAIN_RECORDS, HAND, buildMainSession } from './evidence-cases.js';

const inputs = [
  { id: 'start', actions: [
    { id: 'hold', outcomes: [{ next: 'end', reward: 1.6, probability: 1 }] },
    { id: 'branch', outcomes: [{ next: 'boost', reward: 0, probability: 0.75 }, { next: 'end', reward: -1, probability: 0.25 }] },
  ] },
  { id: 'boost', actions: [{ id: 'collect', outcomes: [{ next: 'end', reward: 5, probability: 1 }] }] },
  { id: 'end', actions: [] },
];
const model = createDynamics(inputs);
const options = { horizon: 2, discount: 0.8, seed: 51 };
const exact = () => exactPolicy(model, 2, 0.8);
const workflows = {
  bellman() {
    const solve = exact();
    assert.equal(solve('start', 1).id, 'hold');
    const result = solve('start');
    assert.equal(result.id, 'branch');
    close(result.value, 2.75);
    return result;
  },
  chance() {
    const search = startPlanning(model, 'start', options);
    const result = search.advance(6000);
    const branch = result.actions.find(({ id }) => id === 'branch');
    assert.equal(result.recommended, 'branch');
    assert.equal(branch.outcomes.reduce((sum, row) => sum + row.draws, 0), branch.visits);
    close(branch.outcomes[0].draws / branch.visits, 0.75, 0.035);
    return branch;
  },
  budget() {
    const search = startPlanning(model, 'start', { ...options, nodeLimit: 1 });
    const result = search.advance(6000);
    assert.equal(search.space().nodes, 1);
    assert.equal(result.allocated, 1);
    assert.equal(result.recommended, 'branch');
    assert.ok(result.actions.every((row) => row.outcomes.every(({ expanded }) => !expanded)));
    return { allocated: result.allocated, visits: result.visits, recommended: result.recommended };
  },
  incremental() {
    const search = startPlanning(model, 'start', options);
    search.advance(112);
    const result = search.advance(188);
    assert.deepEqual(result, startPlanning(model, 'start', options).advance(300));
    assert.throws(() => search.advance(-1), RangeError);
    return result;
  },
  replay() {
    const { replay, search } = replanAfter(model, 'start', options, [{ action: 'branch', ordinal: 0 }]);
    assert.deepEqual(replay, { state: 'boost', remaining: 1, result: 0, likelihood: 0.75 });
    assert.equal(search.advance(30).recommended, 'collect');
    assert.throws(() => replanAfter(model, 'start', options, [{ action: 'branch', ordinal: 2 }]), RangeError);
    return replay;
  },
  policy() {
    const solve = exact();
    const optimal = evaluatePolicy(model, 'start', 2, (state, depth) => solve(state, depth).id, 0.8);
    const hold = evaluatePolicy(model, 'start', 2, () => 'hold', 0.8);
    close(optimal, 2.75);
    close(hold, 1.6);
    assert.throws(() => evaluatePolicy(model, 'start', 2, () => 'unknown', 0.8), RangeError);
    return { optimal, hold };
  },
  regret() {
    const search = startPlanning(model, 'start', options);
    const first = actionRegret(search.advance(1), exact()('start'));
    const late = actionRegret(search.advance(4500), exact()('start'));
    close(first.regret, 1.15);
    close(late.regret, 0);
    return { first, late };
  },
  terminal() {
    const search = startPlanning(model, 'end', options);
    assert.equal(search.advance(60).recommended, null);
    assert.equal(search.report().chanceDraws, 0);
    assert.equal(exact()('end').value, 0);
    assert.throws(() => createDynamics([{ id: 'start', actions: inputs[0].actions }]), RangeError);
    return search.report();
  },
  evidence() {
    const session = buildMainSession(createBatchEvidence);
    const report = session.report();
    const alpha = report.starts.find((s) => s.id === 'alpha');
    const delta = report.starts.find((s) => s.id === 'delta');
    const beta = report.starts.find((s) => s.id === 'beta');
    const gamma = report.starts.find((s) => s.id === 'gamma');
    const iota = report.starts.find((s) => s.id === 'iota');

    close(alpha.compatibilityProbability, HAND.rareFullPath.q, 1e-12);
    close(alpha.return.mean, HAND.alphaReturn, 1e-12);
    assert.equal(alpha.return.variance, 0);
    assert.equal(alpha.endings.natural.byTime[0].time, 2);
    assert.equal(beta.endings.stop.byTime[0].time, 0);
    assert.equal(gamma.endings.natural.byTime[0].time, 1);
    close(iota.return.mean, HAND.iotaReturn, 1e-12);
    assert.equal(iota.endings.expire.byTime[0].time, 3);

    close(report.batch.compatibilityProbability, HAND.batchQ, 1e-12);
    close(report.batch.return.mean, HAND.batchMean, 1e-10);
    const shares = Object.fromEntries(report.batch.shares.map((row) => [row.id, row.share]));
    close(shares.alpha, HAND.alphaShare, 1e-10);
    close(shares.beta, HAND.betaShare, 1e-10);
    close(shares.iota, HAND.betaShare, 1e-10);
    assert.equal(shares.gamma, 0);
    assert.equal(shares.delta, 0);

    assert.equal(delta.compatible, false);
    assert.equal(delta.conflictCore[0].id, 'delta-bad-ordinal');
    assert.equal(delta.conflictCore[0].source, 'inspector-z');
    const firstLedgerAlpha = report.ledger[0].starts.find((row) => row.startId === 'alpha');
    close(firstLedgerAlpha.compatibilityProbability, 8e-4, 1e-12);
    close(alpha.stepTrace[0].cumulativeProbability, 8e-4, 1e-12);
    close(alpha.stepTrace[1].cumulativeProbability, 8e-4, 1e-12);

    const samples = session.sample({ startId: 'alpha', count: 50, seed: 11 });
    assert.ok(samples.every((s) => s.path.length === 2
      && s.path[0].action === 'go' && s.path[0].ordinal === 1
      && s.path[1].action === 'collect' && s.path[1].ordinal === 0
      && s.termination.kind === 'natural' && s.termination.time === 2));
    assert.ok(samples.every((s) => s.samplingWork <= s.workBoundPerSample));
    assert.ok(samples.every((s) => session.verifySample(s).ok));

    const contradiction = session.contradiction();
    assert.equal(contradiction.batchContradiction, false);
    return {
      batchCompatibility: report.batch.compatibilityProbability,
      batchMeanReturn: report.batch.return.mean,
      batchVariance: report.batch.return.variance,
      shares,
      alpha: { q: alpha.compatibilityProbability, mean: alpha.return.mean, endings: { stop: alpha.endings.stop.mass, natural: alpha.endings.natural.mass, expire: alpha.endings.expire.mass } },
      ledgerSteps: report.ledger.map((row) => ({ seq: row.seq, batchQ: row.batch.compatibilityProbability, alphaQ: row.starts.find((r) => r.startId === 'alpha').compatibilityProbability })),
      samples: samples.length,
      contradictionSources: contradiction.sources,
    };
  },
  evidencePolicy() {
    const session = createBatchEvidence(EVIDENCE_STATES, evidencePolicy, [{ id: 'alpha', state: 'A', weight: 1 }], {
      horizon: 3, discount: 0.9, stopStates: EVIDENCE_STOP_STATES,
    });
    session.addFragments([{ start: 'alpha', step: 0, action: 'go', source: 'demo' }]);
    const r = session.report().starts[0];
    close(r.compatibilityProbability, HAND.actionGoOnly.q, 1e-12);
    close(r.endings.stop.mass, HAND.actionGoOnly.stopTime2, 1e-12);
    close(r.endings.natural.mass, HAND.actionGoOnly.naturalTime2, 1e-12);
    close(r.return.mean, HAND.actionGoOnly.mean, 1e-10);
    close(r.return.variance, HAND.actionGoOnly.variance, 1e-10);
    const oracle = enumerateStart(session.model, session.policy, { id: 'alpha', state: 'A' }, 3, 0.9, new Map([[0, { action: { value: 'go' } }]]));
    close(oracle.q, r.compatibilityProbability, 1e-12);
    close(oracle.mean, r.return.mean, 1e-12);
    close(oracle.variance, r.return.variance, 1e-12);
    const samples = session.sample({ startId: 'alpha', count: 4000, seed: 42 });
    const stopFrequency = samples.filter((s) => s.termination.kind === 'stop').length / samples.length;
    assert.ok(Math.abs(stopFrequency - 0.999) < 0.03, `stop frequency ${stopFrequency}`);
    assert.ok(samples.every((s) => session.verifySample(s).ok));
    return { mean: r.return.mean, variance: r.return.variance, sampledStopFrequency: stopFrequency, oracleMean: oracle.mean };
  },
  evidenceLate() {
    const session = createBatchEvidence(EVIDENCE_STATES, evidencePolicy, [
      { id: 'alpha', state: 'A', weight: 2 },
      { id: 'beta', state: 'HALT', weight: 1 },
    ], { horizon: 3, discount: 0.9, stopStates: EVIDENCE_STOP_STATES });
    session.addFragments([{ id: 'go0', start: 'alpha', step: 0, action: 'go', source: 'field-team-1' }]);
    const alphaSamples = session.sample({ startId: 'alpha', count: 3000, seed: 21 });
    session.sample({ startId: 'beta', count: 1, seed: 22 });
    const late = session.addFragments([
      { id: 'rare-ord', start: 'alpha', step: 0, ordinal: 1, source: 'field-team-2' },
      { id: 'beta-go', start: 'beta', step: 0, action: 'go', source: 'late-inspector' },
    ]);
    const allSamples = new Map(session.samples().map((s) => [s.sampleId, s]));
    const alphaRows = late.late.samples.filter((row) => row.startId === 'alpha');
    const retained = alphaRows.filter((row) => row.retained);
    const rejected = alphaRows.filter((row) => !row.retained);
    assert.ok(retained.every((row) => allSamples.get(row.sampleId).path[0].ordinal === 1));
    assert.ok(rejected.every((row) => allSamples.get(row.sampleId).path[0].ordinal === 0));
    const betaRow = late.late.samples.find((row) => row.startId === 'beta');
    assert.equal(betaRow.retained, false);
    assert.equal(betaRow.violation.reason, 'processEndedBeforeRecordedStep');
    const betaStart = late.late.starts.find((row) => row.startId === 'beta');
    assert.equal(betaStart.compatibleBefore, true);
    assert.equal(betaStart.compatibleAfter, false);
    assert.equal(session.samples({ compatibleOnly: true }).length, retained.length);
    return {
      alphaDrawn: alphaSamples.length,
      alphaRetained: retained.length,
      alphaRejected: rejected.length,
      betaOldSampleRetained: betaRow.retained,
      betaCompatibleAfterLate: betaStart.compatibleAfter,
      lateSources: late.ledger.sources,
    };
  },
  evidenceConflict() {
    const session = createBatchEvidence(EVIDENCE_STATES, evidencePolicy, [
      { id: 'P', state: 'A', weight: 1 },
      { id: 'Q', state: 'HALT', weight: 2 },
    ], { horizon: 3, discount: 0.9, stopStates: EVIDENCE_STOP_STATES });
    session.addFragments([
      { id: 'p-bad', start: 'P', step: 0, ordinal: 9, source: 'team-a' },
      { id: 'p-go', start: 'P', step: 0, action: 'go', source: 'team-a' },
      { id: 'q-stop', start: 'Q', step: 0, action: 'go', source: 'team-b' },
    ]);
    const contradiction = session.contradiction();
    assert.equal(contradiction.batchContradiction, true);
    assert.deepEqual(contradiction.sources, ['team-a', 'team-b']);
    const pCore = contradiction.cores.find((c) => c.startId === 'P');
    assert.equal(pCore.core.length, 1);
    assert.equal(pCore.core[0].id, 'p-bad');
    const qCore = contradiction.cores.find((c) => c.startId === 'Q');
    assert.equal(qCore.core[0].id, 'q-stop');
    return {
      batchContradiction: contradiction.batchContradiction,
      sources: contradiction.sources,
      cores: contradiction.cores.map((c) => ({ startId: c.startId, core: c.core.map((f) => f.id), sources: c.sources })),
    };
  },
  evidenceInvariance() {
    const make = (starts) => createBatchEvidence(EVIDENCE_STATES, evidencePolicy, starts, {
      horizon: 3, discount: 0.9, stopStates: EVIDENCE_STOP_STATES,
    });
    const allAtOnce = make(EVIDENCE_STARTS);
    allAtOnce.addFragments(MAIN_RECORDS);
    const oneByOne = make(EVIDENCE_STARTS);
    for (const fragment of MAIN_RECORDS) oneByOne.addFragments([fragment]);
    const grouped = make(EVIDENCE_STARTS);
    grouped.addFragments(MAIN_RECORDS.slice(0, 2));
    grouped.addFragments(MAIN_RECORDS.slice(2, 4));
    grouped.addFragments(MAIN_RECORDS.slice(4));
    const reversed = make([...EVIDENCE_STARTS].reverse());
    reversed.addFragments(MAIN_RECORDS);
    const reference = allAtOnce.report();
    for (const [name, other] of [['one-by-one', oneByOne], ['grouped-by-step', grouped], ['reversed-start-order', reversed]]) {
      const deviation = locateFirstDeviation(reference, other.report(), { atol: 1e-12, rtol: 1e-12 });
      assert.ok(deviation.ok, `${name} reports diverge: ${JSON.stringify(deviation)}`);
    }
    const mutated = JSON.parse(JSON.stringify(reference));
    const alphaTrace = mutated.starts.find((s) => s.id === 'alpha').stepTrace;
    alphaTrace[0].cumulativeProbability *= 1 + 1e-3;
    const deviation = locateFirstDeviation(reference, mutated, { atol: 1e-12, rtol: 1e-12 });
    assert.equal(deviation.ok, false);
    assert.equal(deviation.level, 'step');
    assert.equal(deviation.startId, 'alpha');
    assert.equal(deviation.step, 0);
    return { partitionsChecked: 3, tolerance: { atol: 1e-12, rtol: 1e-12 }, firstDeviation: { level: deviation.level, startId: deviation.startId, step: deviation.step, key: deviation.key } };
  },
  evidenceRare() {
    const L = 60;
    const states = [];
    for (let i = 0; i < L; i++) {
      states.push({
        id: `c${i}`,
        actions: [{
          id: 'go',
          outcomes: [
            { next: `c${i + 1}`, reward: 0, probability: 1e-6 },
            { next: 'dead', reward: 0, probability: 1 - 1e-6 },
          ],
        }],
      });
    }
    states.push({ id: `c${L}`, actions: [] });
    states.push({ id: 'dead', actions: [] });
    const policy = (_state, _step, ids) => Object.fromEntries(ids.map((id) => [id, 1]));
    const session = createBatchEvidence(states, policy, [{ id: 'chain', state: 'c0', weight: 1 }], { horizon: L, discount: 1 });
    session.addFragments(Array.from({ length: L }, (_, i) => ({ start: 'chain', step: i, ordinal: 0, source: 'rare-chain' })));
    const report = session.report();
    assert.equal(report.starts[0].compatible, true);
    const sample = session.sample({ startId: 'chain', count: 1, seed: 7 });
    assert.equal(sample.path.length, L);
    assert.ok(sample.path.every((entry) => entry.ordinal === 0));
    assert.equal(sample.termination.kind, 'natural');
    assert.equal(sample.termination.time, L);
    assert.ok(sample.samplingWork <= sample.workBoundPerSample);
    assert.equal(sample.priorPathProbability.probability, 0); // double underflow
    assert.ok(sample.priorPathProbability.log < -800);
    assert.ok(session.verifySample(sample).ok);
    return {
      horizon: L,
      compatibilityLog: report.starts[0].logCompatibility,
      pathLogProbability: sample.priorPathProbability.log,
      displayedProbability: sample.priorPathProbability.probability,
      exactNumeratorDigits: sample.priorPathProbability.exact.numerator.length,
      exactDenominatorDigits: sample.priorPathProbability.exact.denominator.length,
      exactDecimalHead: sample.priorPathProbability.exact.decimal.slice(0, 34),
      samplingWork: sample.samplingWork,
      workBound: sample.workBoundPerSample,
    };
  },
};

const selected = process.argv[2] ?? 'all';
const names = selected === 'all' ? Object.keys(workflows) : [selected];
for (const name of names) {
  if (!Object.hasOwn(workflows, name)) throw new Error(`Unknown workflow: ${name}`);
  console.log(JSON.stringify({ workflow: name, result: workflows[name]() }));
}
