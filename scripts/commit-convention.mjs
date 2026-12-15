/**
 * scripts/commit-convention.mjs
 *
 * 提交标题约定的 type / scope 清单，`commit-lint.mjs` 用它校验 PR 标题与 PR 内的提交。
 *
 * @remarks
 * 从 aiao-io/rxdb 的 `scripts/commitizen.mjs` 裁剪：本仓库不用 czg / husky，只保留数据。
 *
 * - type 必须是 nx release 认识的 conventional commit type（nx 默认清单 + nx.json 的
 *   `release.conventionalCommits.types`）。合进 main 的提交标题决定 nx release 怎么升版：只有 nx 判定碰到了四个
 *   发布包的提交才算（包文件、包用到的依赖在锁文件里变了、nx.json / tsconfig.base.json）；其中只有 `feat`、`fix`
 *   与带 `!` 的提交升版。四个包还在 0.x，nx 会把升版降一级（adjustSemverBumpsForZeroMajorVersion，默认开）：
 *   `fix`、`feat` 都升 patch，`!` 升 minor。nx 不认识的 type 会被当成 `__INVALID__`，既不升版也进不了
 *   changelog 的正确分组。`commit-lint.spec.mjs` 核对两边一致。
 * - scope 是本仓库的 Nx 项目名加几个跨项目的范围；rxdb 的包名不在其中。新增 Nx 项目时在这里登记，
 *   `commit-lint.spec.mjs` 会检查。nx 沿用默认的 `useCommitScope: true`：scope 不是四个发布包之一的提交最多算
 *   patch，所以改了包文件的 `feat` / `!` 必须写发布包 scope；只改 nx.json / tsconfig.base.json 的提交不能用升版类
 *   type（会让四个包无改动升 patch）。这两条由 `commit-lint.mjs` 的 releaseScopeProblems 按改动文件检查，
 *   `nx-release-bump.spec.mjs` 用 nx 自己的 releaseVersion 在真实提交上核对。
 */

/** 允许的 type。升版规则见 nx release 的 conventionalCommits 配置。 */
export const COMMIT_TYPES = [
  { value: 'feat', name: 'feat:     ✨ 新功能（0.x 下升 patch，1.0 起升 minor）' },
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
