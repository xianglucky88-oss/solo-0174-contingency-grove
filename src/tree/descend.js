import { sampleOutcome } from '../sim/chance.js';
import { selectEdge } from './uct.js';
import { rolloutValue } from '../sim/rollout.js';
import { addReturn } from './moments.js';
import { branchFor } from './branch.js';
import { canonicalPlan } from '../model/canonical.js';

export function simulate(model, node, context, recorder = null) {
  if (node.edges.length === 0) {
    addReturn(node.returns, 0);
    return 0;
  }
  const edge = selectEdge(node, context.exploration);
  const plan = edge.action.canonical ?? canonicalPlan(edge.action.outcomes);
  const { ordinal, event, groupKey } = sampleOutcome(edge.action, context.uniform);
  context.chanceDraws++;
  edge.sampled.set(ordinal, (edge.sampled.get(ordinal) ?? 0) + 1);

  const branch = branchFor(edge, groupKey, plan);
  branch.draws++;

  // Record the realized step against the ORIGINAL ordinal table so the path can
  // be replayed through replanAfter's existing [{ action, ordinal }] entry.
  recorder?.push({ action: edge.action.id, ordinal });

  let continuation;
  if (branch.node !== null) {
    // The canonical continuation node is resident: continue tree search there.
    continuation = simulate(model, branch.node, context, recorder);
  } else {
    const child = context.allocation.allocate(model, event.next, node.depth - 1);
    // Budget exhaustion only stops expansion; the future return is still
    // estimated by rollout so the transition cannot truncate future rewards.
    continuation = rolloutValue(model, event.next, node.depth - 1, context, recorder);
    if (child !== null) {
      branch.node = child;
      branch.resident = true;
    } else {
      branch.budgetFallback = true;
      branch.fallbackDraws++;
    }
  }
  const value = event.reward + context.discount * continuation;
  addReturn(edge.returns, value);
  addReturn(node.returns, value);
  return value;
}
