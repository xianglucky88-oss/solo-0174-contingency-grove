export function followOutcomes(model, start, horizon, path, discount = 1) {
  let state = start;
  let result = 0;
  let likelihood = 1;
  if (path.length > horizon) throw new RangeError('Observed path exceeds its horizon');
  path.forEach(({ action, ordinal }, step) => {
    const selected = model.actions(state).find((candidate) => candidate.id === action);
    if (!Number.isInteger(ordinal) || ordinal < 0 || !selected || ordinal >= selected.outcomes.length) throw new RangeError('Unknown observed outcome');
    const event = selected.outcomes[ordinal];
    result += discount ** step * event.reward;
    likelihood *= event.probability;
    state = event.next;
  });
  return { state, remaining: horizon - path.length, result, likelihood };
}
