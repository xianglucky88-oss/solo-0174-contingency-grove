export function uctScore(parentVisits, stats, exploration) {
  if (stats.n === 0) return Infinity;
  return stats.mean + exploration * Math.sqrt(Math.log(Math.max(parentVisits, 1)) / stats.n);
}

export function selectEdge(node, exploration) {
  let best = node.edges[0];
  let score = -Infinity;
  for (const edge of node.edges) {
    const candidate = uctScore(node.returns.n, edge.returns, exploration);
    if (candidate > score) { best = edge; score = candidate; }
  }
  return best;
}
