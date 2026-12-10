export function actionRegret(plan, exact) {
  if (plan.recommended === null) return { optimal: exact.id, chosen: null, regret: null };
  const chosen = exact.actions.find((action) => action.id === plan.recommended);
  if (!chosen) throw new RangeError('Recommendation is outside the exact scenario');
  return { optimal: exact.id, chosen: chosen.id, regret: exact.value - chosen.value };
}
