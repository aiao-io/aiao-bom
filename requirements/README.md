# BOM 包需求

本目录管理本仓库四个发布包的需求：`@aiao/rxdb-plugin-bom`（领域实体、写入协议、解析与卷算）及其 Angular / React / Vue 绑定 `@aiao/rxdb-plugin-bom-angular`、`-react`、`-vue`。四包由本仓库用 `nx release` 固定分组发版，见[仓库 README](../README.md)。

## 两处需求根目录的分工

| 目录                                                                   | 管什么                                                                             | 编号                                     |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------- |
| 本目录 `requirements/`                                                 | 发布包的领域能力与公共 API：实体与约束、解析 / 展开 / 卷算、三框架绑定、发布与兼容 | `US-507`～`US-525`（随迁）、`PKG-US-XXX` |
| [apps/aiao-bom/requirements/](../apps/aiao-bom/requirements/README.md) | BOM 工作台应用的产品需求：页面、工作区、导入导出、部署与真实数据验收               | `BOM-US-XXX`                             |

应用故事用 frontmatter `capabilities` 引用本目录的故事（`rx:US-507` 或 `PKG-US-XXX`）；包故事 Done 不代表应用已接线或验收，应用侧仍要自己的证据。评审记录与 CodeQL 告警按仓库统一管理：评审在本目录 [reviews/](reviews/README.md)，CodeQL 工作集在 [apps/aiao-bom/requirements/code-scanning/](../apps/aiao-bom/requirements/code-scanning/README.md)。

## 目录

| 路径                                                                   | 回答的问题                                                                                                           |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| [CONVENTIONS.md](CONVENTIONS.md)                                       | 包需求的增量约定：编号、领域分段、提交关联、API 基线与三框架对称                                                     |
| [epics/](epics/)                                                       | 史诗：随迁的 [epic-009](epics/epic-009-bom-domain-model.md) 与新的 `PKG-EPIC-XXX`（含 `epic.template.md`）           |
| [stories/](stories/)                                                   | 用户故事，**状态真相源**是各故事的 YAML `status`（含 `story.template.md`）                                           |
| [api-baseline/](api-baseline/)                                         | 四包公共 API 的基线快照，公共 API 变化时同一 PR 更新                                                                 |
| [external/rx-platform-stories.json](external/rx-platform-stories.json) | aiao-io/aiao（AiaoRX 平台，0.0.30 起由 aiao-io/rxdb 迁入）的平台故事镜像索引，`capabilities: [rx:US-XXX]` 对照它校验 |
| [plans/](plans/README.md)                                              | 包的实施计划与验收记录（不是 story，不参与状态统计）；speckit 规格在仓库根 `specs/`                                  |
| [reviews/](reviews/README.md)                                          | 全仓评审记录（所有 Nx 项目，含应用）与评审模板                                                                       |

本目录没有 `status-overview.md` 等派生视图：随迁的 US-507～US-525 已全部关闭在 epic-009 下，新故事少时直接读各故事的 YAML。故事数量增长到需要汇总时，按 rxdb 的[需求约定](https://github.com/aiao-io/rxdb/blob/bc30421ef23bed54ea596377141a8b91e7f42eb6/requirements/CONVENTIONS.md#派生视图由脚本生成)补派生视图并接进门禁。

## 需求门禁

两处故事分别检查编号段、状态、AC 连续性、候选与承接 AC、硬依赖和 Epic 索引。包故事的硬依赖只能指向本目录的故事，平台能力必须存在于镜像。随迁的 US-507～US-525 可以省略 `dependsOn` 和 `capabilities`，新建的 PKG-US 故事必须填写这两个列表。应用统计仍只包含 BOM-US 故事。

`pnpm nx run aiao-bom:requirements-check` 同时核对本目录：必需文件与模板存在、模板 frontmatter 保持占位符（模板不被当成故事）、本目录的相对链接与行号锚点、应用故事 `capabilities` 引用的包故事真实存在，以及 rxdb 链接：两处需求目录的文档（含模板、frontmatter、代码块）里出现的每一处 `github.com/aiao-io/rxdb` 或 `raw.githubusercontent.com/aiao-io/rxdb` 都会被检查，不论写法、也不论 GitHub 是否把它渲染成链接：逐行解码 HTML 实体、把 `\` 换成 `/`、解码 unreserved 的 `%XX` 后按位置逐处查找（`www.`、无协议、协议相对、owner 与 repo 之间多个斜杠都算，`rxdb-test`、`notgithub.com` 不算），从仓库之后读路径段直到空白、`?`、`#` 或 ASCII 定界符为止（连续的 `/` 折叠，段里允许非 ASCII，判定前做百分号解码），报错给出文件、行号、原文片段和修正提示。文件引用（`blob` / `tree` / `raw` / `blame`，以及 raw.githubusercontent.com，`tree/<ref>` 不带路径也算）必须钉在[固定提交登记表](external/rxdb-pinned-commits.json)里的 40 位 SHA 上；只有模板里 ref 可以写成 `<…>` / `XXX` 占位符；仓库根、`pull/<N>`（及 `files` / `commits` / `checks`）、`issues/<N>`、`commit/<40 位 SHA>`、`actions/runs/<N>`（及 `job` / `attempts`）是放行的页面，段数写死；整条路径里出现 `.` / `..` 段（含 `%2e%2e`）一律报错；其它写法报错——`…/pull/275，已合并` 这类 URL 后面紧跟中文的写法，第 2 段不是纯数字，按「无法识别」报出并提示在 URL 后加空格（GitHub 也会把这些字符并进链接）。只校验钉的提交，不校验路径在那个提交里是否存在。
