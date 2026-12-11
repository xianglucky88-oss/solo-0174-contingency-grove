// Exact conditional process sampling via backward messages.
//
// Given a start already known to be compatible, each step is drawn from the
// posterior kernel
//
//   P(a,o | prefix, E) ∝ π(a|s,t) p(o|a) E_t(a,o) · C(t+1, s')
//
// where C is 1 when the arrival terminates and otherwise the backward message
// B[t+1][s']. The kernels normalize exactly (in log space with log-sum-exp),
// so no rejection sampling and no dependence on the (possibly tiny)
// compatibility probability. The work for one complete sample is at most
// H * maxActions * maxOutcomes option enumerations.

import { classifyArrival } from './model.js';
import { resolvePolicy } from './policy.js';
import { logSumExp } from './dp.js';

function maxScales(model) {
  let maxActions = 0;
  let maxOutcomes = 0;
  for (const state of model.states) {
    const actions = model.actions(state);
    maxActions = Math.max(maxActions, actions.length);
    for (const action of actions) maxOutcomes = Math.max(maxOutcomes, action.outcomes.length);
  }
  return { maxActions, maxOutcomes, workBoundPerSample: 0 }; // filled with H below
}

export function createConditionalSampler(model, policy, start, horizon, groupsByStep, backward) {
  const H = horizon;
  const scales = maxScales(model);
  const workBoundPerSample = H * Math.max(1, scales.maxActions) * Math.max(1, scales.maxOutcomes);

  function drawChoice(options, random) {
    const logs = options.map((o) => o.logWeight);
    let max = -Infinity;
    for (const lw of logs) if (lw > max) max = lw;
    const scaled = options.map((o) => Math.exp(o.logWeight - max));
    const total = scaled.reduce((sum, w) => sum + w, 0);
    let r = random() * total;
    for (let i = 0; i < options.length; i++) {
      r -= scaled[i];
      if (r <= 0) return options[i];
    }
    return options[options.length - 1];
  }

  function sample(random) {
    const path = [];
    let state = start.state;
    let work = 0;

    const initial = classifyArrival(model, state, 0, H);
    if (initial) {
      // Step-zero designated stop / natural end / horizon zero expiry: the
      // complete compatible process is the empty action path.
      return { path, termination: { ...initial }, samplingWork: 0, workBoundPerSample };
    }

    let t = 0;
    while (t < H) {
      const group = groupsByStep.get(t);
      const rows = resolvePolicy(policy, model, state, t, H);
      const options = [];
      for (const row of rows) {
        const pi = row.probability;
        if (!(pi > 0)) continue;
        const action = row.action;
        if (group?.action && group.action.value !== action.id) continue;
        for (let o = 0; o < action.outcomes.length; o++) {
          if (group?.ordinal && group.ordinal.value !== o) continue;
          const event = action.outcomes[o];
          const arrival = classifyArrival(model, event.next, t + 1, H);
          const suffixLog = arrival ? 0 : (backward.B[t + 1]?.get(event.next) ?? -Infinity);
          if (!Number.isFinite(suffixLog)) continue;
          options.push({
            logWeight: Math.log(pi) + Math.log(event.probability) + suffixLog,
            action: action.id,
            ordinal: o,
          });
          work += 1;
        }
      }
      const totalLog = logSumExp(options.map((o) => o.logWeight));
      if (!Number.isFinite(totalLog) || options.length === 0) {
        throw new Error(`Conditional sampler lost support at ${start.id}@${state} step ${t}`);
      }
      const chosen = drawChoice(options, random);
      path.push({ action: chosen.action, ordinal: chosen.ordinal });
      const actionObj = model.actions(state).find((a) => a.id === chosen.action);
      state = actionObj.outcomes[chosen.ordinal].next;

      const arrival = classifyArrival(model, state, t + 1, H);
      if (arrival) return { path, termination: { ...arrival }, samplingWork: work, workBoundPerSample };
      t += 1;
    }
    // Defensive: epoch H must classify as expiry at the latest.
    return { path, termination: { kind: 'expire', time: H }, samplingWork: work, workBoundPerSample };
  }

  return { sample, workBoundPerSample, logQ: backward.logQ };
}
