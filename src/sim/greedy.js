import { expectedReturn } from '../model/expected.js';

export function greedyImmediate(actions) {
  return actions.reduce((best, action) => expectedReturn(action, () => 0, 0) > expectedReturn(best, () => 0, 0) ? action : best);
}
