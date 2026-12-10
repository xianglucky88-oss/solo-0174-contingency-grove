import { stateKey } from './state-id.js';
import { actionTable } from './actions.js';

export function createDynamics(inputs) {
  if (!Array.isArray(inputs) || !inputs.length || inputs.length > 512) throw new RangeError('Expected 1–512 dynamics states');
  const catalog = new Map();
  for (const entry of inputs) {
    const id = stateKey(entry.id);
    if (catalog.has(id)) throw new RangeError('Duplicate dynamics state');
    catalog.set(id, actionTable(entry.actions));
  }
  for (const actions of catalog.values()) {
    for (const action of actions) {
      if (action.outcomes.some((event) => !catalog.has(event.next))) throw new RangeError('Transition references an unknown state');
    }
  }
  return Object.freeze({ states: Object.freeze([...catalog.keys()]), actions(id) {
    if (!catalog.has(id)) throw new RangeError('Unknown dynamics state');
    return catalog.get(id);
  } });
}
