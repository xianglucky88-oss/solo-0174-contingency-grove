import { actionEdge } from './edge.js';
import { returns } from './moments.js';

export function decisionNode(model, state, depth) {
  return { state, depth, returns: returns(), edges: depth > 0 ? model.actions(state).map(actionEdge) : [] };
}
