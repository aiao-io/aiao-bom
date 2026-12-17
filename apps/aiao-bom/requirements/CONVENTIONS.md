# 应用级约定（Conventions）

本文件是应用需求目录的**增量约定**，只写与通用规则不同的部分。命名、状态、写作规范沿用 aiao-io/rxdb 的[需求约定](https://github.com/aiao-io/rxdb/blob/bc30421ef23bed54ea596377141a8b91e7f42eb6/requirements/CONVENTIONS.md)（固定提交链接），本仓库不重复定义。本应用短前缀为 `BOM`。

本仓库有两处需求根目录：本目录是 BOM 工作台应用（`apps/aiao-bom`、`aiao-bom-e2e`、`modules/bom-workspace`）的产品需求；仓库根 [requirements/](../../../requirements/README.md) 是四个发布包（`@aiao/rxdb-plugin-bom` 及 Angular / React / Vue 绑定）的领域能力需求。应用故事经 `capabilities` 引用包故事，不把包需求复制进来。

## 文档类型与编号段

应用内四类带编号的文档沿用 rxdb 需求约定的四类结构，id 前缀加上应用短前缀 `BOM`：

| 类型           | id 前缀        | 编号段 / 规则                                                                              | 目录                                        |
| -------------- | -------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------- |
| 用户故事 story | `BOM-US-XXX`   | 按领域分段（见下）                                                                         | `stories/<domain>/`                         |
| 史诗 epic      | `BOM-EPIC-XXX` | 递增，与 `epics/*.md` 文件名一致                                                           | `epics/`                                    |
| review 记录    | `RV-<uuid>`    | 应用的新问题也写在仓库根；本目录 `reviews/` 只保留旧记录入口                               | 仓库根 `requirements/reviews/<projectKey>/` |
| code-scanning  | `CS-XXX`       | 与 GitHub code scanning 告警 `number` 一一对应；工作集条目，关闭后归档进 README 并删除文件 | `code-scanning/`                            |

`stories/` 按以下领域分段；新增故事就近取未占用编号，不重排已有编号。

| 目录          | 内容                                 | 编号段         |
| ------------- | ------------------------------------ | -------------- |
| `platform/`   | 项目结构、工作区与应用治理           | BOM-US-001~099 |
| `analysis/`   | 结构、数量、成本、日期、映射和反查   | BOM-US-101~199 |
| `production/` | 生产改版核对、交接摘要与真实业务试用 | BOM-US-201~299 |
| `data/`       | 导入导出、草稿恢复和实例事实         | BOM-US-301~399 |

`dependsOn` 必须是本应用 story ID 列表；`capabilities` 引用包与平台能力：`rx:US-XXX`（仓库根随迁的 BOM 平台故事 US-507～US-525，或 aiao-io/aiao 的[平台故事镜像索引](../../../requirements/external/rx-platform-stories.json) 里的故事）或 `PKG-US-XXX`（仓库根新增的包故事）。两个字段均必填，允许空列表。包或平台状态不作为应用硬依赖的关闭状态。

## 命名规范

- 用户故事：`BOM-US-XXX-description.md`
- 史诗：`BOM-EPIC-XXX.md`
- review：新问题统一写仓库根 `requirements/reviews/<projectKey>/RV-<uuid>.md`，命名、状态与转移表见[仓库根评审说明](../../../requirements/reviews/README.md)；本目录里的旧记录按原 ID 就地处理，关闭后保留处置。
- code-scanning：`CS-XXX-*.md`（编号与 GitHub 告警 number 对应）

其余与 rxdb 需求约定一致：不用字母后缀文件（大故事文件内分「交付阶段」）；辅助文件与所属 story 同目录、无 frontmatter、不进状态统计；计划与验收记录放 `plans/`，不参与状态统计。

## 状态定义

五态（`Backlog` / `In Progress` / `In Review` / `Done` / `Blocked`）与真相源规则与 rxdb 需求约定一致：story 的 YAML `status` 是唯一真相源，`status-overview.md`、`roadmap.md`、`capability-matrix.md`、`verification-report.md` 与各 epic 文件都是派生视图。见 rxdb [需求约定](https://github.com/aiao-io/rxdb/blob/bc30421ef23bed54ea596377141a8b91e7f42eb6/requirements/CONVENTIONS.md#状态定义)「状态定义」。

## 工作流

1. 从 [story.template.md](stories/story.template.md) 复制出新 story，选正确领域目录、未占用编号。
2. 完整填写 frontmatter（id / title / status / priority / epic / created / updated / tags）、目标、AC 表、范围边界、实现文件。
3. 推进过程中持续更新 `status`、`priority`、`updated`、`References`。
4. 当前承诺的 AC 全部 ✅ 时，在实现 PR 内把 YAML `status` 改成 `Done` 并补 PR 链接，合并即生效；`In Review` 只留给仍有未 ✅ 的 AC、或硬依赖尚未 `Done` 的故事（见状态定义）。

## 提交与 PR 关联方式

story ID 是仓库内的需求编号，不是 GitHub issue 编号。**不要**写成 `Closes #BOM-US-001`。

```text
feat(aiao-bom): implement ...

Refs: BOM-US-XXX
```

PR 描述加 `## Related Stories` 小节列出关联 story。

## 需求门禁

更新需求后运行应用自己的门禁（`pnpm nx run aiao-bom:requirements-check`），自动核对状态、关闭硬依赖、派生视图与本地链接；两处需求目录的文档（含模板、frontmatter、代码块）里出现的每一处 `github.com/aiao-io/rxdb` 或 `raw.githubusercontent.com/aiao-io/rxdb` 都会被检查，不论写法、也不论 GitHub 是否把它渲染成链接：逐行解码 HTML 实体、把 `\` 换成 `/`、解码 unreserved 的 `%XX` 后按位置逐处查找（`www.`、无协议、协议相对、owner 与 repo 之间多个斜杠都算，`rxdb-test`、`notgithub.com` 不算），从仓库之后读路径段直到空白、`?`、`#` 或 ASCII 定界符为止（连续的 `/` 折叠，段里允许非 ASCII，判定前做百分号解码），报错给出文件、行号、原文片段和修正提示。文件引用（`blob` / `tree` / `raw` / `blame`，以及 raw.githubusercontent.com，`tree/<ref>` 不带路径也算）必须钉在[固定提交登记表](../../../requirements/external/rxdb-pinned-commits.json)里的 40 位 SHA 上；只有模板里 ref 可以写成 `<…>` / `XXX` 占位符；仓库根、`pull/<N>`（及 `files` / `commits` / `checks`）、`issues/<N>`、`commit/<40 位 SHA>`、`actions/runs/<N>`（及 `job` / `attempts`）是放行的页面，段数写死；整条路径里出现 `.` / `..` 段（含 `%2e%2e`）一律报错；其它写法报错——`…/pull/275，已合并` 这类 URL 后面紧跟中文的写法，第 2 段不是纯数字，按「无法识别」报出并提示在 URL 后加空格（GitHub 也会把这些字符并进链接）。只校验钉的提交，不校验路径在那个提交里是否存在。通过结构门禁不等于通过真实能力验收。

门禁回归使用 `pnpm nx run aiao-bom:requirements-test`（默认 coverage 配置，脚本的行 / 分支 / 函数覆盖率均至少 80%）；代码验收使用应用 README 中的串行 Nx 命令。四份派生视图均保留状态汇总表与逐故事状态索引，由门禁核对；每次状态变化同步修改，禁止在派生视图另定状态。

## 变更步骤

1. 修改对应 story 的范围、AC、YAML `updated` 与 `status`。
2. 更新所属 Epic 的目标勾选、`status-overview.md`、`roadmap.md` 与 `capability-matrix.md`（若产品能力变更）。
3. 检查本地链接并运行应用门禁；文档不能用上游故事的 ✅ 代替本应用实测。

## 模板位置

| 类型          | 模板                                                                                                                 |
| ------------- | -------------------------------------------------------------------------------------------------------------------- |
| story         | [stories/story.template.md](stories/story.template.md)                                                               |
| epic          | [epics/epic.template.md](epics/epic.template.md)                                                                     |
| review        | 仓库根 [requirements/reviews/review.template.md](../../../requirements/reviews/review.template.md)（应用不另放副本） |
| code-scanning | [code-scanning/code-scanning.template.md](code-scanning/code-scanning.template.md)                                   |
