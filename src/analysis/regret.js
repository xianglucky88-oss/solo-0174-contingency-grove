// Cross-check a search recommendation against an exact Bellman result.
//
// `plan` is a search report (or any object carrying `recommended`); `exact` is
// the exact planner layer for the SAME model scenario, discount and remaining
// horizon, e.g. `exactPolicy(model, horizon, discount)(state, remaining)`.
//
// For a rich exact result the action rows hold the full-precision discounted
// expectations, so `regret` is the representable gap between the optimal first
// step and the chosen first step evaluated under their own optimal continuations
// — it stays non-zero even when the two public/display values round to the same
// number. A legacy plain result that only contains already-rounded display
// values follows the same subtraction and therefore yields the display-value
// difference. Terminal/empty recommendations keep the null chosen and null
// regret semantics; an action absent from the exact scenario is rejected.
export function actionRegret(plan, exact) {
  if (plan.recommended === null) {
    return { optimal: exact.id, chosen: null, regret: null };
  }
  const rows = Array.isArray(exact.actions) ? exact.actions : [];
  const chosen = rows.find((action) => action.id === plan.recommended);
  if (!chosen) throw new RangeError('Recommendation is outside the exact scenario');
  return { optimal: exact.id, chosen: chosen.id, regret: exact.value - chosen.value };
}
