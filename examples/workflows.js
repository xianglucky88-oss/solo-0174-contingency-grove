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
