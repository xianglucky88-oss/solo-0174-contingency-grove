// Evidence fragments and per-(start, step) grouping.
//
// A fragment describes exactly one fact about one original step of one start:
// either the action taken (`{ start, step, action }`) or the original result
// ordinal (`{ start, step, ordinal }`). Fragments may carry a caller id and a
// `source` label used by contradiction diagnosis. All fragments sharing the
// same (start, step) are grouped and applied together as a conjunction; their
// insertion order never changes the resulting constraint.

export function normalizeStart(raw, index) {
  if (raw === null || typeof raw !== 'object') throw new RangeError('Each start must be an object');
  const id = raw.id ?? raw.start ?? raw.state;
  if (typeof id !== 'string' || !id.length || id.length > 128) {
    throw new RangeError(`Start #${index} needs a fixed string identity`);
  }
  const state = raw.state ?? raw.startState ?? id;
  if (typeof state !== 'string' || !state.length || state.length > 128) {
    throw new RangeError(`Start ${id} needs a known state id`);
  }
  const weight = raw.weight ?? 1;
  if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0) {
    throw new RangeError(`Start ${id} weight must be a non-negative finite number`);
  }
  return Object.freeze({ id, state, weight, index });
}

export function validateStarts(starts, model) {
  if (!Array.isArray(starts) || !starts.length) throw new RangeError('At least one start is required');
  const normalized = starts.map(normalizeStart);
  const ids = new Set();
  let positive = 0;
  let weightSum = 0;
  for (const start of normalized) {
    if (ids.has(start.id)) throw new RangeError(`Duplicate start identity: ${start.id}`);
    ids.add(start.id);
    model.actions(start.state); // throws on unknown state
    if (start.weight > 0) positive += 1;
    weightSum += start.weight;
  }
  if (positive === 0) throw new RangeError('At least one start must have a positive weight');
  if (!(weightSum > 0) || !Number.isFinite(weightSum)) throw new RangeError('Start weights must have positive finite total');
  return Object.freeze({ starts: Object.freeze(normalized), weightSum });
}

export function normalizeFragment(raw, seq) {
  if (raw === null || typeof raw !== 'object') throw new RangeError('Each fragment must be an object');
  const start = raw.start ?? raw.startId;
  if (typeof start !== 'string' || !start.length) throw new RangeError('Fragment needs a start identity');
  const step = raw.step ?? raw.originalStep ?? raw.t;
  if (!Number.isInteger(step) || step < 0 || step > 1_000_000) {
    throw new RangeError(`Fragment for start ${start} needs a non-negative integer original step`);
  }

  let kind;
  let value;
  if (raw.kind === 'action' || raw.action !== undefined) {
    kind = 'action';
    value = raw.kind === 'action' ? raw.value : raw.action;
    if (typeof value !== 'string' || !value.length || value.length > 128) {
      throw new RangeError(`Action fragment at ${start}#${step} needs an action id`);
    }
  } else if (raw.kind === 'ordinal' || raw.ordinal !== undefined || raw.result !== undefined) {
    kind = 'ordinal';
    value = raw.kind === 'ordinal' ? raw.value : raw.ordinal ?? raw.result;
    if (!Number.isInteger(value) || value < 0) {
      throw new RangeError(`Ordinal fragment at ${start}#${step} needs a non-negative integer result ordinal`);
    }
  } else {
    throw new RangeError(`Fragment at ${start}#${step} must state an action or a result ordinal`);
  }

  const id = raw.id !== undefined ? String(raw.id) : `F${seq + 1}`;
  const source = raw.source !== undefined ? String(raw.source) : null;
  return Object.freeze({ uid: seq + 1, id, start, step, kind, value, source, seq });
}

export const groupKey = (startId, step) => `${startId}\u0000${step}`;

// Build immutable per-start step groups from normalized fragments.
export function groupFragments(fragments) {
  const byStart = new Map(); // startId -> Map(step -> group)
  const allGroups = new Map(); // key -> group
  for (const fragment of fragments) {
    let steps = byStart.get(fragment.start);
    if (!steps) {
      steps = new Map();
      byStart.set(fragment.start, steps);
    }
    const key = groupKey(fragment.start, fragment.step);
    let group = allGroups.get(key);
    if (!group) {
      group = {
        start: fragment.start,
        step: fragment.step,
        action: null, // { value, fragment }
        ordinal: null, // { value, fragment }
        actionConflicts: [],
        ordinalConflicts: [],
        fragments: [],
      };
      allGroups.set(key, group);
      steps.set(fragment.step, group);
    }
    group.fragments.push(fragment);
    if (fragment.kind === 'action') {
      if (group.action === null) group.action = { value: fragment.value, fragment };
      else if (group.action.value !== fragment.value) group.actionConflicts.push({ value: fragment.value, fragment });
    } else {
      if (group.ordinal === null) group.ordinal = { value: fragment.value, fragment };
      else if (group.ordinal.value !== fragment.value) group.ordinalConflicts.push({ value: fragment.value, fragment });
    }
  }
  // Freeze-ish canonical ordering of member fragments by sequence.
  for (const group of allGroups.values()) group.fragments.sort((a, b) => a.seq - b.seq);
  return { byStart, allGroups };
}

// A group with contradictory duplicate assertions can never be satisfied.
export function groupIsImpossible(group) {
  return group.actionConflicts.length > 0 || group.ordinalConflicts.length > 0;
}
