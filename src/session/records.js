import { followOutcomes } from '../analysis/replay.js';

// A recorder collects the ACTUAL realized process of one simulation in the
// original-ordinal path format consumed by replanAfter: [{ action, ordinal }].
// Every chance sample on the episode — tree descent and rollout alike — is
// appended in temporal order, so replaying the path reproduces the endpoint,
// discounted reward and remaining horizon of the recorded episode.
export function createRecorder() {
  const steps = [];
  return {
    steps,
    push(step) {
      steps.push({ action: step.action, ordinal: step.ordinal });
    },
  };
}

export function finalizeRecord({ index, model, start, horizon, discount, steps }) {
  const path = Object.freeze(steps.map((step) => Object.freeze({ action: step.action, ordinal: step.ordinal })));
  // Derive the replay snapshot with the SAME existing entry point that
  // schedulers use later, guaranteeing the recorded path round-trips exactly.
  const replay = followOutcomes(model, start, horizon, path, discount);
  return Object.freeze({
    index,
    path,
    steps: path,
    state: replay.state,
    remaining: replay.remaining,
    result: replay.result,
    likelihood: replay.likelihood,
  });
}
