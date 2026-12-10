export function expectedReturn(action, continuation, discount) {
  return action.outcomes.reduce((sum, event) => sum + event.probability * (event.reward + discount * continuation(event.next)), 0);
}
