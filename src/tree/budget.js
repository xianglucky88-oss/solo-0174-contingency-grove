import { decisionNode } from './node.js';

export function treeAllocation(limit) {
  let count = 0;
  return {
    allocate(model, state, depth) {
      if (count >= limit) return null;
      count++;
      return decisionNode(model, state, depth);
    },
    allocated: () => count,
  };
}
