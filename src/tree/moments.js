export function returns() { return { n: 0, mean: 0, m2: 0 }; }

export function addReturn(stats, value) {
  stats.n++;
  const delta = value - stats.mean;
  stats.mean += delta / stats.n;
  stats.m2 += delta * (value - stats.mean);
}

export function observedVariance(stats) { return stats.n > 1 ? Math.max(0, stats.m2 / (stats.n - 1)) : null; }
