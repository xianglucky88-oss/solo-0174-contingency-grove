import { createEvidenceModel } from './model.js';
import { createSpecifiedPolicy } from './policy.js';
import { validateStarts, normalizeFragment, groupFragments } from './fragments.js';
import { evaluateStartEvidence, buildBackward, logSumExp } from './dp.js';
import { createConditionalSampler } from './sampler.js';
import { replayEvidencePath, verifySampleReplay } from './replay.js';
import { minimalConflictCore, firstContradictoryStep, sampleSatisfiesGroups, fragmentRef } from './conflict.js';
import { validateTolerances, compareShape } from './tolerance.js';
import { locateFirstDeviation } from './compare.js';
import { generator } from '../sim/random.js';

const MAX_HORIZON = 100000;

function drawCategorical(probabilities, random) {
  const total = probabilities.reduce((a, b) => a + b, 0);
  let r = random() * total;
  for (let i = 0; i < probabilities.length; i++) {
    r -= probabilities[i];
    if (r <= 0) return i;
  }
  return probabilities.length - 1;
}

// Batch evidence inference session. One specified (possibly stochastic) policy
// is shared by every start. Fragments accumulate across addFragments calls;
// same-step fragments are grouped and applied together.
export function createBatchEvidence(modelInput, policySpec, startsInput, options = {}) {
  const horizon = options.horizon ?? 8;
  if (!Number.isInteger(horizon) || horizon < 0 || horizon > MAX_HORIZON) {
    throw new RangeError(`horizon must be an integer in [0, ${MAX_HORIZON}]`);
  }
  const discount = options.discount ?? 1;
  if (!Number.isFinite(discount) || discount < 0 || discount > 1) throw new RangeError('discount must be in [0, 1]');
  const tolerances = validateTolerances(options.tolerances ?? {});

  const model = modelInput && modelInput.stop instanceof Set && typeof modelInput.isStop === 'function'
    ? modelInput
    : createEvidenceModel(modelInput, options);
  const policy = createSpecifiedPolicy(policySpec);
  const { starts, weightSum } = validateStarts(startsInput, model);
  const startById = new Map(starts.map((s) => [s.id, s]));
  const rng = generator(options.seed ?? 0);

  const state = {
    fragments: [],
    ledger: [],
    samples: [],
    sampleSeq: 0,
    version: 0,
    cache: null,
  };

  function groups() {
    return groupFragments(state.fragments);
  }

  // Cumulative compatibility trace keyed by evidenced step prefix.
  function stepTraceFor(start, groupsByStep) {
    const steps = [...groupsByStep.keys()].sort((a, b) => a - b);
    const trace = [];
    const prefix = new Map();
    for (const step of steps) {
      prefix.set(step, groupsByStep.get(step));
      const bw = buildBackward(model, policy, start.state, horizon, prefix);
      const logQ = bw.logQ;
      const group = groupsByStep.get(step);
      trace.push({
        step,
        action: group.action?.value ?? null,
        ordinal: group.ordinal?.value ?? null,
        fragments: group.fragments.map(fragmentRef),
        cumulativeProbability: Number.isFinite(logQ) ? Math.exp(logQ) : 0,
        cumulativeLogCompatibility: logQ,
      });
    }
    return trace;
  }

  function compute() {
    const grouped = groups();
    const evals = new Map();
    const startReports = [];

    for (const start of starts) {
      const groupsByStep = grouped.byStart.get(start.id) ?? new Map();
      const evalResult = evaluateStartEvidence({ model, policy, start, horizon, discount, groupsByStep });
      const trace = stepTraceFor(start, groupsByStep);

      const report = {
        id: start.id,
        state: start.state,
        weight: start.weight,
        weightShare: weightSum > 0 ? start.weight / weightSum : 0,
        compatible: evalResult.compatible,
        compatibilityProbability: evalResult.compatibilityProbability,
        logCompatibility: evalResult.logCompatibility,
        log10Compatibility: evalResult.log10Compatibility,
        stepTrace: trace,
        endings: evalResult.endings,
        return: evalResult.return,
      };

      if (!evalResult.compatible) {
        const contradiction = firstContradictoryStep(model, policy, start, horizon, groupsByStep);
        const ownFragments = state.fragments.filter((f) => f.start === start.id);
        const core = ownFragments.length
          ? minimalConflictCore(model, policy, start, horizon, groupsByStep, ownFragments)
          : [];
        report.incompatibleReason = contradiction
          ? { step: contradiction.step, code: contradiction.code, detail: describeReason(contradiction) }
          : { step: null, code: 'noCompatiblePath', detail: 'No path under the specified policy/model satisfies the evidence' };
        report.conflictCore = core.map(fragmentRef);
      } else {
        report.incompatibleReason = null;
        report.conflictCore = [];
      }

      evals.set(start.id, evalResult);
      startReports.push(report);
    }

    // Batch mixture shares lambda_i = w_i * q_i / sum_j(w_j * q_j).
    let logZ = -Infinity;
    for (const start of starts) {
      const evalResult = evals.get(start.id);
      if (start.weight > 0 && evalResult.compatible) {
        logZ = logSumExp([logZ, Math.log(start.weight) + evalResult.logCompatibility]);
      }
    }
    const batchCompatible = Number.isFinite(logZ);
    const logWeightSum = Math.log(weightSum);
    const batchQ = batchCompatible ? Math.exp(logZ - logWeightSum) : 0;
    const batchLogQ = batchCompatible ? logZ - logWeightSum : -Infinity;

    const shares = starts.map((start) => {
      const evalResult = evals.get(start.id);
      const q = evalResult.compatible ? evalResult.compatibilityProbability : 0;
      const logQ = evalResult.compatible ? evalResult.logCompatibility : -Infinity;
      const share = batchCompatible && start.weight > 0 && evalResult.compatible
        ? Math.exp(Math.log(start.weight) + logQ - logZ)
        : 0;
      return { id: start.id, state: start.state, weight: start.weight, q, logQ, compatible: evalResult.compatible, share };
    });

    const batchEndings = {
      stop: { vector: new Array(horizon + 1).fill(0), mass: 0, byTime: [] },
      natural: { vector: new Array(horizon + 1).fill(0), mass: 0, byTime: [] },
      expire: { vector: new Array(horizon + 1).fill(0), mass: 0, byTime: [] },
    };
    let batchMean = 0;
    let batchE2 = 0;
    for (const row of shares) {
      const startReport = startReports.find((r) => r.id === row.id);
      if (row.share === 0) continue;
      batchMean += row.share * startReport.return.mean;
      batchE2 += row.share * startReport.return.secondMoment;
      for (const kind of ['stop', 'natural', 'expire']) {
        const vec = startReport.endings[kind].vector;
        for (let t = 0; t <= horizon; t++) batchEndings[kind].vector[t] += row.share * vec[t];
        batchEndings[kind].mass += row.share * startReport.endings[kind].mass;
      }
    }
    for (const kind of ['stop', 'natural', 'expire']) {
      batchEndings[kind].byTime = batchEndings[kind].vector
        .map((probability, time) => ({ time, probability }))
        .filter((cell) => cell.probability > 0);
    }
    const batchVariance = Math.max(0, batchE2 - batchMean * batchMean);

    const evidenceGroups = [...grouped.allGroups.values()].map((g) => ({
      startId: g.start,
      step: g.step,
      action: g.action?.value ?? null,
      ordinal: g.ordinal?.value ?? null,
      conflicting: g.actionConflicts.length > 0 || g.ordinalConflicts.length > 0,
      fragments: g.fragments.map(fragmentRef),
    }));

    const report = {
      schema: 'contingency-grove.batch-evidence/v1',
      horizon,
      discount,
      seed: options.seed ?? 0,
      tolerances,
      weightTotal: weightSum,
      batch: {
        compatible: batchCompatible,
        compatibilityProbability: batchQ,
        logCompatibility: batchLogQ,
        log10Compatibility: Number.isFinite(batchLogQ) ? batchLogQ / Math.LN10 : -Infinity,
        shares,
        endings: batchEndings,
        return: { mean: batchMean, variance: batchVariance, secondMoment: batchE2, stddev: Math.sqrt(batchVariance) },
      },
      starts: startReports,
      ledger: state.ledger,
      evidenceGroups,
      sampleCount: state.samples.length,
    };

    state.cache = { version: state.version, report, evals, groups: grouped };
    return state.cache;
  }

  function ensureCache() {
    if (!state.cache || state.cache.version !== state.version) return compute();
    return state.cache;
  }

  function checkLateSamples(addedFragments, beforeCompat) {
    const cache = ensureCache();
    const sampleRows = [];
    for (const sample of state.samples) {
      const groupsByStep = cache.groups.byStart.get(sample.startId) ?? new Map();
      const verdict = sampleSatisfiesGroups(sample.path, groupsByStep);
      sample.compatibleWithLatest = verdict.retained;
      sample.lastViolation = verdict.violation ?? null;
      sampleRows.push({ sampleId: sample.sampleId, startId: sample.startId, retained: verdict.retained, violation: verdict.violation ?? null });
    }
    const startRows = starts.map((s) => {
      const after = cache.evals.get(s.id).compatible;
      return {
        startId: s.id,
        compatibleBefore: beforeCompat?.get(s.id) ?? null,
        compatibleAfter: after,
        changed: beforeCompat ? beforeCompat.get(s.id) !== after : false,
      };
    });
    return { added: addedFragments.map(fragmentRef), samples: sampleRows, starts: startRows };
  }

  function addFragments(rawFragments) {
    const list = Array.isArray(rawFragments) ? rawFragments : [rawFragments];
    const beforeCache = state.cache;
    const beforeCompat = beforeCache ? new Map([...beforeCache.evals].map(([id, e]) => [id, e.compatible])) : null;

    // Normalize and validate the whole batch before touching session state so
    // a malformed fragment cannot leave a partially ingested batch behind.
    const added = list.map((raw, i) => {
      const fragment = normalizeFragment(raw, state.fragments.length + i);
      if (!startById.has(fragment.start)) throw new RangeError(`Fragment references unknown start identity: ${fragment.start}`);
      return fragment;
    });
    state.fragments.push(...added);
    state.version += 1;
    const cache = compute();

    const row = {
      seq: state.ledger.length + 1,
      added: added.map(fragmentRef),
      sources: [...new Set(added.map((f) => f.source).filter((s) => s !== null))].sort(),
      starts: starts.map((s) => {
        const evalResult = cache.evals.get(s.id);
        const touchedSteps = [...new Set(added.filter((f) => f.start === s.id).map((f) => f.step))].sort((a, b) => a - b);
        return {
          startId: s.id,
          touchedSteps,
          compatible: evalResult.compatible,
          compatibilityProbability: evalResult.compatibilityProbability,
          logCompatibility: evalResult.logCompatibility,
        };
      }),
      batch: {
        compatible: cache.report.batch.compatible,
        compatibilityProbability: cache.report.batch.compatibilityProbability,
        logCompatibility: cache.report.batch.logCompatibility,
      },
    };
    state.ledger.push(row);
    cache.report.ledger = state.ledger;

    const late = checkLateSamples(added, beforeCompat);
    return { ledger: row, late, report: cache.report };
  }

  function report() {
    return ensureCache().report;
  }

  function drawOne(startId, random, batchShare) {
    const cache = ensureCache();
    const start = startById.get(startId);
    if (!start) throw new RangeError(`Unknown sampling start: ${startId}`);
    const evalResult = cache.evals.get(startId);
    if (!evalResult.compatible) throw new RangeError(`Cannot sample from incompatible start ${startId}`);
    const groupsByStep = cache.groups.byStart.get(startId) ?? new Map();
    const sampler = createConditionalSampler(model, policy, start, horizon, groupsByStep, evalResult.backward);
    const drawn = sampler.sample(random);
    const replay = replayEvidencePath(model, policy, start.state, horizon, discount, drawn.path);
    state.sampleSeq += 1;
    const sample = {
      sampleId: `S${String(state.sampleSeq).padStart(4, '0')}`,
      startId,
      startState: start.state,
      weight: start.weight,
      share: batchShare ?? null,
      horizon,
      discount,
      path: replay.path,
      trace: replay.trace,
      termination: replay.termination ?? drawn.termination,
      time: replay.time,
      complete: replay.complete,
      return: replay.return,
      priorPathProbability: {
        probability: replay.probability,
        log: replay.logProbability,
        log10: replay.log10Probability,
        exact: replay.exactProbability,
      },
      samplingWork: drawn.samplingWork,
      workBoundPerSample: drawn.workBoundPerSample,
      version: state.version,
      compatibleWithLatest: true,
      lastViolation: null,
    };
    state.samples.push(sample);
    return sample;
  }

  function sample(requested = {}) {
    const { count = 1, seed, batch = false } = requested;
    if (!Number.isInteger(count) || count < 1 || count > 1_000_000) throw new RangeError('sample count must be an integer in [1, 1000000]');
    const random = seed !== undefined ? generator(seed) : rng;
    const out = [];
    if (batch) {
      const current = report();
      const rows = current.batch.shares.filter((row) => row.share > 0);
      if (!rows.length) throw new RangeError('Batch has no compatible positive-weight start to sample');
      for (let i = 0; i < count; i++) {
        const idx = drawCategorical(rows.map((r) => r.share), random);
        out.push(drawOne(rows[idx].id, random, rows[idx].share));
      }
    } else {
      const startId = requested.startId;
      if (!startId) throw new RangeError('Per-start sampling requires startId (or use { batch: true })');
      for (let i = 0; i < count; i++) out.push(drawOne(startId, random, null));
    }
    return count === 1 ? out[0] : out;
  }

  function verifySample(sample) {
    return verifySampleReplay(model, policy, sample, tolerances);
  }

  function samplesView(filter = {}) {
    let list = state.samples.slice();
    if (filter.startId) list = list.filter((s) => s.startId === filter.startId);
    if (filter.compatibleOnly) list = list.filter((s) => s.compatibleWithLatest);
    return list;
  }

  function contradiction() {
    const cache = ensureCache();
    const positive = starts.filter((s) => s.weight > 0);
    const incompatiblePositive = positive.filter((s) => !cache.evals.get(s.id).compatible);
    const cores = [];
    for (const start of starts) {
      const evalResult = cache.evals.get(start.id);
      if (evalResult.compatible) continue;
      const ownFragments = state.fragments.filter((f) => f.start === start.id);
      const core = ownFragments.length
        ? minimalConflictCore(model, policy, start, horizon, cache.groups.byStart.get(start.id) ?? new Map(), ownFragments)
        : [];
      cores.push({
        startId: start.id,
        state: start.state,
        weight: start.weight,
        positiveWeight: start.weight > 0,
        core: core.map(fragmentRef),
        sources: [...new Set(core.map((f) => f.source).filter((s) => s !== null))].sort(),
      });
    }
    const allCoreFragments = cores.flatMap((c) => c.core);
    const seen = new Set();
    const fragments = [];
    for (const ref of allCoreFragments) {
      if (seen.has(ref.uid)) continue;
      seen.add(ref.uid);
      fragments.push(ref);
    }
    return {
      batchContradiction: incompatiblePositive.length === positive.length && positive.length > 0,
      positiveStartCount: positive.length,
      incompatiblePositiveCount: incompatiblePositive.length,
      incompatiblePositiveStartIds: incompatiblePositive.map((s) => s.id),
      cores,
      fragments,
      sources: [...new Set(fragments.map((f) => f.source).filter((s) => s !== null))].sort(),
    };
  }

  function checkReference(expected, checkTolerances = {}) {
    return compareShape(report(), expected, { ...tolerances, ...checkTolerances });
  }

  function firstDeviation(reference, checkTolerances = {}) {
    return locateFirstDeviation(reference, report(), { ...tolerances, ...checkTolerances });
  }

  return Object.freeze({
    model,
    policy,
    starts,
    options: { horizon, discount, tolerances, seed: options.seed ?? 0 },
    addFragments,
    report,
    sample,
    verifySample,
    samples: samplesView,
    contradiction,
    checkReference,
    firstDeviation,
    // Internal accessors used by tests/tooling.
    _cache: () => ensureCache(),
  });
}

function describeReason(contradiction) {
  switch (contradiction.code) {
    case 'evidenceBeyondHorizon':
      return `Recorded step ${contradiction.step} is at or after the horizon, where no action epoch exists`;
    case 'conflictingAssertions':
      return `Multiple incompatible fragments assert different facts at step ${contradiction.step}`;
    default:
      return `Evidence at step ${contradiction.step} admits no path under the specified policy and model`;
  }
}

// One-shot convenience: build a session, ingest all fragments, optionally draw
// samples, and return the session together with its report.
export function runEvidenceBatch(spec = {}) {
  const session = createBatchEvidence(spec.model, spec.policy, spec.starts, {
    horizon: spec.horizon,
    discount: spec.discount,
    seed: spec.seed,
    tolerances: spec.tolerances,
  });
  let addResult = null;
  if (spec.fragments) addResult = session.addFragments(spec.fragments);
  let samples = null;
  if (spec.sample) samples = session.sample(spec.sample);
  return { session, report: session.report(), addResult, samples };
}
