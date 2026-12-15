---
id: PKG-US-XXX
title: [简短标题]
status: Backlog
priority: Medium
epic: PKG-EPIC-XXX # 填写 requirements/epics/*.md 中已存在的 id（含随迁的 epic-009-bom-domain-model）
created: 2026-12-15
updated: 2026-12-15
tags: []
dependsOn: [] # 本目录内的前置故事（PKG-US-XXX 或随迁的 US-5XX）
capabilities: [] # 依赖的 rxdb 平台能力，形如 rxdb:US-030（对照 external/rxdb-platform-stories.json）
# 仅登记已明确移出当前承诺范围的候选数字 AC：
# candidate_acs: [5]
# 仅当本 story 承接来自其他 story 的延期 AC 时使用：
# inherited_acs:
#   - from: PKG-US-XXX
#     ac: N
#     note: AC 推迟到本故事
---

<!--
INVEST 检查清单:
- [ ] Independent (独立): 可以独立开发吗？
- [ ] Negotiable (可协商): 细节可以讨论吗？
- [ ] Valuable (有价值): 对包的使用者有价值吗？
- [ ] Estimable (可估算): 可以估算工作量吗？
- [ ] Small (小): 可以在一个迭代内完成吗？
- [ ] Testable (可测试): 有清晰的验收标准吗？
-->

# 用户故事：[标题]

## 作为/我想要/以便

**作为** [包的使用者角色，例如在 Angular 应用里接入 BOM 的开发者]
**我想要** [行为或 API]
**以便** [价值/收益]

## 范围边界

### In Scope

- [本故事必须覆盖的能力；绑定能力写明 Angular / React / Vue 三端]

### Out of Scope

- [明确不在本故事范围内的能力，避免膨胀]
- [候选后续阶段及解锁条件；若存在，写明不参与当前范围关闭，不将未验收 AC 标绿]

## 验收标准

编号是故事内唯一的正整数、跨阶段连续。涉及两个存储后端的能力，AC 写明 wa-sqlite 与 PGlite（必要时真实 PostgreSQL）都要验证。

| #   | 前置条件   | 操作       | 预期结果   | 状态 |
| --- | ---------- | ---------- | ---------- | ---- |
| 1   | [前置条件] | [触发动作] | [预期结果] | ⬜   |
| 2   | [前置条件] | [触发动作] | [预期结果] | ⬜   |
| 3   | [前置条件] | [触发动作] | [预期结果] | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：[按 AC 编号列出测试文件、复验命令、PR 或 CI 链接；验证层级须与 AC 一致，缺失证据保留待验证状态。不写日期与用例条数——带日期的运行记录放证据辅助文件或 PR 描述]

## 公共 API 与兼容性

[新增 / 变化的公共导出；是否更新 requirements/api-baseline/；是否破坏性改动（提交标题带 !）]

## 技术笔记

[实现细节、架构约束、关键类/函数、代码量估算]

## 实现文件

- `packages/rxdb-plugin-bom/src/xxx/` — [描述对应模块]
- `packages/rxdb-plugin-bom-{angular,react,vue}/src/` — [绑定改动，三端对称]

## References

- [PR 链接]
- [Issue 链接]
- [外部文档链接]

---

> 写作规范（证据锚点 / 结论复验 / 大故事分阶段 / 价值待证）、命名与状态约定见
> [CONVENTIONS.md](../CONVENTIONS.md)。新建 story 时先读一遍，然后删除本提示。
