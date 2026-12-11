import assert from 'node:assert/strict';

function close(value, expected, tolerance = 1e-8) {
  assert.ok(Math.abs(value - expected) <= tolerance, `Expected ${value} within ${tolerance} of ${expected}`);
}

import { createDynamics, startPlanning, replanAfter, exactPolicy, evaluatePolicy, actionRegret } from '../src/index.js';

const inputs = [
  { id: 'start', actions: [
    { id: 'hold', outcomes: [{ next: 'end', reward: 1.6, probability: 1 }] },
    { id: 'branch', outcomes: [{ next: 'boost', reward: 0, probability: 0.75 }, { next: 'end', reward: -1, probability: 0.25 }] },
  ] },
  { id: 'boost', actions: [{ id: 'collect', outcomes: [{ next: 'end', reward: 5, probability: 1 }] }] },
  { id: 'end', actions: [] },
];
const model = createDynamics(inputs);
const options = { horizon: 2, discount: 0.8, seed: 51 };
const exact = () => exactPolicy(model, 2, 0.8);
const workflows = {
  bellman() {
    const solve = exact();
    assert.equal(solve('start', 1).id, 'hold');
    const result = solve('start');
    assert.equal(result.id, 'branch');
    close(result.value, 2.75);
    return result;
  },
  chance() {
    const search = startPlanning(model, 'start', options);
    const result = search.advance(6000);
    const branch = result.actions.find(({ id }) => id === 'branch');
    assert.equal(result.recommended, 'branch');
    assert.equal(branch.outcomes.reduce((sum, row) => sum + row.draws, 0), branch.visits);
    close(branch.outcomes[0].draws / branch.visits, 0.75, 0.035);
    return branch;
  },
  budget() {
    const search = startPlanning(model, 'start', { ...options, nodeLimit: 1 });
    const result = search.advance(6000);
    assert.equal(search.space().nodes, 1);
    assert.equal(result.allocated, 1);
    assert.equal(result.recommended, 'branch');
    assert.ok(result.actions.every((row) => row.outcomes.every(({ expanded }) => !expanded)));
    return { allocated: result.allocated, visits: result.visits, recommended: result.recommended };
  },
  incremental() {
    const search = startPlanning(model, 'start', options);
    search.advance(112);
    const result = search.advance(188);
    assert.deepEqual(result, startPlanning(model, 'start', options).advance(300));
    assert.throws(() => search.advance(-1), RangeError);
    return result;
  },
  equivalence() {
    // Same mathematical branch distribution written four ways: baseline order,
    // reversed rows, one continuation split into two rows, and raw weights that
    // are not unit-sum (normalized by the model).
    const writings = {
      original: [
        { next: 'boost', reward: 0, probability: 0.75 },
        { next: 'end', reward: -1, probability: 0.25 },
      ],
      reordered: [
        { next: 'end', reward: -1, probability: 0.25 },
        { next: 'boost', reward: 0, probability: 0.75 },
      ],
      split: [
        { next: 'boost', reward: 0, probability: 0.3 },
        { next: 'boost', reward: 0, probability: 0.45 },
        { next: 'end', reward: -1, probability: 0.25 },
      ],
      weighted: [
        { next: 'boost', reward: 0, probability: 3 },
        { next: 'boost', reward: 0, probability: 4.5 },
        { next: 'end', reward: -1, probability: 2.5 },
      ],
    };
    const build = (rows) => createDynamics([
      { id: 'start', actions: [
        { id: 'hold', outcomes: [{ next: 'end', reward: 1.6, probability: 1 }] },
        { id: 'branch', outcomes: rows },
      ] },
      { id: 'boost', actions: [{ id: 'collect', outcomes: [{ next: 'end', reward: 5, probability: 1 }] }] },
      { id: 'end', actions: [] },
    ]);
    const ledger = (report) => report.actions.map((action) => ({
      id: action.id,
      visits: action.visits,
      branches: action.branches.map((branch) => [
        branch.key, branch.draws, branch.resident, branch.simulated, branch.fallbackDraws,
      ]),
    }));
    const run = (rows, extra = {}) => {
      const model = build(rows);
      const search = startPlanning(model, 'start', { ...options, ...extra });
      const report = search.advance(300);
      return { model, search, report, summary: {
        recommended: report.recommended,
        ledger: ledger(report),
        allocated: report.allocated,
        nodes: search.space().nodes,
        chanceDraws: report.chanceDraws,
      } };
    };

    const runs = Object.fromEntries(Object.entries(writings).map(([name, rows]) => [name, run(rows)]));
    const base = runs.original.summary;
    for (const [name, entry] of Object.entries(runs)) {
      assert.equal(entry.summary.recommended, base.recommended, `${name}: recommendation`);
      assert.deepEqual(entry.summary.ledger, base.ledger, `${name}: canonical branch ledger`);
      assert.equal(entry.summary.allocated, base.allocated, `${name}: allocated nodes`);
      assert.equal(entry.summary.nodes, base.nodes, `${name}: resident nodes`);
      assert.equal(entry.summary.chanceDraws, base.chanceDraws, `${name}: chance draws`);
    }

    // Budget exhaustion -> rollout must stay equivalent across writings too.
    const budgetRuns = Object.fromEntries(Object.entries(writings).map(([name, rows]) => [name, run(rows, { nodeLimit: 3 })]));
    const budgetBase = budgetRuns.original.summary;
    for (const [name, entry] of Object.entries(budgetRuns)) {
      assert.deepEqual(entry.summary.ledger, budgetBase.ledger, `budget ${name}`);
      assert.equal(entry.summary.nodes, budgetBase.nodes, `budget ${name} nodes`);
    }
    const tight = run(writings.split, { nodeLimit: 1 });
    assert.equal(tight.search.space().nodes, 1);
    assert.ok(tight.report.actions.find((a) => a.id === 'branch').outcomes.every((row) => !row.resident && row.simulated));

    // The current original table still samples each original ordinal by its
    // own normalized probability; split ordinals share one continuation branch.
    const statsModel = build(writings.split);
    const statsSearch = startPlanning(statsModel, 'start', { ...options, seed: 11 });
    const stats = statsSearch.advance(12000);
    const branch = stats.actions.find((a) => a.id === 'branch');
    const total = branch.outcomes.reduce((sum, row) => sum + row.draws, 0);
    const frequencies = branch.outcomes.map((row) => Number((row.draws / total).toFixed(4)));
    close(frequencies[0], 0.3, 0.02);
    close(frequencies[1], 0.45, 0.02);
    close(frequencies[2], 0.25, 0.02);
    assert.equal(branch.outcomes[0].branch, branch.outcomes[1].branch);

    // A recorded actual process replays through the existing ordinal entry and
    // matches endpoint, reward and remaining horizon.
    const recorded = runs.split.search.records().find((record) => record.path.length === 2) ?? runs.split.search.lastRecord();
    const { replay } = replanAfter(runs.split.model, 'start', options, recorded.path);
    assert.equal(replay.state, recorded.state);
    assert.equal(replay.remaining, recorded.remaining);
    close(replay.result, recorded.result, 1e-10);
    assert.ok(runs.split.search.records().every((record) => {
      const again = replanAfter(runs.split.model, 'start', options, record.path).replay;
      return again.state === record.state && again.remaining === record.remaining;
    }));

    // Chunked advancement keeps the same records and recommendation as one shot.
    const chunked = startPlanning(build(writings.split), 'start', options);
    chunked.advance(112);
    const chunkedReport = chunked.advance(188);
    const oneShotReport = startPlanning(build(writings.split), 'start', options).advance(300);
    assert.deepEqual(chunkedReport, oneShotReport);

    return {
      writings: Object.keys(writings),
      recommended: base.recommended,
      canonicalBranches: base.ledger[1].branches.map((row) => ({ key: row[0], draws: row[1], resident: row[2], budgetSimulated: row[3] })),
      residentNodes: base.nodes,
      budgetLimit3: budgetBase.ledger[1].branches.map((row) => ({ key: row[0], resident: row[2], budgetSimulated: row[3], fallbackDraws: row[4] })),
      splitOrdinalFrequencies: frequencies,
      sharedBranch: branch.outcomes[0].branch,
      recordedReplay: replay,
      chunkConsistent: true,
    };
  },
  replay() {
    const { replay, search } = replanAfter(model, 'start', options, [{ action: 'branch', ordinal: 0 }]);
    assert.deepEqual(replay, { state: 'boost', remaining: 1, result: 0, likelihood: 0.75 });
    assert.equal(search.advance(30).recommended, 'collect');
    assert.throws(() => replanAfter(model, 'start', options, [{ action: 'branch', ordinal: 2 }]), RangeError);
    return replay;
  },
  policy() {
    const solve = exact();
    const optimal = evaluatePolicy(model, 'start', 2, (state, depth) => solve(state, depth).id, 0.8);
    const hold = evaluatePolicy(model, 'start', 2, () => 'hold', 0.8);
    close(optimal, 2.75);
    close(hold, 1.6);
    assert.throws(() => evaluatePolicy(model, 'start', 2, () => 'unknown', 0.8), RangeError);
    return { optimal, hold };
  },
  regret() {
    const search = startPlanning(model, 'start', options);
    const first = actionRegret(search.advance(1), exact()('start'));
    const late = actionRegret(search.advance(4500), exact()('start'));
    close(first.regret, 1.15);
    close(late.regret, 0);
    return { first, late };
  },
  terminal() {
    const search = startPlanning(model, 'end', options);
    assert.equal(search.advance(60).recommended, null);
    assert.equal(search.report().chanceDraws, 0);
    assert.equal(exact()('end').value, 0);
    assert.throws(() => createDynamics([{ id: 'start', actions: inputs[0].actions }]), RangeError);
    return search.report();
  },
};

const selected = process.argv[2] ?? 'all';
const names = selected === 'all' ? Object.keys(workflows) : [selected];
for (const name of names) {
  if (!Object.hasOwn(workflows, name)) throw new Error(`Unknown workflow: ${name}`);
  console.log(JSON.stringify({ workflow: name, result: workflows[name]() }));
}
