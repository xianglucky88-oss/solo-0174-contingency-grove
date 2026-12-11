// Stable accumulation of outcome contributions.
//
// The Bellman expectation is a weighted sum of (reward + discount * continuation).
// When large positive and negative rewards offset each other, a plain left fold can
// round away a small but still representable net before the action is compared.
// Kahan compensation keeps the lost rounding residual and feeds it into the next
// term; the returned value stays an ordinary Number on the public interface.
export function stableSum(terms) {
  let sum = 0;
  let compensation = 0;
  for (const term of terms) {
    const adjusted = term - compensation;
    const next = sum + adjusted;
    compensation = (next - sum) - adjusted;
    sum = next;
  }
  return sum;
}

export function expectedReturn(action, continuation, discount) {
  return stableSum(action.outcomes.map((event) => event.probability * (event.reward + discount * continuation(event.next))));
}
