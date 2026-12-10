import { greedyImmediate } from './greedy.js';

export function rolloutPolicy(name) {
  if (name === 'greedy') return greedyImmediate;
  return (actions, random) => actions[Math.floor(random() * actions.length)];
}
