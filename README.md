# Contingency Grove

有限时域随机动力学的 UCT 规划。给定实验工序的概率转移和奖励，对同一随机行动的多个结果分开续搜，对照精确 Bellman 计算交付下一步计划。

## 快速运行

在 Node.js 20.20.2 下验证，使用 ESM 和 Node.js 标准库。进入本仓目录即可运行。

```bash
npm run build
npm run demo
```

`npm run demo` 每行输出一条 JSON，包含工作流名和实际结果。合成输入在 `examples/workflows.js`，库入口为 `src/index.js`。

## 输入与运行结果

有限状态、动作、结果序号、概率、奖励、剩余时域、折扣和搜索预算。

| 工作流 | 单项命令 | 结果 |
| --- | --- | --- |
| 精确有限时域规划 | `npm run demo -- bellman` | 视界变化时首选切换且价值手算一致 |
| 机会分支的经验质量 | `npm run demo -- chance` | 访问次数能对账且样本比例接近给定概率 |
| 根级内存上限 | `npm run demo -- budget` | 只驻留一个节点仍获得正确推荐 |
| 分段推进一致性 | `npm run demo -- incremental` | 预算一致时完整根报告相同 |
| 等价结果行写法 | `npm run demo -- equivalence` | 重排/拆行/归一权重下推荐、规范分支访问量与驻留节点一致，预算转模拟也一致 |
| 观测路径重规划 | `npm run demo -- replay` | 得到合法后续行动及可复算路径概率 |
| 指定策略估值 | `npm run demo -- policy` | 最优 2.75，固定动作 1.6 |
| 搜索建议的精确遗憾 | `npm run demo -- regret` | 样例从 1.15 下降为零 |
| 终止状态 | `npm run demo -- terminal` | 零机会抽样与空推荐 |

`npm run build` 校验入口并加载运行依赖图。`npm run demo` 以合成数据调用发布入口，输出可独立复算的结果。`npm test` 运行 `test/` 下的 node:test 套件（含等价性、审计对账、记录回放与分段一致性）。

部署形态为进程内库。项目规格见 [PROJECT_SPEC.md](PROJECT_SPEC.md)。合成演示覆盖公开接口和代表性边界。

## 结果行等价与调度对账

同一行动的结果表只要在**后续状态 + 即时奖励 + 输入权重归一后的数学概率**上相同，就是等价写法：重排原序号、把同一 `(next, reward)` 拆成多行（或改用任意正权）都不会改变搜索轨迹。

- 模型为每个行动冻结一份规范计划 `action.canonical`：按 `(next, reward)` 内容排序分组，组概率为成员归一概率之和；抽样用一条规范扁平 CDF，每次机会抽样仍只消耗一个随机数，并返回**原序号**与规范分支键。
- 树的续搜节点按规范分支键共享：拆出的多个原序号对应同一个驻留节点，不会多占节点；固定种子、策略与推进次数下，等价写法给出相同推荐、相同行动矩、相同规范分支访问量/节点访问量与相同驻留节点数（含 `nodeLimit` 耗尽后全部转 rollout 的过程）。
- 根报告 `report.actions[].outcomes[]` 按**当前原结果表序号**逐行给出 `draws/drawn`、`branch`（共同对应的规范续搜分支）、`resident/expanded`（续搜节点是否驻留）、`simulated/budgetFallback/fallbackDraws`（是否因节点预算耗尽转为模拟）；`report.actions[].branches[]` 给出规范分支的 `ordinals/draws/ordinalDraws/resident/simulated/nodeVisits` 对账视图。句柄另有 `search.audit()`、`search.records()`、`search.lastRecord()`。
- 每次模拟记录一条完整实际工序 `record.path = [{ action, ordinal }]`（含树下降与 rollout 的全部机会步骤），并附 `state/remaining/result/likelihood` 快照；把 `record.path` 交给现有 `replanAfter(model, start, options, path)` 即对上终点、奖励与剩余时域。分多次 `advance` 累积的记录与报告和一次推进到同一进度 `deepEqual`。
