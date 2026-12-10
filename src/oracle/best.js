export function bestAction(values) {
  if (!values.length) return { id: null, value: 0 };
  return values.reduce((best, row) => row.value > best.value ? row : best);
}
