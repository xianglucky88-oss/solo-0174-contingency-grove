// Specified policy that may choose actions randomly.
//
// Accepted specifications:
//   * a function (state, step, actionIds, ctx) =>
//       - an object mapping action id -> probability, or
//       - an array of probabilities aligned with `actionIds`;
//   * an existing normalized policy object exposing `mass(state, step, actions, ctx)`;
//   * { mode: 'uniform' } — uniform over the legal actions at every step;
//   * { mode: 'table', table } — explicit distributions, e.g.
//       { A: { 0: { go: 0.8, wait: 0.2 }, '*': { go: 1 } } }
//     step keys are strings (or numbers); '*' is the default for any step;
//   * { mode: 'deterministic', table } — degenerate distributions, e.g.
//       { A: 'go', B: { 0: 'finish', '*': 'finish' } }.
//
// The same normalized policy object is used for every start in a batch.

const SUM_TOLERANCE = 1e-9;

function validateMassList(rows, actionIds, where) {
  const probs = rows.map((row) => row.probability);
  let sum = 0;
  for (const p of probs) {
    if (!Number.isFinite(p) || p < 0) {
      throw new RangeError(`Policy probabilities at ${where} must be non-negative finite numbers`);
    }
    sum += p;
  }
  if (Math.abs(sum - 1) > SUM_TOLERANCE) {
    throw new RangeError(`Policy action probabilities at ${where} must sum to 1 (got ${sum})`);
  }
  return rows;
}

function tableForState(table, state, step) {
  const entry = table[state];
  if (entry === undefined) return undefined;
  if (typeof entry === 'string') return { [entry]: 1 };
  if (typeof entry === 'object' && entry !== null) {
    if (entry[step] !== undefined) return entry[step];
    if (entry[String(step)] !== undefined) return entry[String(step)];
    if (entry['*'] !== undefined) return entry['*'];
    // Maybe the entry itself is an action->probability map (no step layers).
    const looksLikeStepMap = Object.values(entry).some((v) => typeof v === 'object' && v !== null);
    if (!looksLikeStepMap) return entry;
  }
  return undefined;
}

export function createSpecifiedPolicy(spec) {
  if (spec === null || spec === undefined) throw new RangeError('A specified policy is required');

  if (typeof spec === 'function') {
    const fn = spec;
    return Object.freeze({
      kind: 'function',
      mass(state, step, actions, ctx) {
        const ids = actions.map((a) => a.id);
        const returned = fn(state, step, ids, ctx ?? { horizon: null, remaining: null });
        return rowsFromReturn(returned, actions, state, step);
      },
    });
  }

  if (typeof spec.mass === 'function') {
    return Object.freeze({ kind: spec.kind ?? 'custom', mass: spec.mass.bind(spec) });
  }

  if (spec.mode === 'uniform') {
    return Object.freeze({
      kind: 'uniform',
      mass(_state, _step, actions) {
        if (!actions.length) return [];
        const p = 1 / actions.length;
        return actions.map((action) => ({ action, probability: p }));
      },
    });
  }

  if (spec.mode === 'table' || spec.table !== undefined) {
    const table = spec.table ?? spec;
    if (typeof table !== 'object' || table === null || Array.isArray(table)) {
      throw new RangeError('Table policy requires an object keyed by state id');
    }
    return Object.freeze({
      kind: 'table',
      mass(state, step, actions) {
        const dist = tableForState(table, state, step);
        if (dist === undefined) {
          // No explicit entry: fall back to uniform so an unrecorded policy
          // position keeps the model's/policy's ordinary possibility.
          const p = actions.length ? 1 / actions.length : 0;
          return actions.map((action) => ({ action, probability: p }));
        }
        const rows = actions.map((action) => {
          const probability = dist[action.id] ?? 0;
          return { action, probability };
        });
        validateMassList(rows, actions.map((a) => a.id), `state ${state} step ${step}`);
        return rows;
      },
    });
  }

  if (spec.mode === 'deterministic') {
    const table = spec.table;
    return Object.freeze({
      kind: 'deterministic',
      mass(state, step, actions) {
        const choice = tableForState(table, state, step);
        let chosenId;
        if (typeof choice === 'string') {
          chosenId = choice;
        } else if (choice && typeof choice === 'object') {
          chosenId = choice.action ?? choice.id
            ?? Object.keys(choice).find((key) => choice[key] === 1)
            ?? Object.keys(choice)[0];
        }
        if (chosenId === undefined) {
          const p = actions.length ? 1 / actions.length : 0;
          return actions.map((action) => ({ action, probability: p }));
        }
        const action = actions.find((a) => a.id === chosenId);
        if (!action) throw new RangeError(`Deterministic policy selected unavailable action ${chosenId} at state ${state} step ${step}`);
        return actions.map((a) => ({ action: a, probability: a.id === chosenId ? 1 : 0 }));
      },
    });
  }

  throw new RangeError('Unknown policy specification');
}

function rowsFromReturn(returned, actions, state, step) {
  let rows;
  if (Array.isArray(returned)) {
    if (returned.length !== actions.length) {
      throw new RangeError(`Policy returned ${returned.length} probabilities for ${actions.length} actions at ${state}@${step}`);
    }
    rows = actions.map((action, i) => ({ action, probability: returned[i] }));
  } else if (returned && typeof returned === 'object') {
    rows = actions.map((action) => ({ action, probability: returned[action.id] ?? 0 }));
  } else {
    throw new RangeError('Policy must return a probability object or array');
  }
  validateMassList(rows, actions.map((a) => a.id), `state ${state} step ${step}`);
  return rows;
}

// Resolve and validate the policy distribution at a decision epoch.
export function resolvePolicy(policy, model, state, step, horizon) {
  const actions = model.actions(state);
  const ctx = { horizon, remaining: Math.max(0, horizon - step) };
  const rows = policy.mass(state, step, actions, ctx);
  if (!Array.isArray(rows) || rows.length !== actions.length) {
    throw new RangeError('Policy mass must align with the legal action list');
  }
  return rows;
}
