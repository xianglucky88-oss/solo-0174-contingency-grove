// Exact finite-horizon inference engine for one start.
//
// Two complementary dynamic programs, both linear in the observation horizon
// when the per-step state/action/outcome scales are fixed:
//
//   * buildBackward(): log-domain backward messages B[t][s] = total
//     evidence-weighted continuation mass from decision epoch (t, s). It yields
//     the exact compatibility log-probability logQ and the posterior kernels
//     used by rejection-free conditional sampling. No path enumeration.
//
//   * forwardMoments(): a forward sweep carrying weighted mass / first / second
//     return moments with uniform rescaling at each layer so rare evidence
//     (many consecutive small factors) does not underflow the aggregates used
//     for conditional time distributions and discounted-return mean/variance.
//
// Evidence is a conjunction of per-step groups. A path that terminates at time
// T only ever executes action steps 0..T-1, so it can satisfy a group at step k
// only when T > k. The summary therefore keeps ending cells with
// T > max(evidenced step). This is what prevents positions after a natural
// end from being treated as still acting.

import { END_KINDS, classifyArrival } from './model.js';
import { resolvePolicy } from './policy.js';
import { groupIsImpossible } from './fragments.js';

export function logSumExp(values) {
  let max = -Infinity;
  for (const v of values) if (Number.isFinite(v) && v > max) max = v;
  if (!Number.isFinite(max)) return -Infinity;
  let sum = 0;
  for (const v of values) sum += Math.exp(v - max);
  return max + Math.log(sum);
}

function maxGroupStep(groupsByStep) {
  let max = -1;
  for (const step of groupsByStep.keys()) if (step > max) max = step;
  return max;
}

// Backward log-messages. `groupsByStep` is a Map<step, group> for ONE start.
// Returns `work.enumeratedOutcomes`: the number of (action, outcome) cells
// examined, which is O(H * S * A * O) and linear in the horizon for fixed
// per-step scales (no path enumeration).
export function buildBackward(model, policy, startState, horizon, groupsByStep) {
  const H = horizon;
  const work = { enumeratedOutcomes: 0, policyRows: 0, layerStates: 0 };
  for (const step of groupsByStep.keys()) {
    if (!Number.isInteger(step) || step < 0 || step >= H) return { logQ: -Infinity, B: [], impossible: true, work };
  }
  for (const group of groupsByStep.values()) {
    if (groupIsImpossible(group)) return { logQ: -Infinity, B: [], impossible: true, work };
  }

  // B[t] maps decision state at epoch t to its log continuation weight.
  const B = new Array(H);
  for (let t = H - 1; t >= 0; t--) {
    const layer = new Map();
    const group = groupsByStep.get(t);
    for (const state of model.states) {
      if (model.isStop(state)) continue;
      const actions = model.actions(state);
      if (!actions.length) continue; // natural-end states are never decision epochs
      work.layerStates += 1;
      const rows = resolvePolicy(policy, model, state, t, H);
      work.policyRows += rows.length;
      const optionLogs = [];
      for (const row of rows) {
        const pi = row.probability;
        if (!(pi > 0)) continue;
        const action = row.action;
        if (group?.action && group.action.value !== action.id) continue;
        for (let o = 0; o < action.outcomes.length; o++) {
          work.enumeratedOutcomes += 1;
          if (group?.ordinal && group.ordinal.value !== o) continue;
          const event = action.outcomes[o];
          const arrival = classifyArrival(model, event.next, t + 1, H);
          let suffixLog;
          if (arrival) {
            suffixLog = 0; // terminal arrival: the suffix has unit weight
          } else {
            suffixLog = B[t + 1]?.get(event.next) ?? -Infinity;
          }
          if (!Number.isFinite(suffixLog)) continue;
          optionLogs.push(Math.log(pi) + Math.log(event.probability) + suffixLog);
        }
      }
      const value = logSumExp(optionLogs);
      if (Number.isFinite(value)) layer.set(state, value);
    }
    B[t] = layer;
  }

  const startEnd = classifyArrival(model, startState, 0, H);
  if (startEnd) {
    // A start that already terminates at step zero cannot host any action
    // fragment; the step-range guard above only covered steps < H.
    if (groupsByStep.size > 0) return { logQ: -Infinity, B: [], impossible: true, work };
    return { logQ: 0, B, impossible: false, startEnd, work };
  }
  const logQ = B[0]?.get(startState) ?? -Infinity;
  return { logQ, B, impossible: !Number.isFinite(logQ), startEnd: null, work };
}

function emptyAgg() {
  return { m: 0, m1: 0, m2: 0 };
}

function addAgg(map, time, delta) {
  const cell = map.get(time) ?? emptyAgg();
  cell.m += delta.m;
  cell.m1 += delta.m1;
  cell.m2 += delta.m2;
  map.set(time, cell);
}

// Forward weighted moment sweep with common-scale rescaling.
export function forwardMoments(model, policy, startState, horizon, discount, groupsByStep) {
  const H = horizon;
  const work = { enumeratedOutcomes: 0 };
  const discounts = new Array(H);
  discounts[0] = 1;
  for (let t = 1; t < H; t++) discounts[t] = discounts[t - 1] * discount;

  const buckets = { stop: new Map(), natural: new Map(), expire: new Map() };
  let logScale = 0;
  let frontier = new Map();

  const startEnd = classifyArrival(model, startState, 0, H);
  if (startEnd) {
    addAgg(buckets[startEnd.kind], 0, { m: 1, m1: 0, m2: 0 });
    return { buckets, logScale, Kmax: maxGroupStep(groupsByStep), discounts, work };
  }
  frontier.set(startState, emptyAgg());
  frontier.get(startState).m = 1;

  for (let t = 0; t < H; t++) {
    const group = groupsByStep.get(t);
    const next = new Map();
    const disc = discounts[t];

    for (const [state, cell] of frontier) {
      const rows = resolvePolicy(policy, model, state, t, H);
      for (const row of rows) {
        const pi = row.probability;
        if (!(pi > 0)) continue;
        const action = row.action;
        if (group && groupIsImpossible(group)) continue;
        if (group?.action && group.action.value !== action.id) continue;
        for (let o = 0; o < action.outcomes.length; o++) {
          work.enumeratedOutcomes += 1;
          if (group?.ordinal && group.ordinal.value !== o) continue;
          const event = action.outcomes[o];
          const k = pi * event.probability;
          if (!(k > 0) || !Number.isFinite(k)) continue;
          const g = disc * event.reward; // discounted reward of this terminal/edge step
          const km = cell.m * k;
          const delta = {
            m: km,
            m1: cell.m1 * k + km * g,
            m2: cell.m2 * k + 2 * g * cell.m1 * k + km * g * g,
          };
          const arrival = classifyArrival(model, event.next, t + 1, H);
          if (arrival) {
            addAgg(buckets[arrival.kind], arrival.time, delta);
          } else {
            const target = next.get(event.next) ?? emptyAgg();
            target.m += delta.m;
            target.m1 += delta.m1;
            target.m2 += delta.m2;
            next.set(event.next, target);
          }
        }
      }
    }

    // Rescale every accumulator (alive frontier and all ending buckets) by
    // r = 1 / alive mass. The same factor applies to every stored aggregate,
    // so all ratio-derived quantities are unchanged while magnitudes stay O(1).
    let aliveMass = 0;
    for (const cell of next.values()) aliveMass += cell.m;
    if (aliveMass > 0 && Number.isFinite(aliveMass)) {
      const r = 1 / aliveMass;
      if (Number.isFinite(r) && r !== 1) {
        logScale += Math.log(r);
        for (const cell of next.values()) {
          cell.m *= r;
          cell.m1 *= r;
          cell.m2 *= r;
        }
        for (const kind of END_KINDS) {
          for (const agg of buckets[kind].values()) {
            agg.m *= r;
            agg.m1 *= r;
            agg.m2 *= r;
          }
        }
      }
    }
    frontier = next;
  }

  return { buckets, logScale, Kmax: maxGroupStep(groupsByStep), discounts, work };
}

// Full per-start evaluation: compatibility, conditional ending time vectors,
// and discounted return moments.
export function evaluateStartEvidence({ model, policy, start, horizon, discount, groupsByStep }) {
  const H = horizon;
  const groups = groupsByStep ?? new Map();
  const backward = buildBackward(model, policy, start.state, H, groups);
  const compatible = Number.isFinite(backward.logQ);

  if (!compatible) {
    return {
      startId: start.id,
      state: start.state,
      weight: start.weight,
      compatible: false,
      compatibilityProbability: 0,
      logCompatibility: -Infinity,
      log10Compatibility: -Infinity,
      endings: emptyEndings(H),
      return: { mean: null, variance: null, secondMoment: null, stddev: null },
      backward,
    };
  }

  const forward = forwardMoments(model, policy, start.state, H, discount, groups);
  const Kmax = forward.Kmax;
  const endings = emptyEndings(H);
  let totalM = 0;
  let totalM1 = 0;
  let totalM2 = 0;

  for (const kind of END_KINDS) {
    const vector = new Array(H + 1).fill(0);
    let km = 0;
    let km1 = 0;
    let km2 = 0;
    for (const [time, agg] of forward.buckets[kind]) {
      if (time <= Kmax) continue; // terminated before all recorded steps
      vector[time] = agg.m;
      km += agg.m;
      km1 += agg.m1;
      km2 += agg.m2;
    }
    totalM += km;
    totalM1 += km1;
    totalM2 += km2;
    endings[kind] = { vector, massStored: km, m1Stored: km1, m2Stored: km2 };
  }

  // Normalize stored common-scale aggregates into conditional probabilities.
  for (const kind of END_KINDS) {
    const row = endings[kind];
    const byTime = [];
    for (let t = 0; t <= H; t++) {
      const probability = totalM > 0 ? row.vector[t] / totalM : 0;
      row.vector[t] = probability;
      if (probability > 0) byTime.push({ time: t, probability });
    }
    row.mass = totalM > 0 ? row.massStored / totalM : 0;
    row.byTime = byTime;
    row.conditionalTime = row.mass > 0
      ? byTime.map(({ time, probability }) => ({ time, probability: probability / row.mass }))
      : [];
    delete row.massStored;
    delete row.m1Stored;
    delete row.m2Stored;
  }

  const mean = totalM > 0 ? totalM1 / totalM : 0;
  const secondMoment = totalM > 0 ? totalM2 / totalM : 0;
  const variance = Math.max(0, secondMoment - mean * mean);
  const logQ = backward.logQ;

  return {
    startId: start.id,
    state: start.state,
    weight: start.weight,
    compatible: true,
    compatibilityProbability: Number.isFinite(Math.exp(logQ)) ? Math.exp(logQ) : 0,
    logCompatibility: logQ,
    log10Compatibility: logQ / Math.LN10,
    endings,
    return: { mean, variance, secondMoment, stddev: Math.sqrt(variance) },
    backward,
  };
}

function emptyEndings(H) {
  return {
    stop: { vector: new Array(H + 1).fill(0), mass: 0, byTime: [], conditionalTime: [] },
    natural: { vector: new Array(H + 1).fill(0), mass: 0, byTime: [], conditionalTime: [] },
    expire: { vector: new Array(H + 1).fill(0), mass: 0, byTime: [], conditionalTime: [] },
  };
}

// Lightweight feasibility check used by conflict-core search.
export function supportFeasible(model, policy, startState, H, groupsByStep) {
  return Number.isFinite(buildBackward(model, policy, startState, H, groupsByStep).logQ);
}
