import { sampleOutcome } from '../sim/chance.js';
import { selectEdge } from './uct.js';
import { rolloutValue } from '../sim/rollout.js';
import { addReturn } from './moments.js';

export function simulate(model, node, context) {
  if (node.edges.length === 0) {
    addReturn(node.returns, 0);
    return 0;
  }
  const edge = selectEdge(node, context.exploration);
  const { ordinal, event } = sampleOutcome(edge.action, context.uniform);
  context.chanceDraws++;
  edge.sampled.set(ordinal, (edge.sampled.get(ordinal) ?? 0) + 1);
  let child = edge.outcomes.get(ordinal);
  let continuation;
  if (child !== undefined) {
    continuation = simulate(model, child, context);
  } else {
    child = context.allocation.allocate(model, event.next, node.depth - 1);
    continuation = rolloutValue(model, event.next, node.depth - 1, context);
    if (child !== null) {
      // Rollout estimates this continuation without selecting any of its edges.
      edge.outcomes.set(ordinal, child);
    }
  }
  const value = event.reward + context.discount * continuation;
  addReturn(edge.returns, value);
  addReturn(node.returns, value);
  return value;
}
