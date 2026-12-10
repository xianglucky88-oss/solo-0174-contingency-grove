import { simulate } from '../tree/descend.js';

export function searchSteps(model, root, context, count) {
  if (!Number.isInteger(count) || count < 0 || count > 100000 || !Number.isSafeInteger(root.returns.n + count)) throw new RangeError('Invalid simulation count');
  if (!root.edges.length) return;
  for (let i = 0; i < count; i++) simulate(model, root, context);
}
