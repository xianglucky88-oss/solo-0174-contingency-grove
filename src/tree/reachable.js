export function spaceUsage(root) {
  const stack = [root];
  let nodes = 0;
  let deepest = 0;
  while (stack.length) {
    const current = stack.pop();
    nodes++;
    deepest = Math.max(deepest, root.depth - current.depth);
    for (const edge of current.edges) {
      for (const branch of edge.branches.values()) {
        if (branch.node !== null) stack.push(branch.node);
      }
    }
  }
  return { nodes, deepest };
}
