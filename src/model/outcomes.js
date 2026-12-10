import { stateKey } from './state-id.js';

export function outcomeTable(inputs) {
  if (!Array.isArray(inputs) || !inputs.length || inputs.length > 128) throw new RangeError('Expected 1–128 outcomes');
  const events = inputs.map((event) => {
    if (!(event.probability > 0 && Number.isFinite(event.probability)) || !Number.isFinite(event.reward) || Math.abs(event.reward) > 1e12) {
      throw new RangeError('Invalid outcome probability or reward');
    }
    return { next: stateKey(event.next), reward: event.reward, probability: event.probability };
  });
  const sum = events.reduce((mass, event) => mass + event.probability, 0);
  if (Math.abs(sum - 1) > 1e-10) throw new RangeError('Outcome weights must sum to one');
  return Object.freeze(events.map((event) => Object.freeze({ ...event, probability: event.probability / sum })));
}
