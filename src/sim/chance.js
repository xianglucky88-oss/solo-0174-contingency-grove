import { canonicalPlan } from '../model/canonical.js';

// Sample one original outcome row.
//
// The scan order is the canonical content order (groups sorted by
// (next, reward), original ordinals inside a group). It is therefore invariant
// to row reordering and to splitting one continuation into several rows:
// equivalent writings feed the same uniform stream and land on the same
// canonical continuation branch. The returned ordinal still indexes the
// caller's original table, and every original row receives its own normalized
// probability (a split group's member intervals keep their row weights).
export function sampleOutcome(action, uniform) {
  const plan = action.canonical ?? canonicalPlan(action.outcomes);
  const flat = plan.flat;
  let remainder = uniform();
  for (let i = 0; i < flat.length - 1; i++) {
    remainder -= flat[i].probability;
    if (remainder < 0) {
      const entry = flat[i];
      return { ordinal: entry.ordinal, event: action.outcomes[entry.ordinal], groupKey: entry.groupKey };
    }
  }
  const last = flat[flat.length - 1];
  return { ordinal: last.ordinal, event: action.outcomes[last.ordinal], groupKey: last.groupKey };
}
