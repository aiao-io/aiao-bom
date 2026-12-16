# AI Review 规则与记录

本目录按 Nx 项目保存全仓（四个发布包与 BOM 工作台应用）的代码问题，是不同 AI 模型与维护者之间的交接记录。只为有证据的问题建文件；修复、复核、异议与最终结论都追加在原文件里。规则从 aiao-io/rxdb 的[评审说明](https://github.com/aiao-io/rxdb/blob/bc30421ef23bed54ea596377141a8b91e7f42eb6/requirements/reviews/README.md)迁来；rxdb 的 `ai-code-review` skill 与记账脚本 `scripts/ai-review/ai-review.mjs` 没有随迁，本仓库按下面的规则手工建档。

## 目录结构

```text
reviews/
  README.md
  review.template.md
  rxdb-plugin-bom/
    RV-<uuid>.md
  aiao-bom/
    RV-<uuid>-<slug>.md
```

- 所有 Nx 项目（含应用）的新问题都写在 `requirements/reviews/<projectKey>/`，一个问题一个文件。
- `project` 字段填真实 Nx 项目名（`pnpm exec nx show projects` 列出）；目录名 `projectKey` 是项目名去掉开头的 `@`、`/` 换成 `__`（`@aiao-bom/source` → `aiao-bom__source`）。
- 新 ID 是 `RV-` 加去掉连字符的 UUID（rxdb 用 UUIDv7，可按时间排序；手工生成用 `node -e "console.log('RV-' + crypto.randomUUID().replaceAll('-', ''))"`）。文件名可加 `-<英文 slug>`。
- 没有发现就不建目录，也不写空报告或「检查通过」条目。

## 记录跟着代码走

- 记录描述的是它所在那棵树的代码：写在被评审快照的检出位，随 merge / cherry-pick 一起走，不按分支另建副本。`found_*` 字段只记首次发现时的分支、快照与范围。
- 同一棵树里同一根因只留一份；各分支分别发现、合并后出现两份时，保留创建较早的一份，把另一份的事件按时间并入，删除重复文件，并在保留的记录里追加一个 merge 事件写明来源 ID。
- 状态只对最近一次复核的快照成立；`Resolved` 不代表已经合入 main，也不代表别的分支修好了。
- 跨项目的同根因问题归根因项目（多半是 `rxdb-plugin-bom`），受影响方（绑定包、应用）写进 `affected_projects`；相关但根因不同的记录写进 `related_findings`。

## 状态与证据

- 状态定义与转移表见 rxdb [需求约定](https://github.com/aiao-io/rxdb/blob/bc30421ef23bed54ea596377141a8b91e7f42eb6/requirements/CONVENTIONS.md#状态定义)。YAML `status` 是问题当前状态的事实源，正文事件保存依据；`Resolved`、`Dismissed`、`Accepted` 的记录都保留。
- 严重程度见 rxdb `ai-code-review` skill 的[评审标准](https://github.com/aiao-io/rxdb/blob/bc30421ef23bed54ea596377141a8b91e7f42eb6/.agents/skills/ai-code-review/references/rubric.md)。
- 证据写成行内代码 `path:line` 并注明快照 SHA，或用带 SHA 的 GitHub 永久链接。不写指向源码的相对链接：记录永久保留，`aiao-bom:requirements-check` 会校验本目录的相对链接与行号，代码一改 CI 就红。

## 工作流

1. 评审发现问题：按 [review.template.md](review.template.md) 建记录，状态 `Open`，填写真实的快照、项目与评审者。
2. fix：先写回归测试；修完且检查通过才标 `Fixed`，检查没过就只追加事件。
3. verify：修复有效且必要验证通过，改为 `Resolved`；问题因其他改动消失、原发现不成立或维护者接受风险，按转移表改为 `Resolved`、`Dismissed` 或 `Accepted`。
4. dispute：不同意发现或认为不必修，追加反证与理由，标为 `Disputed`，等复核或维护者裁决。
5. 相关代码或前提变化时重新核对，必要时重开为 `Open`；旧的修复与处置证据保留。

## 历史记录

整分支 / 整包评审报告结论一次性给出，没有逐条生命周期，不占用 RV 编号，从 rxdb 随 BOM 迁来后原样保留：

- [bom-code-review.md](bom-code-review.md)：BOM 分支代码评审（覆盖四包与应用）。
- [pr129-deep-review-2026-11-02.md](pr129-deep-review-2026-11-02.md)：PR #129 BOM 分支深度评审。

[apps/aiao-bom/requirements/reviews/](../../apps/aiao-bom/requirements/reviews/README.md) 只作应用旧记录的入口，新问题不在那里建。
