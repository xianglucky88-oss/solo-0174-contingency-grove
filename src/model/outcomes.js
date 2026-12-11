import { stateKey } from './state-id.js';

export function outcomeTable(inputs) {
  if (!Array.isArray(inputs) || !inputs.length || inputs.length > 128) throw new RangeError('Expected 1–128 outcomes');
  const events = inputs.map((event) => {
    if (!(event.probability > 0 && Number.isFinite(event.probability)) || !Number.isFinite(event.reward) || Math.abs(event.reward) > 1e12) {
      throw new RangeError('Invalid outcome probability or reward');
    }
    return { next: stateKey(event.next), reward: event.reward, weight: event.probability };
  });
  // Input weights are normalized into the mathematical probability mass used by
  // every downstream component. Equivalent writings may reorder rows, use
  // different raw weights, or split one continuation into several rows as long
  // as the normalized distribution over (next state, reward) is identical.
  const sum = events.reduce((mass, event) => mass + event.weight, 0);
  if (!Number.isFinite(sum) || sum <= 0) throw new RangeError('Outcome weights must have positive total mass');
  return Object.freeze(events.map((event) => Object.freeze({
    next: event.next,
    reward: event.reward,
    probability: event.weight / sum,
  })));
}
