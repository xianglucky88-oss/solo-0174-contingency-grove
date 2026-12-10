import { searchContext } from './context.js';
import { searchSteps } from './steps.js';
import { rootReport } from '../tree/report.js';
import { spaceUsage } from '../tree/reachable.js';

export function startPlanning(model, state, options) {
  model.actions(state);
  const context = searchContext(options);
  const root = context.allocation.allocate(model, state, context.horizon);
  return Object.freeze({
    advance(count) { searchSteps(model, root, context, count); return rootReport(root, context); },
    report: () => rootReport(root, context),
    space: () => spaceUsage(root),
  });
}
