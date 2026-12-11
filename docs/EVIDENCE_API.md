# 批次片段条件推断（Evidence Batch Inference）

`src/evidence/` 在既有有限时域概率动力学之上，实现题目要求的整批起点条件推断。
所有模块仅使用 Node.js 标准库与 ESM；公开入口从 `src/index.js` 导出。

## 时间与终止语义

- 步骤 `t` 表示已执行的动作数；起点状态位于 `t = 0`。
- 每个决策时刻先按优先级判定到达结局：
  1. **指定停机 `stop`**：状态在 `stopStates` 集合中（即使该状态仍列有动作）；
  2. **自然结束 `natural`**：该状态没有合法动作（`actions: []`）；
  3. **到期 `expire`**：`t >= horizon`。
  同一步出现多个结局时严格按上述顺序取一类。起点即指定停机时结局为 `{kind:'stop', time:0}`（第零步）。
- 步骤 `t` 的动作 `a_t` 由**同一个指定策略** `π(a | s_t, t)` 随机选择，结果序号 `o_t` 按模型概率抽取；
  该边奖励 `r_t` 以 `γ^t r_t` 计入回报。终止步抵达边的奖励同样计入（最后一条边属于求和范围）。
- 记录在步骤 `k` 的动作/序号片段要求工序真正执行到第 `k` 个动作（终止时刻 `T > k`）。
  自然结束或第零步停机之后不存在动作位置；回放与推断都会拒绝/判不相容。

## 片段与批次

片段形状（二选一事实，可带 `id` 与 `source`）：

```js
{ id?: 'f1', start: 'alpha', step: 0, action: 'go',   source: 'field-team-1' }
{ id?: 'f2', start: 'alpha', step: 0, ordinal: 1,     source: 'field-team-1' }
```

- `addFragments([...])` 一次纳入一个批次；同一 `(start, step)` 的全部片段分组为一个合取约束，
  组内重复但冲突的断言直接使该起点不相容。
- 未记录的动作/结果不施加约束，保留策略与模型的原始可能性。
- 分批方式、同一步片段是否同批、起点排列顺序都不改变最终相容状态与事件归属（仅账本中间行不同）。

## 策略规格 `createSpecifiedPolicy(spec)`

- 函数：`(state, step, actionIds, ctx) => ({ actionId: p })` 或与 `actionIds` 对齐的概率数组；
- `{ mode: 'uniform' }`：合法动作均匀；
- `{ mode: 'table', table }`：`{ [state]: { [step]: { [action]: p }, '*': {...} } }`，
  状态条目也可直接是 `{ action: p }`；缺省条目回退均匀；
- `{ mode: 'deterministic', table }`：退化分布（字符串或 `{action}`/按步表）；
- 已带 `mass(state, step, actions, ctx)` 的对象原样使用。概率必须非负有限且和为 1（容差 1e-9）。

## 主 API

```js
import { createBatchEvidence, runEvidenceBatch, locateFirstDeviation,
         replayEvidencePath, compareShape } from './src/index.js';

const session = createBatchEvidence(modelInput, policy, starts, {
  horizon: 3,                 // 0..100000
  discount: 0.9,              // [0,1]
  seed: 11,                   // 取样 RNG 种子
  stopStates: ['STOP', 'HALT'],
  tolerances: { atol: 1e-10, rtol: 1e-10 },
});
// modelInput: createDynamics 的原始状态数组，或 createDynamics()/createEvidenceModel() 结果
// starts: [{ id: 'alpha', state: 'A', weight: 2 }, ...]，id 固定唯一，weight 非负，至少一个为正

const add = session.addFragments(fragments);
// add.ledger 新增账本行：seq、added（含 id/source）、每个起点的累计 q、整批 Q
// add.late.samples / add.late.starts：晚到片段对旧样本与起点的相容判定

const report = session.report();
const sample = session.sample({ startId: 'alpha', count: 200, seed: 7 }); // 单起点条件取样
const batchSamples = session.sample({ batch: true, count: 1000, seed: 8 }); // 按 λ_i 抽起点
session.samples({ startId, compatibleOnly: true });
session.verifySample(sample);                 // 重新回放核对
session.contradiction();                      // 极小矛盾核 + 来源
session.checkReference(expectedShape, { atol, rtol });
session.firstDeviation(referenceReport, { atol, rtol });
```

一次性入口：

```js
runEvidenceBatch({ model, policy, starts, horizon, discount, stopStates,
                   fragments, sample: { startId, count } });
// => { session, report, addResult, samples }
```

JSON 机器接口：

```bash
npm run evidence -- examples/evidence-spec.json
node examples/evidence-cli.js spec.json   # 同一件事，stdout 输出 { report, samples, batchSamples, contradiction }
```

## 报告要点

- `report.batch.compatibilityProbability = Q = Σ_i w_i q_i / Σ_i w_i`
  （按原权重归一的整批相容概率；另给 `logCompatibility` 防下溢）。
- `report.batch.shares[i] = λ_i = w_i q_i / Σ_j w_j q_j`：整批条件结果中每个起点的份额，
  同时由原权重与相容概率决定；零权或不相容起点份额为 0。
- 每个起点 `report.starts[i]`：
  - `compatible`、`compatibilityProbability`（可能因下溢为 0）、`logCompatibility`、`log10Compatibility`；
  - `stepTrace`：按原步骤升序，纳入到该步组为止的累计相容概率与片段引用；
  - `endings.{stop,natural,expire}.vector[t]`：条件联合时点概率 `P(kind, T=t | E, start_i)`（长度 H+1），
    `mass` 为三类边际，`byTime` 为非零单元，`conditionalTime` 为类内时点分布；
  - `return.{mean, variance, secondMoment, stddev}`：折扣回报的条件均值/方差（总体方差）；
  - 不相容时 `incompatibleReason` 与 `conflictCore`（包含极小片段核及来源）。
- 整批 `report.batch.endings` 与 `report.batch.return` 是按 `λ_i` 的混合
  （方差使用全方差律：`Var_B = Σ λ_i(σ_i² + μ_i²) − μ_B²`）。
- `session.contradiction()`：当且仅当所有**正权**起点均不相容时 `batchContradiction=true`，
  返回每个正权起点的贪心删除极小核、去重片段清单与 `sources`。零权起点仍出现在起点报告与核中，
  但不触发整批矛盾条件。

## 条件取样与回放

- 引擎用对数域反向消息 `B[t][s]` 计算精确后验核
  `P(a,o|prefix,E) ∝ π(a|s,t) p(o|a) E_t(a,o) · C(t+1,s')`，
  以 log-sum-exp 稳定归一、逆 CDF 抽样；**不做拒绝采样**，因此即使 `q` 极小也能取到完整工序。
- 编译消息为每起点每证据版本一次，复杂度 `O(H·S·A·O)`；
  单样本工作量上界为 `H · maxActions · maxOutcomes`（记录在 `sample.workBoundPerSample` 与 `samplingWork`），与相容概率无关。
- 每个样本含最小回放记录 `path: [{action, ordinal}, ...]`、逐步 `trace`、`termination`、`return`，
  以及原策略下路径概率 `priorPathProbability = { probability, log, log10, exact: { numerator, denominator, decimal } }`。
  `probability` 可能因连乘下溢为 `0`，此时 `log` 与基于 IEEE-754 精确有理的 BigInt 串仍可核对。
- `replayEvidencePath(model, policy, start, H, γ, path)` 可独立重放并复算全部字段；
  未知动作/序号、超 horizon、终止后继续动作均抛 `RangeError`。

## 一致性与容差

- `locateFirstDeviation(reference, candidate, {atol, rtol})` 按固定 canonical 顺序遍历
  整批 Q → 整批结局时点/回报 → 各起点（按参考报告顺序、按 id 匹配）的 q、步骤累计、三类时点向量、矩，
  返回首个 `|a−e| > atol + rtol·|e|` 的单元：`{ ok:false, level:'batch'|'start'|'step', startId, step, time, kind, key, reference, actual, absDiff, relDiff }`。
- `compareShape(actual, expectedShape, {atol, rtol})` 按调用方容差核对任意期望形状，返回全部不匹配路径。
- 精确评估为分层 DP，固定每步 `S/A/O` 规模时关于观察期 `H` 为线性工作量，不枚举路径；
  `enumerateStart` 是仅用于小模型交叉验证的指数枚举 oracle。

## 验证

```bash
npm run build        # 语法 + 入口依赖图加载
npm test             # node:test，17 个用例（手算值、枚举对账、抽样分布、晚到、不变性、矛盾核、线性工作量、CLI）
npm run demo         # 14 个工作流，含 evidence / evidencePolicy / evidenceLate /
                     # evidenceConflict / evidenceInvariance / evidenceRare
```

合成参考场景（`examples/evidence-cases.js`、`examples/evidence-spec.json`）的手算锚点：

- 仅约束 alpha 第 0 步 `go`：`q=0.8`；`P(stop,T=2)=0.999`、`P(natural,T=2)=0.001`；
  `E[G]=6.2984`，`Var(G)=0.00255744`（γ=0.9）。
- 同一步 `go`+序号 1 与第 1 步 `collect`+序号 0：`q=8e-4`，唯一路径 natural@2，`G=2+0.9·3=4.7`，方差 0。
- 五起点批（权重 2/1/0/3/1）含 delta 坏序号：
  `Q=(2·8e-4+1+1)/7=0.2859428571…`；
  `λ_alpha=0.0016/2.0016`，`λ_beta=λ_iota=1/2.0016`；
  批均值 `(0.0016·4.7+2.71)/2.0016=1.3576738609…`。
