// Exponential-path enumeration oracle. Intended ONLY for tiny models and
// test cross-checks of the linear DP; the production engine never enumerates
// paths. It expands every positive-probability policy action and model outcome
// and aggregates exact (double) path weights, ending classes/times and
// discounted returns.

import { classifyArrival } from './model.js';
import { resolvePolicy } from './policy.js';

export function enumerateStart(model, policy, start, horizon, discount, groupsByStep = new Map()) {
  const H = horizon;
  const leaves = [];

  function groupAllows(step, actionId, ordinal) {
    const group = groupsByStep.get(step);
    if (!group) return true;
    if (group.action && group.action.value !== actionId) return false;
    if (group.ordinal && group.ordinal.value !== ordinal) return false;
    return true;
  }

  function walk(state, t, weight, ret, path) {
    const ending = classifyArrival(model, state, t, H);
    if (ending) {
      leaves.push({ path: path.slice(), termination: ending, weight, return: ret });
      return;
    }
    if (t >= H) {
      leaves.push({ path: path.slice(), termination: { kind: 'expire', time: H }, weight, return: ret });
      return;
    }
    const rows = resolvePolicy(policy, model, state, t, H);
    for (const row of rows) {
      if (!(row.probability > 0)) continue;
      const action = row.action;
      for (let o = 0; o < action.outcomes.length; o++) {
        if (!groupAllows(t, action.id, o)) continue;
        const event = action.outcomes[o];
        const edgeWeight = row.probability * event.probability;
        walk(
          event.next,
          t + 1,
          weight * edgeWeight,
          ret + discount ** t * event.reward,
          [...path, { action: action.id, ordinal: o }],
        );
      }
    }
  }

  walk(start.state, 0, 1, 0, []);

  const buckets = { stop: new Map(), natural: new Map(), expire: new Map() };
  let q = 0;
  let m1 = 0;
  let m2 = 0;
  for (const leaf of leaves) {
    const Kmax = Math.max(-1, ...groupsByStep.keys());
    if (leaf.termination.time <= Kmax) continue; // fails a later recorded step
    q += leaf.weight;
    m1 += leaf.weight * leaf.return;
    m2 += leaf.weight * leaf.return ** 2;
    const map = buckets[leaf.termination.kind];
    const cell = map.get(leaf.termination.time) ?? { mass: 0, m1: 0, m2: 0 };
    cell.mass += leaf.weight;
    cell.m1 += leaf.weight * leaf.return;
    cell.m2 += leaf.weight * leaf.return ** 2;
    map.set(leaf.termination.time, cell);
  }

  const endings = {};
  for (const kind of ['stop', 'natural', 'expire']) {
    const vector = new Array(H + 1).fill(0);
    let mass = 0;
    for (const [time, cell] of buckets[kind]) {
      vector[time] = q > 0 ? cell.mass / q : 0;
      mass += q > 0 ? cell.mass / q : 0;
    }
    endings[kind] = { vector, mass };
  }
  const mean = q > 0 ? m1 / q : null;
  const variance = q > 0 ? Math.max(0, m2 / q - mean * mean) : null;
  return { q, logQ: q > 0 ? Math.log(q) : -Infinity, endings, mean, variance, leaves };
}
