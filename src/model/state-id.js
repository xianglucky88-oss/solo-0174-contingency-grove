export function stateKey(value) {
  if (typeof value !== 'string' || !value.length || value.length > 128) throw new RangeError('State and action identifiers must have 1–128 characters');
  return value;
}
