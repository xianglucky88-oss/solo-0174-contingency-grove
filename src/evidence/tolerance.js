// Tolerance helpers used when a caller checks probabilities, conditional
// distributions and discounted returns against a reference.

export function validateTolerances(tolerances = {}) {
  const atol = tolerances?.atol ?? 1e-10;
  const rtol = tolerances?.rtol ?? 1e-10;
  if (!Number.isFinite(atol) || atol < 0 || !Number.isFinite(rtol) || rtol < 0) {
    throw new RangeError('Absolute and relative tolerances must be non-negative finite numbers');
  }
  return { atol, rtol };
}

// Standard allclose-style rule: |actual - expected| <= atol + rtol * |expected|.
export function closeEnough(actual, expected, tolerances = {}) {
  const { atol, rtol } = validateTolerances(tolerances);
  if (!Number.isFinite(actual) || !Number.isFinite(expected)) return false;
  return Math.abs(actual - expected) <= atol + rtol * Math.abs(expected);
}

export function relativeDifference(actual, expected) {
  if (expected === 0) return actual === 0 ? 0 : Infinity;
  return Math.abs(actual - expected) / Math.abs(expected);
}

// Walk a plain expected shape and compare every numeric leaf. Non-numeric
// leaves (ids, kinds) must be deep-equal. Returns every mismatch so a caller
// can locate the first one by start and step.
export function compareShape(actual, expected, tolerances = {}, path = '$') {
  const { atol, rtol } = validateTolerances(tolerances);
  const mismatches = [];
  const walk = (a, e, p) => {
    if (typeof e === 'number') {
      if (!Number.isFinite(a) || Math.abs(a - e) > atol + rtol * Math.abs(e)) {
        mismatches.push({ path: p, expected: e, actual: a, absDiff: Number.isFinite(a) ? Math.abs(a - e) : null });
      }
      return;
    }
    if (e === null || typeof e !== 'object') {
      if (a !== e) mismatches.push({ path: p, expected: e, actual: a });
      return;
    }
    if (Array.isArray(e)) {
      if (!Array.isArray(a) || a.length !== e.length) {
        mismatches.push({ path: p, expected: `array[${e.length}]`, actual: Array.isArray(a) ? `array[${a.length}]` : a });
        return;
      }
      e.forEach((item, i) => walk(a[i], item, `${p}[${i}]`));
      return;
    }
    for (const key of Object.keys(e)) {
      if (a === null || typeof a !== 'object' || !(key in a)) {
        mismatches.push({ path: `${p}.${key}`, expected: e[key], actual: undefined });
      } else {
        walk(a[key], e[key], `${p}.${key}`);
      }
    }
  };
  walk(actual, expected, path);
  return { ok: mismatches.length === 0, atol, rtol, mismatches };
}
