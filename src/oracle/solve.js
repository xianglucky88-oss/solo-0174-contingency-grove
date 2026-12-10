import { horizonOf, discountOf } from '../model/horizon.js';
import { bellmanLayer } from './bellman.js';

export function exactPolicy(model, horizon, discount = 1) {
  const end = horizonOf(horizon);
  discountOf(discount);
  const layers = [new Map(model.states.map((state) => [state, { value: 0, id: null, actions: [] }]))];
  for (let depth = 1; depth <= end; depth++) layers.push(bellmanLayer(model, layers[depth - 1], discount));
  return (state, depth = end) => {
    const result = layers[depth]?.get(state);
    if (result === undefined) throw new RangeError('Unknown policy state or depth');
    return { ...result, actions: result.actions.map((row) => ({ ...row })) };
  };
}
