# Aiao BOM 状态总览

状态只从 story YAML 派生；应用需求不进入平台计数。结构工作台与 BOM 专项页已并入统一外壳导航（`/bom` 概览，`/domain` 重定向到 `/bom`）。工作台实现已随 [PR #129](https://github.com/aiao-io/rxdb/pull/129) 合入。六条实现故事已完成，真实样本试用仍在 Backlog。

## 状态汇总

| 状态           | 数量 |
| -------------- | ---- |
| ✅ Done        | 6    |
| 🚧 In Progress | 0    |
| 👀 In Review   | 0    |
| 📝 Backlog     | 1    |
| 🚫 Blocked     | 0    |
| **合计**       | 7    |

## 当前工作

- 独立目录与需求治理、现有业务分析、连续工作、改版核对和数据闭环均纳入应用独立验收。
- `BOM-US-002` 已发布 Cloudflare 静态应用，公网验收见[分层验收台账](verification-report.md)；深链接、SQLite 隔离、样本重开及计算均有真实部署证据。
- `BOM-US-202` 还缺授权脱敏样本、具体核对问题、人工基线与工程师独立操作记录，见[试用记录](plans/real-sample-pilot-verification.md)。

## 故事索引

- ✅ [BOM-US-001 独立应用目录、需求与工程门禁](stories/platform/BOM-US-001-application-workspace.md)
- ✅ [BOM-US-002 Cloudflare 静态发布与公网验收](stories/platform/BOM-US-002-cloudflare-deployment.md)
- ✅ [BOM-US-101 结构、数量、成本与变更分析](stories/analysis/BOM-US-101-structure-cost-analysis.md)
- ✅ [BOM-US-102 连续工作条件、结果快照与窄屏操作](stories/analysis/BOM-US-102-continuous-workflow.md)
- ✅ [BOM-US-201 生产改版核对与人工交接摘要](stories/production/BOM-US-201-change-review.md)
- ⬜ [BOM-US-202 真实生产样本的业务试用验收](stories/production/BOM-US-202-real-sample-pilot.md)
- ✅ [BOM-US-301 导入草稿恢复、导出与实例追溯](stories/data/BOM-US-301-data-instance-workflow.md)
