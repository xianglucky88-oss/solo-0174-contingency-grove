import { createDynamics } from '../model/dynamics.js';

// Process model for batch evidence inference.
//
// Wraps the frozen probability dynamics from `src/model` and adds the
// designated-shutdown marker (`stopStates`). A designated stop is a property
// of a state: on arrival at such a state the compatible process terminates as
// `stop` at that time, even if the state still lists actions (the stop rule
// has priority over both natural end and horizon expiry).
//
// `input` may be the raw dynamics input array accepted by createDynamics or an
// already-created dynamics object (the shape returned by createDynamics).
export function createEvidenceModel(input, options = {}) {
  if (input === null || typeof input !== 'object') {
    throw new RangeError('Expected a dynamics input array or createDynamics() result');
  }
  const dynamics = Array.isArray(input) ? createDynamics(input) : input;
  if (typeof dynamics.actions !== 'function' || !Array.isArray(dynamics.states)) {
    throw new RangeError('Model must be a dynamics array or a createDynamics() result');
  }

  const stopInput = options.stopStates ?? options.stop ?? [];
  if (!Array.isArray(stopInput)) throw new RangeError('stopStates must be an array of state ids');
  const stop = new Set();
  for (const id of stopInput) {
    if (typeof id !== 'string' || !id.length || id.length > 128) {
      throw new RangeError('Designated stop state ids must be 1–128 character strings');
    }
    if (!dynamics.states.includes(id)) throw new RangeError(`Designated stop references unknown state: ${id}`);
    stop.add(id);
  }

  return Object.freeze({
    dynamics,
    states: dynamics.states,
    stop,
    actions(id) {
      return dynamics.actions(id);
    },
    isStop(id) {
      return stop.has(id);
    },
  });
}

export const END_KINDS = Object.freeze(['stop', 'natural', 'expire']);

// Classify the arrival at `state` at time `time` (number of actions already
// taken). Priority when several endings coincide at the same step:
//   1. designated stop   2. natural end (no legal action)   3. horizon expiry
// Returns null when the process may still take an action at this epoch.
export function classifyArrival(model, state, time, horizon) {
  if (model.isStop(state)) return { kind: 'stop', time };
  if (model.actions(state).length === 0) return { kind: 'natural', time };
  if (time >= horizon) return { kind: 'expire', time };
  return null;
}
