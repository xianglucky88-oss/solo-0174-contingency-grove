import { outcomeTable } from './outcomes.js';
import { stateKey } from './state-id.js';

export function actionTable(inputs) {
  if (!Array.isArray(inputs) || inputs.length > 64) throw new RangeError('Expected at most 64 actions per state');
  const keys = new Set();
  return Object.freeze(inputs.map((input) => {
    const id = stateKey(input.id);
    if (keys.has(id)) throw new RangeError('Duplicate state-local action id');
    keys.add(id);
    return Object.freeze({ id, outcomes: outcomeTable(input.outcomes) });
  }));
}
