import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startPlanning, replanAfter, exactPolicy } from '../src/index.js';
import { demoOptions, buildDemoModel, equivalentWritings } from './fixtures.js';

test('each original ordinal is sampled with its own normalized probability', () => {
  const model = buildDemoModel(equivalentWritings.splitRows);
  const search = startPlanning(model, 'start', { ...demoOptions, seed: 7 });
  const report = search.advance(20000);
  const branch = report.actions.find((action) => action.id === 'branch');
  const total = branch.outcomes.reduce((sum, row) => sum + row.draws, 0);
  assert.equal(total, branch.visits);
  const expected = [0.3, 0.45, 0.25];
  branch.outcomes.forEach((row, ordinal) => {
    assert.equal(row.ordinal, ordinal);
    assert.equal(row.drawn, row.draws > 0);
    const frequency = row.draws / total;
    assert.ok(Math.abs(frequency - expected[ordinal]) < 0.012, `ordinal ${ordinal} frequency ${frequency}`);
  });
  // The two split ordinals jointly correspond to the boost continuation branch.
  assert.equal(branch.outcomes[0].branch, branch.outcomes[1].branch);
  assert.notEqual(branch.outcomes[0].branch, branch.outcomes[2].branch);
  const boostBranch = branch.branches.find((item) => item.key === branch.outcomes[0].branch);
  assert.deepEqual(boostBranch.ordinals, [0, 1]);
  assert.equal(boostBranch.draws, branch.outcomes[0].draws + branch.outcomes[1].draws);
  assert.deepEqual(boostBranch.ordinalDraws, [branch.outcomes[0].draws, branch.outcomes[1].draws]);
});

test('scheduler can independently read drawn / resident / budget-simulated status', () => {
  const model = buildDemoModel(equivalentWritings.original);

  // Unlimited budget: every encountered canonical branch gets a resident node.
  const free = startPlanning(model, 'start', demoOptions);
  const freeReport = free.advance(400);
  for (const action of freeReport.actions) {
    for (const row of action.outcomes) {
      if (row.draws > 0) {
        assert.equal(row.drawn, true);
        assert.equal(row.resident, true);
        assert.equal(row.expanded, true);
        assert.equal(row.simulated, false);
        assert.equal(row.budgetFallback, false);
      }
    }
  }
  assert.equal(free.space().nodes, freeReport.allocated);

  // nodeLimit 1: only the root is resident; every root outcome is rollout-only.
  const tight = startPlanning(model, 'start', { ...demoOptions, nodeLimit: 1 });
  const tightReport = tight.advance(500);
  assert.equal(tight.space().nodes, 1);
  assert.equal(tightReport.allocated, 1);
  const branch = tightReport.actions.find((action) => action.id === 'branch');
  for (const row of branch.outcomes) {
    assert.ok(row.draws > 0);
    assert.equal(row.drawn, true);
    assert.equal(row.resident, false);
    assert.equal(row.expanded, false);
    assert.equal(row.simulated, true);
    assert.equal(row.budgetFallback, true);
    assert.ok(row.fallbackDraws > 0);
  }
  // The audit view exposes the same ledger plus node usage.
  const audit = tight.audit();
  assert.equal(audit.nodes, 1);
  assert.equal(audit.allocated, 1);
  assert.equal(audit.actions.length, 2);
});

test('every recorded actual process replays through replanAfter and matches endpoint/reward/horizon', () => {
  const model = buildDemoModel(equivalentWritings.splitRows);
  const search = startPlanning(model, 'start', demoOptions);
  const report = search.advance(300);
  assert.equal(report.records.length, 300);
  assert.equal(search.records().length, 300);
  assert.equal(search.lastRecord().index, 299);
  assert.equal(report.lastRecord.index, 299);
  assert.equal(report.record, report.lastRecord);
  assert.deepEqual(report.trace, report.lastRecord.path);

  let multiStep = 0;
  for (const record of report.records) {
    const { replay, search: replaySearch } = replanAfter(model, 'start', demoOptions, record.path);
    assert.deepEqual(record.path, record.steps);
    assert.equal(replay.state, record.state, `record ${record.index} endpoint`);
    assert.equal(replay.remaining, record.remaining, `record ${record.index} remaining`);
    assert.equal(replay.remaining, demoOptions.horizon - record.path.length);
    assert.ok(Math.abs(replay.result - record.result) < 1e-10, `record ${record.index} reward`);
    assert.ok(Math.abs(replay.likelihood - record.likelihood) < 1e-15, `record ${record.index} likelihood`);
    // Re-planning from the recorded endpoint always yields a legal search.
    const nextReport = replaySearch.advance(10);
    if (nextReport.recommended !== null) {
      assert.ok(nextReport.actions.some((action) => action.id === nextReport.recommended));
    }
    if (record.path.length > 1) multiStep++;
  }
  assert.ok(multiStep > 0, 'expected multi-step recorded episodes (tree + rollout)');

  // Explicit hand-check of a two-step record against the known model math.
  const twoStep = report.records.find((record) => record.path.length === 2);
  const { replay } = replanAfter(model, 'start', demoOptions, twoStep.path);
  assert.equal(replay.state, 'end');
  assert.equal(replay.remaining, 0);
  assert.equal(replay.result, 0.8 * 5);
});

test('chunked advances produce the same report and records as one advance', () => {
  const model = buildDemoModel(equivalentWritings.original);
  const chunked = startPlanning(model, 'start', demoOptions);
  chunked.advance(112);
  const finalChunked = chunked.advance(188);
  const oneShot = startPlanning(model, 'start', demoOptions);
  const finalOneShot = oneShot.advance(300);
  assert.deepEqual(finalChunked, finalOneShot);
  assert.deepEqual(chunked.records(), oneShot.records());
  assert.deepEqual(chunked.audit(), oneShot.audit());

  // Records are cumulative across calls and keep global indices.
  const mid = startPlanning(model, 'start', demoOptions);
  const first = mid.advance(40);
  assert.equal(first.records.length, 40);
  const second = mid.advance(60);
  assert.equal(second.records.length, 100);
  assert.equal(second.records[40].index, 40);
  assert.equal(second.records[99].index, 99);
});

test('terminal state produces no samples, no records and an empty recommendation', () => {
  const model = buildDemoModel();
  const search = startPlanning(model, 'end', demoOptions);
  const report = search.advance(60);
  assert.equal(report.recommended, null);
  assert.equal(report.visits, 0);
  assert.equal(report.chanceDraws, 0);
  assert.deepEqual(report.records, []);
  assert.equal(search.records().length, 0);
  assert.equal(search.space().nodes, 1);
  assert.equal(exactPolicy(model, 2, 0.8)('end').value, 0);
});

test('negative or oversized advance counts are rejected', () => {
  const search = startPlanning(buildDemoModel(), 'start', demoOptions);
  assert.throws(() => search.advance(-1), RangeError);
  assert.throws(() => search.advance(100001), RangeError);
  assert.throws(() => startPlanning(buildDemoModel(), 'start', { ...demoOptions, nodeLimit: 0 }), RangeError);
});
