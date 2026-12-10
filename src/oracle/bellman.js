import { expectedReturn } from '../model/expected.js';
import { bestAction } from './best.js';

export function bellmanLayer(model, previous, discount) {
  return new Map(model.states.map((state) => {
    const values = model.actions(state).map((action) => ({ id: action.id, value: expectedReturn(action, (next) => previous.get(next).value, discount) }));
    return [state, { ...bestAction(values), actions: values }];
  }));
}
