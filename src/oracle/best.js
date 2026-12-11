// Select the action with the greatest TRUE discounted expectation.
//
// Comparison uses the full-precision numeric values produced by the Bellman
// layer: display rounding (for example rounding a report to a fixed number of
// decimals) never participates here. When two actions evaluate to exactly the
// same Number, the earlier action in the frozen model's action order wins, so
// the choice is deterministic and follows the original interface order.
export function bestAction(values) {
  if (!values.length) return { id: null, value: 0 };
  let best = values[0];
  for (let index = 1; index < values.length; index += 1) {
    const candidate = values[index];
    if (candidate.value > best.value) best = candidate;
  }
  return best;
}
