export function recommend(edges) {
  let winner = null;
  for (const edge of edges) {
    if (edge.returns.n === 0) continue;
    if (!winner || edge.returns.n > winner.returns.n || (edge.returns.n === winner.returns.n && edge.returns.mean > winner.returns.mean)) winner = edge;
  }
  return winner?.action.id ?? null;
}
