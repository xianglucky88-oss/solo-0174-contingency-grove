import { discountOf, horizonOf } from './horizon.js';

export function plannerConfig({ horizon, discount = 1, exploration = 1.4, nodeLimit = 20000, rollout = 'random' }) {
  if (!(exploration >= 0 && Number.isFinite(exploration)) || !Number.isInteger(nodeLimit) || nodeLimit < 1 || nodeLimit > 250000) {
    throw new RangeError('Invalid exploration or tree allocation budget');
  }
  if (!['random', 'greedy'].includes(rollout)) throw new RangeError('Unknown rollout policy');
  return { horizon: horizonOf(horizon), discount: discountOf(discount), exploration, nodeLimit, rollout };
}
