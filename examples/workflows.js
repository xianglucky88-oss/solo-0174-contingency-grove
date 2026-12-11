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
  precision() {
    // 大额正负奖励相抵后只剩很小的可表示净收益：两个动作按两位小数公开显示相同，
    // 但输入顺序靠后的动作真实折扣期望更高。精确规划必须按全精度真实值选择，
    // 真实值完全相同才沿用原动作顺序；遗憾值取真实最优与所选首步之差。
    const display2 = (value) => Math.round(value * 100) / 100;
    const base = 1000;
    const model = createDynamics([
      { id: 'proc', actions: [
        { id: 'early', outcomes: [
          { next: 'mid', reward: base, probability: 0.5 },
          { next: 'end', reward: -base + 0.02, probability: 0.5 },
        ] },
        { id: 'late', outcomes: [
          { next: 'mid', reward: base, probability: 0.5 },
          { next: 'end', reward: -base + 0.03, probability: 0.5 },
        ] },
      ] },
      { id: 'mid', actions: [{ id: 'collect', outcomes: [{ next: 'end', reward: 0.1, probability: 1 }] }] },
      { id: 'end', actions: [] },
    ]);
    const exactOne = exactPolicy(model, 1, 1)('proc');
    const [earlyRow, lateRow] = exactOne.actions;
    assert.ok(lateRow.value > earlyRow.value, 'later action must carry the greater true expectation');
    assert.equal(exactOne.id, 'late');
    assert.equal(display2(earlyRow.value), display2(lateRow.value), 'public two-decimal values must tie');
    const search = startPlanning(model, 'proc', { horizon: 1, discount: 1, seed: 51 });
    const plan = search.advance(1);
    assert.equal(plan.recommended, 'early', 'cold UCT follows the original action order');
    const report = actionRegret(plan, exactOne);
    assert.equal(report.optimal, 'late');
    assert.equal(report.chosen, 'early');
    close(report.regret, 0.005, 1e-10);
    assert.ok(report.regret > 0, 'true regret stays representable even when display values tie');
    // 各剩余时域：两层时两个首步都按 mid 的最优续策比较，公共续值在差值中抵消。
    const exactTwo = exactPolicy(model, 2, 0.8);
    assert.equal(exactTwo('proc', 1).id, 'late');
    const two = exactTwo('proc');
    assert.equal(two.id, 'late');
    const gapTwo = two.actions.find((action) => action.id === 'late').value
      - two.actions.find((action) => action.id === 'early').value;
    close(gapTwo, report.regret, 1e-12);
    // 真实值完全相同才沿用原动作顺序。
    const tieModel = createDynamics([
      { id: 's', actions: [
        { id: 'first', outcomes: [{ next: 'z', reward: 2.5, probability: 1 }] },
        { id: 'second', outcomes: [{ next: 'z', reward: 2.5, probability: 1 }] },
      ] },
      { id: 'z', actions: [] },
    ]);
    const tieChoice = exactPolicy(tieModel, 1, 1)('s');
    assert.equal(tieChoice.id, 'first');
    // 旧调用方传入只有显示值的普通结果：仍可计算显示值之差（舍入后为零）。
    const legacy = actionRegret(
      { recommended: 'late' },
      { id: 'early', value: 0.01, actions: [
        { id: 'early', value: 0.01 }, { id: 'late', value: 0.01 }] },
    );
    assert.deepEqual(legacy, { optimal: 'early', chosen: 'late', regret: 0 });
    // 终止工况沿用空动作与零价值语义。
    const terminalModel = createDynamics([{ id: 'end', actions: [] }]);
    const terminalExact = exactPolicy(terminalModel, 2, 0.8)('end');
    const terminalPlan = startPlanning(terminalModel, 'end', { horizon: 2, discount: 0.8, seed: 1 }).advance(5);
    assert.equal(terminalPlan.recommended, null);
    assert.equal(terminalExact.value, 0);
    const terminalRegret = actionRegret(terminalPlan, terminalExact);
    assert.deepEqual(terminalRegret, { optimal: null, chosen: null, regret: null });
    return {
      scenario: 'cancellation-display-tie',
      trueValues: { early: earlyRow.value, late: lateRow.value },
      displayed: { early: display2(earlyRow.value), late: display2(lateRow.value) },
      exactChoice: exactOne.id,
      searchChoice: plan.recommended,
      regret: report.regret,
      horizonTwoGap: gapTwo,
      tieOrder: tieChoice.id,
      legacyDisplayRegret: legacy.regret,
      terminalRegret,
    };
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
