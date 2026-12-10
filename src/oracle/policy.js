import { discountOf, horizonOf } from '../model/horizon.js';
import { expectedReturn } from '../model/expected.js';

export function evaluatePolicy(model, start, depth, chooser, discount = 1) {
  horizonOf(depth);
  discountOf(discount);
  model.actions(start);
  const cache = Array.from({ length: depth + 1 }, () => new Map());
  function value(state, remaining) {
    if (remaining === 0) return 0;
    const choices = model.actions(state);
    if (!choices.length) return 0;
    const saved = cache[remaining];
    if (!saved.has(state)) {
      const id = chooser(state, remaining, choices.map((edge) => edge.id));
      const action = choices.find((edge) => edge.id === id);
      if (!action) throw new RangeError('Policy selected unavailable action');
      saved.set(state, expectedReturn(action, (next) => value(next, remaining - 1), discount));
    }
    return saved.get(state);
  }
  return value(start, depth);
}
