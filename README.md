# Contingency Grove

有限时域随机动力学的 UCT 规划。给定实验工序的概率转移和奖励，对同一随机行动的多个结果分开续搜，对照精确 Bellman 计算交付下一步计划。

## 快速运行

在 Node.js 20.20.2 下验证，使用 ESM 和 Node.js 标准库。进入本仓目录即可运行。

```bash
npm run build
npm run demo
npm test
```

`npm run demo` 每行输出一条 JSON，包含工作流名和实际结果。合成输入在 `examples/workflows.js`（原有 8 个工作流）
与 `examples/evidence-cases.js`（批次证据 6 个工作流），库入口为 `src/index.js`。

## 输入与运行结果

有限状态、动作、结果序号、概率、奖励、剩余时域、折扣和搜索预算。

| 工作流 | 单项命令 | 结果 |
| --- | --- | --- |
| 精确有限时域规划 | `npm run demo -- bellman` | 视界变化时首选切换且价值手算一致 |
| 机会分支的经验质量 | `npm run demo -- chance` | 访问次数能对账且样本比例接近给定概率 |
| 根级内存上限 | `npm run demo -- budget` | 只驻留一个节点仍获得正确推荐 |
| 分段推进一致性 | `npm run demo -- incremental` | 预算一致时完整根报告相同 |
| 观测路径重规划 | `npm run demo -- replay` | 得到合法后续行动及可复算路径概率 |
| 指定策略估值 | `npm run demo -- policy` | 最优 2.75，固定动作 1.6 |
| 搜索建议的精确遗憾 | `npm run demo -- regret` | 样例从 1.15 下降为零 |
| 终止状态 | `npm run demo -- terminal` | 零机会抽样与空推荐 |

## 整批片段条件推断（新增 `src/evidence/`）

工序评估按起点与步骤分批收到“某一步动作”或“原结果序号”片段时，`createBatchEvidence`
用同一个可随机选动作的指定策略对整批起点做精确条件推断：

- 每个起点有固定身份与非负权重（至少一个为正）；按起点与原步骤给出每次纳入证据后的累计相容概率，
  并给出按原权重归一的整批相容概率 `Q = Σwᵢqᵢ/Σwᵢ`。
- 同一步片段合取生效；未记录的动作/结果保留原策略与模型可能性；严格区分指定停机（含起点第零步）、
  自然结束、到期三类结局，同一步多结局按 停机→自然→到期 取类，终止抵达奖励计入折扣回报。
- 按起点与整批给出三类结局的条件时点分布、折扣回报均值/方差；整批份额 `λᵢ ∝ wᵢqᵢ`。
- 不相容起点明确标记；正权起点全部不相容时给出贪心极小矛盾核及片段来源。
- 对数域后验核无拒绝取样，单样本工作量上界 `H·maxActions·maxOutcomes` 与相容概率无关；
  样本按 `{action, ordinal}` 回放并附原策略路径概率（含对数与 BigInt 精确有理串，可核对下溢值）。
- 晚到片段逐条标注旧样本与起点是否仍相容；批次划分/起点顺序不变；
  `locateFirstDeviation` 按起点、步骤与整批参考定位首个超出调用方 `atol/rtol` 的概率偏差。
- 分层 DP 关于观察期长度线性（不枚举路径、不指数增长）；`npm test` 含 17 个对账用例。

```bash
npm test                                  # node:test 全套核对
npm run demo -- evidence                  # 主批：Q=2.0016/7、份额、矩、罕见路径取样
npm run demo -- evidencePolicy            # 手算 6.2984 / 0.00255744 与抽样频率
npm run demo -- evidenceLate              # 晚到片段裁剪旧样本与起点
npm run demo -- evidenceConflict          # 全正权矛盾的最小核与来源
npm run demo -- evidenceInvariance        # 分批/排序不变性与第一偏差定位
npm run demo -- evidenceRare              # 60 步 1e-6 稀有链：下溢概率仍可精确核对
npm run evidence -- examples/evidence-spec.json   # JSON 规格 -> 报告/样本/矛盾诊断
```

完整语义与 API 见 [docs/EVIDENCE_API.md](docs/EVIDENCE_API.md)；合成输入在
`examples/evidence-cases.js` 与 `examples/evidence-spec.json`，测试在 `test/evidence.test.js`。

部署形态为进程内库。项目规格见 [PROJECT_SPEC.md](PROJECT_SPEC.md)。合成演示覆盖公开接口和代表性边界，独立测试套件见 `test/`（`npm test`）。
