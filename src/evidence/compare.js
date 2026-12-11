import { closeEnough, validateTolerances } from './tolerance.js';

// Canonical flat view of every numeric probability / distribution / return
// cell in a batch report, with a stable traversal order:
//   batch compatibility -> batch ending time vectors -> batch return moments
//   -> per start in reference order: compatibility, step cumulative trace,
//      three ending time vectors (stop, natural, expire by time), moments.
//
// Comparing two reports by these cells makes batching/start-order invariance
// checkable and lets callers locate the FIRST probability deviation by start
// and step against a reference.

export function probabilityCells(report) {
  const cells = [];
  const push = (key, value, meta = {}) => {
    if (typeof value === 'number' && Number.isFinite(value)) cells.push({ key, value, ...meta });
  };

  push('batch.compatibilityProbability', report.batch?.compatibilityProbability, { level: 'batch', cell: 'compatibility' });
  push('batch.logCompatibility', report.batch?.logCompatibility, { level: 'batch', cell: 'logCompatibility' });

  for (const kind of ['stop', 'natural', 'expire']) {
    const row = report.batch?.endings?.[kind];
    row?.vector?.forEach((p, t) => push(`batch.endings.${kind}.${t}`, p, { level: 'batch', cell: 'ending', kind, step: t, time: t }));
    push(`batch.endings.${kind}.mass`, row?.mass, { level: 'batch', cell: 'endingMass', kind });
  }
  push('batch.return.mean', report.batch?.return?.mean, { level: 'batch', cell: 'returnMean' });
  push('batch.return.variance', report.batch?.return?.variance, { level: 'batch', cell: 'returnVariance' });

  for (const start of report.starts ?? []) {
    const sid = start.id;
    push(`start.${sid}.compatibilityProbability`, start.compatibilityProbability, { level: 'start', startId: sid, cell: 'compatibility' });
    push(`start.${sid}.logCompatibility`, start.logCompatibility, { level: 'start', startId: sid, cell: 'logCompatibility' });

    for (const row of start.stepTrace ?? []) {
      push(`start.${sid}.step.${row.step}.cumulativeProbability`, row.cumulativeProbability, {
        level: 'step', startId: sid, step: row.step, cell: 'cumulativeCompatibility',
      });
    }
    for (const kind of ['stop', 'natural', 'expire']) {
      const erow = start.endings?.[kind];
      erow?.vector?.forEach((p, t) => push(`start.${sid}.endings.${kind}.${t}`, p, {
        level: 'start', startId: sid, cell: 'ending', kind, step: t, time: t,
      }));
      push(`start.${sid}.endings.${kind}.mass`, erow?.mass, { level: 'start', startId: sid, cell: 'endingMass', kind });
    }
    push(`start.${sid}.return.mean`, start.return?.mean, { level: 'start', startId: sid, cell: 'returnMean' });
    push(`start.${sid}.return.variance`, start.return?.variance, { level: 'start', startId: sid, cell: 'returnVariance' });
  }
  return cells;
}

function cellMap(report) {
  const map = new Map();
  for (const cell of probabilityCells(report)) map.set(cell.key, cell);
  return map;
}

// Return the first cell (in canonical reference traversal order) that violates
// the caller tolerances, or { ok: true, checked }.
export function locateFirstDeviation(reference, candidate, tolerances = {}) {
  const tol = validateTolerances(tolerances);
  const refCells = probabilityCells(reference);
  const candMap = cellMap(candidate);
  let checked = 0;
  for (const ref of refCells) {
    const cand = candMap.get(ref.key);
    checked += 1;
    if (!cand) {
      return {
        ok: false,
        ...ref,
        reference: ref.value,
        actual: undefined,
        reason: 'missingCell',
        tolerance: tol,
        checkedBeforeDeviation: checked - 1,
      };
    }
    if (!closeEnough(cand.value, ref.value, tol)) {
      const absDiff = Math.abs(cand.value - ref.value);
      const relDiff = ref.value === 0 ? (cand.value === 0 ? 0 : Infinity) : absDiff / Math.abs(ref.value);
      return {
        ok: false,
        key: ref.key,
        level: ref.level,
        startId: ref.startId ?? null,
        step: ref.step ?? null,
        time: ref.time ?? null,
        kind: ref.kind ?? null,
        cell: ref.cell,
        reference: ref.value,
        actual: cand.value,
        absDiff,
        relDiff,
        tolerance: tol,
        checkedBeforeDeviation: checked - 1,
      };
    }
  }
  // Extra candidate cells (e.g. a start absent from reference) are structural.
  const refKeys = new Set(refCells.map((c) => c.key));
  const extra = probabilityCells(candidate).find((c) => !refKeys.has(c.key));
  if (extra) {
    return { ok: false, ...extra, reference: undefined, actual: extra.value, reason: 'extraCell', tolerance: tol, checkedBeforeDeviation: checked };
  }
  return { ok: true, checked };
}

export function reportsEquivalent(reference, candidate, tolerances = {}) {
  return locateFirstDeviation(reference, candidate, tolerances);
}

// Canonicalize a report for order-independent structural comparison: starts
// sorted by fixed identity (used by invariance checks that permute inputs).
export function canonicalizeReport(report) {
  const clone = (value) => JSON.parse(JSON.stringify(value, bigintReplacer));
  const copy = clone(report);
  if (Array.isArray(copy.starts)) copy.starts.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  if (Array.isArray(copy.ledger)) {
    copy.ledger = copy.ledger.map((row) => ({ ...row, starts: Array.isArray(row.starts) ? [...row.starts].sort((a, b) => a.startId < b.startId ? -1 : 1) : row.starts }));
  }
  return copy;
}

export function bigintReplacer(_key, value) {
  if (typeof value === 'bigint') return value.toString();
  return value;
}
