import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDynamics, canonicalPlan, canonicalSignature } from '../src/index.js';
import { demoStates, equivalentWritings } from './fixtures.js';

const close = (actual, expected, tol = 1e-12) => assert.ok(Math.abs(actual - expected) <= tol, `${actual} ~ ${expected}`);

test('canonical plan groups rows by (next state, reward) and normalizes weights', () => {
  const model = createDynamics([{
    id: 's',
    actions: [{
      id: 'a',
      outcomes: [
        { next: 'x', reward: 1, probability: 3 },
        { next: 'x', reward: 1, probability: 1 },
        { next: 'y', reward: -2, probability: 2 },
      ],
    }],
  }, { id: 'x', actions: [] }, { id: 'y', actions: [] }]);
  const action = model.actions('s')[0];
  const plan = action.canonical;
  assert.equal(plan.groups.length, 2);
  // Content order is by next state: x before y, independent of input row order.
  assert.deepEqual(plan.groups.map((g) => g.key), ['x|1', 'y|-2']);
  const x = plan.groups[0];
  close(x.probability, 4 / 6);
  assert.deepEqual(x.ordinals, [0, 1]);
  close(x.members[0].probability, 0.5);
  close(x.members[1].probability, 1 / 6);
  const y = plan.groups[1];
  close(y.probability, 1 / 3);
  assert.deepEqual(y.ordinals, [2]);
  // Every original ordinal appears exactly once in the flat sampling order.
  assert.deepEqual(plan.flat.map((entry) => entry.ordinal).sort((a, b) => a - b), [0, 1, 2]);
  // Frozen table probabilities are the normalized mathematical probabilities.
  close(action.outcomes[0].probability, 0.5);
  close(action.outcomes[2].probability, 1 / 3);
});

test('reordering and splitting yield the same normalized canonical distribution', () => {
  const plans = Object.values(equivalentWritings).map((rows) => {
    const model = createDynamics(demoStates(rows));
    return model.actions('start')[1].canonical; // the 'branch' action
  });
  const [base, ...rest] = plans;
  assert.deepEqual(base.groups.map((g) => g.key), ['boost|0', 'end|-1']);
  for (const plan of rest) {
    assert.deepEqual(plan.groups.map((g) => g.key), base.groups.map((g) => g.key));
    plan.groups.forEach((group, i) => close(group.probability, base.groups[i].probability, 1e-12));
  }
  // The exported signature agrees when fed the normalized frozen rows.
  const sigs = Object.values(equivalentWritings).map((rows) => {
    const model = createDynamics(demoStates(rows));
    return canonicalSignature(model.actions('start')[1].outcomes);
  });
  const [baseSig, ...restSigs] = sigs;
  for (const sig of restSigs) assert.equal(sig, baseSig);
});

test('different probability mass or reward is not equivalent', () => {
  const build = (rows) => createDynamics(demoStates(rows)).actions('start')[1].canonical;
  const base = build(equivalentWritings.original);
  const differentMass = build([
    { next: 'boost', reward: 0, probability: 0.5 },
    { next: 'end', reward: -1, probability: 0.5 },
  ]);
  const differentReward = build([
    { next: 'boost', reward: 1, probability: 0.75 },
    { next: 'end', reward: -1, probability: 0.25 },
  ]);
  assert.notDeepEqual(differentMass.groups.map((g) => g.probability), base.groups.map((g) => g.probability));
  assert.notDeepEqual(differentReward.groups.map((g) => g.key), base.groups.map((g) => g.key));
});

test('bad probability mass is rejected', () => {
  const states = (probability) => [{
    id: 's', actions: [{ id: 'a', outcomes: [{ next: 't', reward: 0, probability }] }],
  }, { id: 't', actions: [] }];
  assert.throws(() => createDynamics(states(0)), RangeError);
  assert.throws(() => createDynamics(states(-0.2)), RangeError);
  assert.throws(() => createDynamics(states(Number.NaN)), RangeError);
  assert.throws(() => createDynamics(states(Number.POSITIVE_INFINITY)), RangeError);
  assert.throws(() => createDynamics([{ id: 's', actions: [{ id: 'a', outcomes: [] }] }]), RangeError);
  assert.throws(() => createDynamics([{ id: 's', actions: [{ id: 'a', outcomes: [{ next: 'missing', reward: 0, probability: 1 }] }] }]), RangeError);
});

test('canonicalPlan is frozen and does not mutate the original table', () => {
  const outcomes = Object.freeze([Object.freeze({ next: 'x', reward: 0, probability: 1 })]);
  const plan = canonicalPlan(outcomes);
  assert.ok(Object.isFrozen(plan));
  assert.ok(Object.isFrozen(plan.groups));
  assert.ok(Object.isFrozen(plan.flat));
  assert.equal(outcomes[0].probability, 1);
});
