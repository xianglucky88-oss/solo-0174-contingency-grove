import { observedVariance } from './moments.js';
import { recommend } from './recommend.js';

export function rootReport(node, context) {
  return {
    state: node.state, horizon: node.depth, visits: node.returns.n, allocated: context.allocation.allocated(), chanceDraws: context.chanceDraws,
    recommended: recommend(node.edges), actions: node.edges.map((edge) => ({ id: edge.action.id, visits: edge.returns.n,
      mean: edge.returns.n ? edge.returns.mean : null, variance: observedVariance(edge.returns),
      outcomes: edge.action.outcomes.map((event, ordinal) => ({ ordinal, next: event.next, draws: edge.sampled.get(ordinal) ?? 0, expanded: edge.outcomes.has(ordinal) })),
    })),
  };
}
