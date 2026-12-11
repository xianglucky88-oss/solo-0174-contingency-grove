import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createDynamics, startPlanning, replanAfter, exactPolicy, evaluatePolicy, actionRegret,
} from '../src/index.js';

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
const close = (actual, expected, tol = 1e-8) => assert.ok(Math.abs(actual - expected) <= tol, `${actual} !~ ${expected}`);

test('exact Bellman switches preference with horizon and matches hand value 2.75', () => {
  const solve = exactPolicy(model, 2, 0.8);
  assert.equal(solve('start', 1).id, 'hold');
  const result = solve('start');
  assert.equal(result.id, 'branch');
  close(result.value, 2.75);
  assert.throws(() => solve('unknown'), RangeError);
});

test('chance workflow ledgers reconcile and proportions track probabilities', () => {
  const search = startPlanning(model, 'start', options);
  const result = search.advance(6000);
  const branch = result.actions.find(({ id }) => id === 'branch');
  assert.equal(result.recommended, 'branch');
  assert.equal(branch.outcomes.reduce((sum, row) => sum + row.draws, 0), branch.visits);
  close(branch.outcomes[0].draws / branch.visits, 0.75, 0.035);
});

test('node limit one keeps a single resident node and the correct recommendation', () => {
  const search = startPlanning(model, 'start', { ...options, nodeLimit: 1 });
  const result = search.advance(6000);
  assert.equal(search.space().nodes, 1);
  assert.equal(result.allocated, 1);
  assert.equal(result.recommended, 'branch');
  assert.ok(result.actions.every((row) => row.outcomes.every(({ expanded }) => !expanded)));
});

test('incremental advances match one-shot advance exactly', () => {
  const search = startPlanning(model, 'start', options);
  search.advance(112);
  const result = search.advance(188);
  assert.deepEqual(result, startPlanning(model, 'start', options).advance(300));
  assert.throws(() => search.advance(-1), RangeError);
});

test('replanAfter tracks original ordinals and rejects unknown ordinals', () => {
  const { replay, search } = replanAfter(model, 'start', options, [{ action: 'branch', ordinal: 0 }]);
  assert.deepEqual(replay, { state: 'boost', remaining: 1, result: 0, likelihood: 0.75 });
  assert.equal(search.advance(30).recommended, 'collect');
  assert.throws(() => replanAfter(model, 'start', options, [{ action: 'branch', ordinal: 2 }]), RangeError);
  assert.throws(() => replanAfter(model, 'start', options, [{ action: 'missing', ordinal: 0 }]), RangeError);
});

test('policy evaluation gives optimal 2.75 and fixed hold 1.6', () => {
  const solve = exactPolicy(model, 2, 0.8);
  const optimal = evaluatePolicy(model, 'start', 2, (state, depth) => solve(state, depth).id, 0.8);
  const hold = evaluatePolicy(model, 'start', 2, () => 'hold', 0.8);
  close(optimal, 2.75);
  close(hold, 1.6);
  assert.throws(() => evaluatePolicy(model, 'start', 2, () => 'unknown', 0.8), RangeError);
});

test('regret sample falls from 1.15 to zero', () => {
  const search = startPlanning(model, 'start', options);
  const first = actionRegret(search.advance(1), exactPolicy(model, 2, 0.8)('start'));
  const late = actionRegret(search.advance(4500), exactPolicy(model, 2, 0.8)('start'));
  close(first.regret, 1.15);
  close(late.regret, 0);
  assert.throws(() => actionRegret({ recommended: 'nope' }, exactPolicy(model, 2, 0.8)('start')), RangeError);
});

test('terminal state cross-validates zero value and dangling references are rejected', () => {
  const search = startPlanning(model, 'end', options);
  assert.equal(search.advance(60).recommended, null);
  assert.equal(search.report().chanceDraws, 0);
  assert.equal(exactPolicy(model, 2, 0.8)('end').value, 0);
  assert.throws(() => createDynamics([{ id: 'start', actions: inputs[0].actions }]), RangeError);
});
