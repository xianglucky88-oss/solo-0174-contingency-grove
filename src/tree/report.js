import { observedVariance } from './moments.js';
import { recommend } from './recommend.js';
import { canonicalPlan } from '../model/canonical.js';

function actionPlan(edge) {
  return edge.action.canonical ?? canonicalPlan(edge.action.outcomes);
}

function outcomeAudit(edge) {
  const plan = actionPlan(edge);
  const ordinalGroup = new Map(plan.flat.map((entry) => [entry.ordinal, entry.groupKey]));
  return edge.action.outcomes.map((event, ordinal) => {
    const groupKey = ordinalGroup.get(ordinal);
    const branch = edge.branches.get(groupKey);
    const draws = edge.sampled.get(ordinal) ?? 0;
    const resident = branch?.node !== null && branch?.node !== undefined;
    const budgetFallback = branch?.budgetFallback === true;
    return {
      // Identity of the CURRENT original result table (ordinal is its input index).
      ordinal,
      next: event.next,
      reward: event.reward,
      probability: event.probability,
      // Per-original sampling ledger.
      draws,
      drawn: draws > 0,
      // Canonical continuation branch shared with every equivalent original row.
      branch: groupKey,
      // Three independently checkable statuses requested by the scheduler.
      resident,
      expanded: resident,
      simulated: budgetFallback,
      budgetFallback,
      fallbackDraws: branch?.fallbackDraws ?? 0,
    };
  });
}

function branchAudit(edge) {
  return actionPlan(edge).groups.map((group) => {
    const branch = edge.branches.get(group.key);
    const resident = branch?.node !== null && branch?.node !== undefined;
    return {
      key: group.key,
      next: group.next,
      reward: group.reward,
      probability: group.probability,
      ordinals: [...group.ordinals],
      draws: branch?.draws ?? 0,
      ordinalDraws: group.ordinals.map((ordinal) => edge.sampled.get(ordinal) ?? 0),
      resident,
      expanded: resident,
      simulated: branch?.budgetFallback === true,
      budgetFallback: branch?.budgetFallback === true,
      fallbackDraws: branch?.fallbackDraws ?? 0,
      nodeVisits: branch?.node?.returns.n ?? 0,
    };
  });
}

export function rootReport(node, context) {
  const records = Array.isArray(context.records) ? context.records.slice() : [];
  return {
    state: node.state,
    horizon: node.depth,
    visits: node.returns.n,
    allocated: context.allocation.allocated(),
    chanceDraws: context.chanceDraws,
    recommended: recommend(node.edges),
    records,
    lastRecord: records.length ? records[records.length - 1] : null,
    // Convenience aliases for schedulers that consume one latest actual process.
    record: records.length ? records[records.length - 1] : null,
    trace: records.length ? records[records.length - 1].path : null,
    actions: node.edges.map((edge) => ({
      id: edge.action.id,
      visits: edge.returns.n,
      mean: edge.returns.n ? edge.returns.mean : null,
      variance: observedVariance(edge.returns),
      outcomes: outcomeAudit(edge),
      branches: branchAudit(edge),
    })),
  };
}
