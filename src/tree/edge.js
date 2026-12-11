import { returns } from './moments.js';

export function actionEdge(action) {
  // sampled: original ordinal -> draw count for the current original table.
  // branches: canonical group key -> shared continuation branch state.
  return { action, returns: returns(), sampled: new Map(), branches: new Map() };
}
