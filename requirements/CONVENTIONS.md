# 包需求约定（Conventions）

本文件是 BOM 包需求目录的**增量约定**。命名、五态与真相源、写作规范（证据锚点、结论复验、大故事分阶段、跨故事 AC 转移、价值待证）沿用 aiao-io/rxdb 的[需求约定](https://github.com/aiao-io/rxdb/blob/bc30421ef23bed54ea596377141a8b91e7f42eb6/requirements/CONVENTIONS.md)（固定提交链接），本仓库不重复定义。应用级约定见 [apps/aiao-bom/requirements/CONVENTIONS.md](../apps/aiao-bom/requirements/CONVENTIONS.md)。

## 文档类型与编号

| 类型           | id                          | 规则                                                                                            | 目录                    |
| -------------- | --------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------- |
| 用户故事 story | `US-507`～`US-525`（随迁）  | 从 aiao-io/rxdb 随 BOM 迁来，保留原编号，不再新增 `US-XXX`                                      | `stories/domain/`       |
| 用户故事 story | `PKG-US-XXX`                | 新故事。按领域分段（见下）；不用 `US-XXX`：那是 rxdb 的平台编号空间，继续用会与 rxdb 新故事撞号 | `stories/<domain>/`     |
| 史诗 epic      | `epic-009-bom-domain-model` | 随迁，保留                                                                                      | `epics/`                |
| 史诗 epic      | `PKG-EPIC-XXX`              | 新史诗，递增，与 `epics/*.md` 文件名一致                                                        | `epics/`                |
| review 记录    | `RV-<uuid>`                 | 全仓（含应用）的新问题都写这里                                                                  | `reviews/<projectKey>/` |

新故事的 `stories/` 领域分段（每段 100 个编号，就近取未占用编号，不重排）：

| 目录        | 内容                                                      | 编号段         |
| ----------- | --------------------------------------------------------- | -------------- |
| `domain/`   | 领域实体、写入协议与约束、解析 / 展开 / 卷算等核心包能力  | PKG-US-001~099 |
| `bindings/` | Angular / React / Vue 绑定的组件、组合式 API 与三框架对称 | PKG-US-101~199 |
| `release/`  | 发布、兼容性、迁移与发布产物（体积、exports、peer 范围）  | PKG-US-201~299 |

故事 frontmatter 的 `capabilities` 写依赖的 AiaoRX 平台能力（`rx:US-XXX`，对照 aiao-io/aiao 的[平台故事镜像索引](external/rx-platform-stories.json)），`dependsOn` 写本目录内的前置故事；平台状态不作为包故事硬依赖的关闭状态。

## 包需求的额外规则

- **公共 API**：四包每个入口的导出（名称、种类、类型签名）由 `pnpm nx run scripts:api-surface`（CI main job）与 [api-baseline/](api-baseline/) 比对，任何差异都让门禁失败。公共 API 的任何变化都要在同一个 PR 里用 `node scripts/audit/api-surface.mjs --update` 更新基线，并评估是否破坏性：删除导出、改变种类一律算破坏性；签名变化（加必填参数、改返回类型、删字段或改字段类型等）门禁拦下，是否破坏性由评审判断。破坏性变化的提交标题带 `!`（四包在 0.x，`nx release` 据此升 minor），并在故事里写明迁移说明。签名里引用的未导出类型只记名字，Vue `.vue` 组件的 props 经 shim 显示为 `any`，这两处靠评审。
- **三框架对称**：绑定能力在 Angular / React / Vue 三个包同时交付、同一 PR 验证；单端缺失不算完成。
- **发布产物**：影响包产物的故事，验收证据包括 `benchmarks:audit-bom-bundle` 体积预算与 `nx release publish --dry-run` 的 tarball 核对（CI main job 的 Release dry run）。

## 工作流

1. 从 [story.template.md](stories/story.template.md) 复制出新 story，选正确领域目录、未占用编号。
2. 完整填写 frontmatter（id / title / status / priority / epic / created / updated / tags / capabilities）、目标、AC 表、范围边界、实现文件。
3. 推进过程中持续更新 `status`、`priority`、`updated`、`References`。
4. 当前承诺的 AC 全部 ✅ 时，在实现 PR 内把 YAML `status` 改成 `Done` 并补 PR 链接，合并即生效；`In Review` 只留给仍有未 ✅ 的 AC、或硬依赖尚未 `Done` 的故事（见 rxdb [状态定义](https://github.com/aiao-io/rxdb/blob/bc30421ef23bed54ea596377141a8b91e7f42eb6/requirements/CONVENTIONS.md#状态定义)）。

## 提交与 PR 关联方式

story ID 是仓库内的需求编号，不是 GitHub issue 编号，**不要**写成 `Closes #PKG-US-001`。提交标题的 type / scope 见 `scripts/commit-convention.mjs`（CI 校验）：

```text
feat(rxdb-plugin-bom): implement ...

Refs: PKG-US-XXX
```

PR 描述的「Related stories or issues」小节列出关联 story。

## 需求门禁

更新需求后运行 `pnpm nx run aiao-bom:requirements-check`（核对范围见 [README](README.md#需求门禁)）与 `pnpm nx run aiao-bom:requirements-test`；通过结构门禁不等于通过真实能力验收。

## 模板位置

| 类型   | 模板                                                     |
| ------ | -------------------------------------------------------- |
| story  | [stories/story.template.md](stories/story.template.md)   |
| epic   | [epics/epic.template.md](epics/epic.template.md)         |
| review | [reviews/review.template.md](reviews/review.template.md) |
