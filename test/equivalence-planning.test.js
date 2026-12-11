import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startPlanning } from '../src/index.js';
import {
  demoOptions, buildDemoModel, equivalentWritings, equivalenceLedger, recordClassSequences,
} from './fixtures.js';

function runWriting(name, count, extra = {}) {
  const model = buildDemoModel(equivalentWritings[name]);
  const options = { ...demoOptions, ...extra };
  const search = startPlanning(model, 'start', options);
  const report = search.advance(count);
  return { name, model, options, search, report, space: search.space() };
}

test('equivalent outcome writings give identical recommendation and canonical ledgers', () => {
  for (const count of [1, 7, 50, 300]) {
    const runs = Object.keys(equivalentWritings).map((name) => runWriting(name, count));
    const base = runs[0];
    for (const run of runs) {
      assert.equal(run.report.recommended, base.report.recommended, `count=${count} writing=${run.name} recommendation`);
      assert.deepEqual(equivalenceLedger(run.report), equivalenceLedger(base.report), `count=${count} writing=${run.name} ledger`);
      assert.equal(run.report.allocated, base.report.allocated, `count=${count} writing=${run.name} allocated nodes`);
      assert.equal(run.space.nodes, base.space.nodes, `count=${count} writing=${run.name} resident nodes`);
      assert.equal(run.report.chanceDraws, base.report.chanceDraws, `count=${count} writing=${run.name} chance draws`);
      assert.equal(run.report.visits, base.report.visits, `count=${count} writing=${run.name} root visits`);
    }
  }
});

test('equivalence holds when the node budget is exhausted and search turns to rollout', () => {
  for (const nodeLimit of [1, 2, 3, 4]) {
    const runs = Object.keys(equivalentWritings).map((name) => runWriting(name, 300, { nodeLimit }));
    const base = runs[0];
    for (const run of runs) {
      assert.equal(run.report.recommended, base.report.recommended, `limit=${nodeLimit} ${run.name} recommendation`);
      assert.deepEqual(equivalenceLedger(run.report), equivalenceLedger(base.report), `limit=${nodeLimit} ${run.name} ledger`);
      assert.equal(run.report.allocated, base.report.allocated, `limit=${nodeLimit} ${run.name} allocated`);
      assert.equal(run.space.nodes, base.space.nodes, `limit=${nodeLimit} ${run.name} space`);
      // The hard cap is respected and root-only residency is exact at limit 1.
      assert.ok(run.space.nodes <= nodeLimit);
      if (nodeLimit === 1) {
        assert.equal(run.space.nodes, 1);
        for (const action of run.report.actions) {
          for (const outcome of action.outcomes) assert.equal(outcome.resident, false);
        }
      }
    }
    // At limit 3 the allocation order (root, hold's terminal child, then the
    // first canonical branch) leaves the boost branch resident while the end
    // branch is served entirely by budget-forced simulation.
    if (nodeLimit === 3) {
      const branch = base.report.actions.find((action) => action.id === 'branch');
      const [boost, end] = branch.branches;
      assert.equal(boost.resident, true);
      assert.equal(end.resident, false);
      assert.equal(end.simulated, true);
      assert.ok(end.fallbackDraws > 0);
    }
  }
});

test('equivalence holds under greedy rollout and a different exploration constant', () => {
  for (const extra of [{ rollout: 'greedy' }, { exploration: 0.2 }, { rollout: 'greedy', nodeLimit: 5 }]) {
    const runs = Object.keys(equivalentWritings).map((name) => runWriting(name, 250, extra));
    const base = runs[0];
    for (const run of runs) {
      assert.equal(run.report.recommended, base.report.recommended, JSON.stringify(extra));
      assert.deepEqual(equivalenceLedger(run.report), equivalenceLedger(base.report), JSON.stringify(extra));
      assert.equal(run.space.nodes, base.space.nodes, JSON.stringify(extra));
    }
  }
});

test('recorded canonical process sequences are identical across equivalent writings', () => {
  const runs = Object.keys(equivalentWritings).map((name) => runWriting(name, 120));
  const baseSequences = recordClassSequences(runs[0].model, 'start', runs[0].report.records);
  for (const run of runs.slice(1)) {
    const sequences = recordClassSequences(run.model, 'start', run.report.records);
    assert.deepEqual(sequences, baseSequences, `canonical record sequence for ${run.name}`);
  }
});

test('splitting rows does not create extra continuation nodes', () => {
  const whole = runWriting('original', 300);
  const split = runWriting('splitRows', 300);
  assert.equal(split.space.nodes, whole.space.nodes);
  assert.equal(split.report.allocated, whole.report.allocated);
  // The split table has three original rows but only two canonical branches.
  const splitBranch = split.report.actions.find((action) => action.id === 'branch');
  assert.equal(splitBranch.outcomes.length, 3);
  assert.equal(splitBranch.branches.length, 2);
  const wholeBranch = whole.report.actions.find((action) => action.id === 'branch');
  assert.equal(wholeBranch.outcomes.length, 2);
  assert.equal(wholeBranch.branches.length, 2);
});
