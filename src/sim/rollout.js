import { sampleOutcome } from './chance.js';

export function rolloutValue(model, state, depth, context, recorder = null) {
  let value = 0;
  let multiplier = 1;
  let position = state;
  for (let step = 0; step < depth; step++) {
    const actions = model.actions(position);
    if (!actions.length) break;
    const selected = context.rollout(actions, context.uniform);
    const { ordinal, event } = sampleOutcome(selected, context.uniform);
    context.chanceDraws++;
    recorder?.push({ action: selected.id, ordinal });
    value += multiplier * event.reward;
    multiplier *= context.discount;
    position = event.next;
  }
  return value;
}
