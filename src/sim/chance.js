export function sampleOutcome(action, uniform) {
  let remainder = uniform();
  for (let i = 0; i < action.outcomes.length - 1; i++) {
    remainder -= action.outcomes[i].probability;
    if (remainder < 0) return { ordinal: i, event: action.outcomes[i] };
  }
  const ordinal = action.outcomes.length - 1;
  return { ordinal, event: action.outcomes[ordinal] };
}
