export function spaceUsage(root) {
  const stack = [root];
  let nodes = 0;
  let deepest = 0;
  while (stack.length) {
    const current = stack.pop();
    nodes++;
    deepest = Math.max(deepest, root.depth - current.depth);
    for (const edge of current.edges) stack.push(...edge.outcomes.values());
  }
  return { nodes, deepest };
}
