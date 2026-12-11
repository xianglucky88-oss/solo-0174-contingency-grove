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
| 观测路径重规划 | `npm run demo -- replay` | 得到合法后续行动及可复算路径概率 |
| 指定策略估值 | `npm run demo -- policy` | 最优 2.75，固定动作 1.6 |
| 搜索建议的精确遗憾 | `npm run demo -- regret` | 样例从 1.15 下降为零 |
| 精度抵消与显示同值 | `npm run demo -- precision` | 真实值更高的靠后动作中选，显示舍入同值时遗憾仍可表示 |
| 终止状态 | `npm run demo -- terminal` | 零机会抽样与空推荐 |

部署形态为进程内库。项目规格见 [PROJECT_SPEC.md](PROJECT_SPEC.md)。合成演示覆盖公开接口和代表性边界，独立测试套件后续建设。
