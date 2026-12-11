import { searchContext } from './context.js';
import { searchSteps } from './steps.js';
import { rootReport } from '../tree/report.js';
import { spaceUsage } from '../tree/reachable.js';

export function startPlanning(model, state, options) {
  model.actions(state);
  const context = searchContext(options);
  const root = context.allocation.allocate(model, state, context.horizon);
  const snapshot = () => rootReport(root, context);
  return Object.freeze({
    advance(count) {
      searchSteps(model, root, context, count);
      return snapshot();
    },
    report: snapshot,
    space: () => spaceUsage(root),
    // Cumulative realized processes, identical whether the same total progress
    // is reached in one advance or several chunked advances.
    records: () => context.records.slice(),
    traces: () => context.records.slice(),
    lastRecord: () => (context.records.length ? context.records[context.records.length - 1] : null),
    // Scheduler-facing ledger: original ordinals, shared canonical branches,
    // residency and budget-forced simulation status in one view.
    audit() {
      const report = snapshot();
      return {
        state: report.state,
        horizon: report.horizon,
        progress: report.visits,
        recommended: report.recommended,
        allocated: report.allocated,
        nodes: spaceUsage(root).nodes,
        chanceDraws: report.chanceDraws,
        actions: report.actions.map((action) => ({
          id: action.id,
          visits: action.visits,
          outcomes: action.outcomes,
          branches: action.branches,
        })),
        records: report.records,
      };
    },
  });
}
