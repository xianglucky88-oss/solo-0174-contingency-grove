import { classifyArrival } from './model.js';
import { createSpecifiedPolicy, resolvePolicy } from './policy.js';
import { exactProbabilityOf } from './exact-rational.js';

// Replay a recorded process path given as the minimal original-order sequence
// `[{ action: actionId, ordinal: resultOrdinal }, ...]`. This is the same
// action+ordinal convention used by the existing replay workflow, extended with
// the three-way termination taxonomy and full probability verification.
//
// Every step is re-walked from the model and the SAME specified policy:
// unknown actions/ordinals and actions recorded after a termination raise.
export function replayEvidencePath(model, policySpec, startState, horizon, discount, path, options = {}) {
  if (!Array.isArray(path)) throw new RangeError('Path must be an array of { action, ordinal }');
  const H = horizon;
  if (!Number.isInteger(H) || H < 0) throw new RangeError('Horizon must be a non-negative integer');
  if (!Number.isFinite(discount) || discount < 0 || discount > 1) throw new RangeError('Discount must be in [0, 1]');
  model.actions(startState); // unknown start rejects

  const policy = typeof policySpec?.mass === 'function' ? policySpec : createSpecifiedPolicy(policySpec);
  const trace = [];
  const factors = [];
  let state = startState;
  let rewardReturn = 0;
  let logProbability = 0;
  let terminatedEarly = null;

  if (path.length > H) throw new RangeError('Recorded path exceeds the horizon');

  for (let t = 0; t < path.length; t++) {
    const recorded = path[t];
    if (!recorded || typeof recorded.action !== 'string' || !Number.isInteger(recorded.ordinal) || recorded.ordinal < 0) {
      throw new RangeError(`Path step ${t} must be { action: string, ordinal: non-negative integer }`);
    }
    const arrivalAtEpoch = classifyArrival(model, state, t, H);
    if (arrivalAtEpoch) {
      throw new RangeError(`Action at step ${t} recorded after ${arrivalAtEpoch.kind} at step ${arrivalAtEpoch.time}`);
    }

    const rows = resolvePolicy(policy, model, state, t, H);
    const row = rows.find((candidate) => candidate.action.id === recorded.action);
    if (!row) throw new RangeError(`Unknown action ${recorded.action} at state ${state} step ${t}`);
    const action = row.action;
    if (recorded.ordinal >= action.outcomes.length) {
      throw new RangeError(`Unknown result ordinal ${recorded.ordinal} for action ${action.id} at ${state}`);
    }
    const event = action.outcomes[recorded.ordinal];

    const discountedReward = discount ** t * event.reward;
    rewardReturn += discountedReward;
    factors.push(row.probability, event.probability);
    if (row.probability > 0 && event.probability > 0) {
      logProbability += Math.log(row.probability) + Math.log(event.probability);
    } else {
      logProbability = -Infinity;
    }

    trace.push({
      step: t,
      state,
      action: action.id,
      ordinal: recorded.ordinal,
      next: event.next,
      reward: event.reward,
      discountedReward,
      actionProbability: row.probability,
      outcomeProbability: event.probability,
      edgeProbability: row.probability * event.probability,
    });
    state = event.next;
  }

  const termination = classifyArrival(model, state, path.length, H);
  if (termination) terminatedEarly = termination;

  const probability = Number.isFinite(logProbability) ? Math.exp(logProbability) : 0;
  const log10Probability = Number.isFinite(logProbability) ? logProbability / Math.LN10 : -Infinity;
  let exact = null;
  if (options.exact !== false && factors.length && factors.every((f) => f > 0)) {
    try {
      exact = exactProbabilityOf(factors, options.decimalDigits ?? 30);
    } catch {
      exact = null;
    }
  }

  return {
    start: startState,
    path: path.map((entry) => ({ action: entry.action, ordinal: entry.ordinal })),
    trace,
    state,
    time: path.length,
    termination: terminatedEarly,
    complete: terminatedEarly !== null,
    remaining: H - path.length,
    return: rewardReturn,
    logProbability,
    log10Probability,
    probability,
    exactProbability: exact,
  };
}

// Check that a sampled record's stored return/probabilities agree with a fresh
// replay. Used by the session and by callers auditing samples.
export function verifySampleReplay(model, policy, sample, tolerances = {}) {
  const replay = replayEvidencePath(model, policy, sample.startState ?? sample.start, sample.horizon, sample.discount, sample.path);
  const checks = [];
  const atol = tolerances.atol ?? 1e-10;
  const rtol = tolerances.rtol ?? 1e-10;
  const close = (a, e) => Number.isFinite(a) && Math.abs(a - e) <= atol + rtol * Math.abs(e);
  if (sample.return !== undefined) checks.push({ field: 'return', ok: close(replay.return, sample.return), replay: replay.return, recorded: sample.return });
  if (sample.termination) {
    checks.push({
      field: 'termination',
      ok: replay.termination?.kind === sample.termination.kind && replay.termination?.time === sample.termination.time,
      replay: replay.termination,
      recorded: sample.termination,
    });
  }
  if (sample.priorPathProbability?.log !== undefined) {
    checks.push({ field: 'logProbability', ok: close(replay.logProbability, sample.priorPathProbability.log), replay: replay.logProbability, recorded: sample.priorPathProbability.log });
  }
  return { ok: checks.every((c) => c.ok), checks, replay };
}
