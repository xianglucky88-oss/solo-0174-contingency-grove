import { returns } from './moments.js';

export function actionEdge(action) {
  return { action, returns: returns(), outcomes: new Map(), sampled: new Map() };
}
