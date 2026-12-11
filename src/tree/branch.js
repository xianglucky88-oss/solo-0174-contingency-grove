// A continuation-search branch is the canonical identity of an outcome:
// (next state, immediate reward). All original outcome ordinals that map to
// the same canonical group share one resident child node, one visit stream and
// one budget-fallback status. Per-original draw counts stay in edge.sampled.
export function branchState(group) {
  return {
    key: group.key,
    next: group.next,
    reward: group.reward,
    probability: group.probability,
    ordinals: [...group.ordinals],
    draws: 0,
    node: null,
    resident: false,
    budgetFallback: false,
    fallbackDraws: 0,
  };
}

export function branchFor(edge, groupKey, plan) {
  let branch = edge.branches.get(groupKey);
  if (!branch) {
    const group = plan.groups.find((candidate) => candidate.key === groupKey);
    branch = branchState(group);
    edge.branches.set(groupKey, branch);
  }
  return branch;
}
