import { simulate } from '../tree/descend.js';
import { createRecorder, finalizeRecord } from './records.js';

export function searchSteps(model, root, context, count) {
  if (!Number.isInteger(count) || count < 0 || count > 100000 || !Number.isSafeInteger(root.returns.n + count)) throw new RangeError('Invalid simulation count');
  if (!root.edges.length) return;
  for (let i = 0; i < count; i++) {
    const recorder = createRecorder();
    simulate(model, root, context, recorder);
    const record = finalizeRecord({
      index: context.records.length,
      model,
      start: root.state,
      horizon: root.depth,
      discount: context.discount,
      steps: recorder.steps,
    });
    context.records.push(record);
  }
}
