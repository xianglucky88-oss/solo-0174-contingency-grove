import { plannerConfig } from '../model/config.js';
import { generator } from '../sim/random.js';
import { rolloutPolicy } from '../sim/rollout-policy.js';
import { treeAllocation } from '../tree/budget.js';

export function searchContext(options) {
  const config = plannerConfig(options);
  return {
    ...config,
    chanceDraws: 0,
    uniform: generator(options.seed ?? 0),
    allocation: treeAllocation(config.nodeLimit),
    rollout: rolloutPolicy(config.rollout),
    // Cumulative, order-stable log of realized simulation processes.
    records: [],
  };
}
