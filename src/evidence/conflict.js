import { buildBackward, supportFeasible } from './dp.js';
import { groupKey } from './fragments.js';

// Minimal unsatisfiable fragment core for one start.
//
// Greedy deletion from the full fragment list: drop a fragment whenever the
// remaining conjunction is still incompatible. The result is inclusion-minimal
// (every remaining fragment is needed for the contradiction). The search uses
// the exact support DP, so rarity never affects the diagnosis.
export function minimalConflictCore(model, policy, start, H, groupsByStart, fragmentsOfStart) {
  let core = fragmentsOfStart.slice().sort((a, b) => a.seq - b.seq);

  const feasibleWith = (frags) => {
    const groups = new Map();
    for (const f of frags) {
      let group = groups.get(f.step);
      if (!group) {
        group = { start: start.id, step: f.step, action: null, ordinal: null, actionConflicts: [], ordinalConflicts: [], fragments: [] };
        groups.set(f.step, group);
      }
      group.fragments.push(f);
      if (f.kind === 'action') {
        if (group.action === null) group.action = { value: f.value, fragment: f };
        else if (group.action.value !== f.value) group.actionConflicts.push({ value: f.value, fragment: f });
      } else {
        if (group.ordinal === null) group.ordinal = { value: f.value, fragment: f };
        else if (group.ordinal.value !== f.value) group.ordinalConflicts.push({ value: f.value, fragment: f });
      }
    }
    return supportFeasible(model, policy, start.state, H, groups);
  };

  for (let i = 0; i < core.length; i++) {
    const trial = core.filter((_, index) => index !== i);
    if (!feasibleWith(trial)) core = trial;
  }
  return core;
}

// Locate the first step at which accumulating a start's step groups kills all
// compatible paths. Groups are added in ascending step order.
export function firstContradictoryStep(model, policy, start, H, groupsByStep) {
  const steps = [...groupsByStep.keys()].sort((a, b) => a - b);
  const prefix = new Map();
  for (const step of steps) {
    prefix.set(step, groupsByStep.get(step));
    if (!supportFeasible(model, policy, start.state, H, prefix)) {
      const group = groupsByStep.get(step);
      let code = 'noCompatiblePath';
      if (step >= H) code = 'evidenceBeyondHorizon';
      else if (group?.actionConflicts?.length || group?.ordinalConflicts?.length) code = 'conflictingAssertions';
      return { step, code, group };
    }
  }
  return null;
}

// Check a sampled complete path against ALL current groups of its start.
// `path` is the replay form [{ action, ordinal }, ...] with path index equal
// to the action step.
export function sampleSatisfiesGroups(path, groupsByStep) {
  for (const [step, group] of groupsByStep) {
    const entry = path[step];
    if (!entry) {
      return { retained: false, violation: { step, reason: 'processEndedBeforeRecordedStep' } };
    }
    if (group.action && entry.action !== group.action.value) {
      return { retained: false, violation: { step, reason: 'actionMismatch', expected: group.action.value, actual: entry.action } };
    }
    if (group.ordinal && entry.ordinal !== group.ordinal.value) {
      return { retained: false, violation: { step, reason: 'ordinalMismatch', expected: group.ordinal.value, actual: entry.ordinal } };
    }
    if (group.actionConflicts.length || group.ordinalConflicts.length) {
      return { retained: false, violation: { step, reason: 'conflictingAssertions' } };
    }
  }
  return { retained: true };
}

export function fragmentRef(fragment) {
  return {
    uid: fragment.uid,
    id: fragment.id,
    start: fragment.start,
    step: fragment.step,
    kind: fragment.kind,
    value: fragment.value,
    source: fragment.source,
    seq: fragment.seq,
  };
}

export { groupKey, buildBackward };
