import { followOutcomes } from '../analysis/replay.js';
import { startPlanning } from './incremental.js';
import { discountOf, horizonOf } from '../model/horizon.js';

export function replanAfter(model, start, options, path) {
  model.actions(start);
  const replay = followOutcomes(model, start, horizonOf(options.horizon), path, discountOf(options.discount ?? 1));
  return { replay, search: startPlanning(model, replay.state, { ...options, horizon: replay.remaining }) };
}
