export function horizonOf(value) {
  if (!Number.isInteger(value) || value < 0 || value > 64) throw new RangeError('Horizon must be an integer in [0, 64]');
  return value;
}

export function discountOf(value) {
  if (!(value >= 0 && value <= 1)) throw new RangeError('Discount must be in [0, 1]');
  return value;
}
