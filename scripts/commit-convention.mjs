/**
 * scripts/commit-convention.mjs
 *
 * 提交标题约定的 type / scope 清单，`commit-lint.mjs` 用它校验 PR 标题与 PR 内的提交。
 *
 * @remarks
 * 从 aiao-io/rxdb 的 `scripts/commitizen.mjs` 裁剪：本仓库不用 czg / husky，只保留数据。
 *
 * - type 必须是 nx release 认识的 conventional commit type（nx 默认清单 + nx.json 的
 *   `release.conventionalCommits.types`）。合进 main 的提交标题决定 nx release 怎么升版：改了四个发布包
 *   文件的提交里，`feat` 升 minor、`fix` 升 patch、带 `!` 升 major，其余不升版；nx 不认识的 type 会被当成
 *   `__INVALID__`，既不升版也进不了 changelog 的正确分组。`commit-lint.spec.mjs` 核对两边一致。
 * - scope 是本仓库的 Nx 项目名加几个跨项目的范围；rxdb 的包名不在其中。新增 Nx 项目时在这里登记，
 *   `commit-lint.spec.mjs` 会检查。nx.json 设了 `useCommitScope: false`：哪些包受影响按提交改动的文件判断，
 *   scope 只用于 changelog 展示，所以 `feat(repo)!:` 改了四个包也照样升 major（nx 默认会把它降成 patch）。
 */

/** 允许的 type。升版规则见 nx release 的 conventionalCommits 配置。 */
export const COMMIT_TYPES = [
  { value: 'feat', name: 'feat:     ✨ 新功能（升 minor）' },
  { value: 'fix', name: 'fix:      🐛 修复（升 patch）' },
  { value: 'perf', name: 'perf:     🔥 性能' },
  { value: 'refactor', name: 'refactor: 💅 重构' },
  { value: 'cleanup', name: 'cleanup:  🧹 代码清理' },
  { value: 'docs', name: 'docs:     📖 文档' },
  { value: 'test', name: 'test:     ✅ 测试' },
  { value: 'build', name: 'build:    📦 构建' },
  { value: 'ci', name: 'ci:       🤖 CI' },
  { value: 'chore', name: 'chore:    🏡 杂项（依赖、配置、发版提交）' },
  { value: 'types', name: 'types:    🌊 类型' },
  { value: 'style', name: 'style:    🎨 格式' },
  { value: 'examples', name: 'examples: 🏀 示例' },
  { value: 'revert', name: 'revert:   ⏪ 回退' }
];

/** 允许的 scope：Nx 项目名 + 跨项目范围。 */
export const COMMIT_SCOPES = [
  { value: 'rxdb-plugin-bom', name: '@aiao/rxdb-plugin-bom（发布包）' },
  { value: 'rxdb-plugin-bom-angular', name: '@aiao/rxdb-plugin-bom-angular（发布包）' },
  { value: 'rxdb-plugin-bom-react', name: '@aiao/rxdb-plugin-bom-react（发布包）' },
  { value: 'rxdb-plugin-bom-vue', name: '@aiao/rxdb-plugin-bom-vue（发布包）' },
  { value: 'aiao-bom', name: 'BOM 工作台应用' },
  { value: 'aiao-bom-e2e', name: 'BOM 工作台 e2e' },
  { value: 'bom-workspace', name: 'BOM 工作台共享模块' },
  { value: 'benchmarks', name: 'BOM 基准' },
  { value: 'scripts', name: '仓库根 scripts/' },
  { value: 'requirements', name: '需求文档与需求门禁' },
  { value: 'deps', name: '依赖升级' },
  { value: 'ci', name: 'CI 与 GitHub 配置' },
  { value: 'release', name: 'nx release 生成的发版提交（chore(release): publish …）' },
  { value: 'repo', name: '跨项目的仓库级改动' }
];
