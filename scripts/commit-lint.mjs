#!/usr/bin/env node

/**
 * scripts/commit-lint.mjs
 *
 * 提交标题校验器，从 aiao-io/rxdb 的 `scripts/commit-lint.mjs` 迁来。本仓库没有 husky 钩子，
 * 只保留 CI 用的两种模式：
 *
 *   1. `commit-lint.mjs --message=…`  校验一条现成文案（CI 校验 **PR 标题**）；
 *   2. `commit-lint.mjs --range=A..B` 校验区间内**每一条**非 merge commit（CI 校验 PR 里的提交）。
 *
 * 两种都跑（`.github/workflows/pr-title.yml`），因为几种合并方式都会把文案落到 main：squash merge 时
 * main 上是 PR 标题（只有一个提交时是那个提交的标题）；merge commit（PR #1 用的就是它）与 rebase 时分支上的
 * 每一条提交原样进入 main，nx release 按它们的标题决定升版与 changelog 分组。GitHub 生成的
 * 「Merge pull request …」不在 PR 范围内，`--range` 也跳过 PR 里的 merge 提交。
 *
 * 规则：首行必须是 `<type>(<scope>)!?: subject`（冒号后恰好一个 ASCII 空格），type / scope 取自
 * `commit-convention.mjs`；唯一的前缀例外是 GitHub 生成的 `Revert "…"`。
 */

import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { COMMIT_SCOPES, COMMIT_TYPES } from './commit-convention.mjs';

/**
 * 允许绕过 `type(scope): ` 的首行前缀，只有 GitHub「Revert」按钮生成的 `Revert "…"`（区分大小写、锚在开头）。
 * rxdb 的 `wip` / `Release` 例外是给 husky 本地中间提交留的，那里 squash 后不进 main；本仓库用 merge commit，
 * 分支提交原样进 main，nx release 会把它们当成 __INVALID__，所以不放行。
 */
export const ALLOWED_PREFIXES = ['Revert "'];

const ALLOWED_PREFIX_REGEX = new RegExp(
  `^(?:${ALLOWED_PREFIXES.map(prefix => prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`
);

/**
 * 把不可见空白可视化，方便看出全角空格、制表符这类中文输入法常见问题。
 * @param {string} text 原始首行
 * @returns {string} 替换后的可读字符串
 */
export function visualizeWhitespace(text) {
  return text.replace(/ /g, '·').replace(/\t/g, '→').replace(/\n/g, '↵\n');
}

/**
 * 用 type / scope 清单构造首行校验正则：整行锚定，scope 用非捕获组。
 * @param {{value: string}[]} types type 清单
 * @param {{value: string}[]} scopes scope 清单
 * @returns {RegExp} 匹配单行的锚定正则
 */
export function buildSubjectRegex(types, scopes) {
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const typeAlt = types.map(type => escape(type.value)).join('|');
  const scopeAlt = scopes.map(scope => escape(scope.value)).join('|');
  // 冒号后恰好一个 ASCII 空格、再跟非空白描述，与 nx 的 ConventionalCommitRegex（`: (?<description>.+)`）一致；
  // 少了空格、用制表符或全角空格，nx 会把整条提交归为 __INVALID__（不升版，! 也丢失）。
  return new RegExp(`^(?:${typeAlt})\\((?:${scopeAlt})\\)!?: \\S.*$`);
}

/**
 * 校验一条提交文案。
 * @param {string} message 完整文案（可含正文）
 * @param {{types: {value: string}[], scopes: {value: string}[]}} config type / scope 清单
 * @returns {{ok: true} | {ok: false, firstLine: string}} 失败时带回首行
 */
export function validateCommitMessage(message, config) {
  const firstLine = message.split('\n')[0].trim();
  if (ALLOWED_PREFIX_REGEX.test(firstLine)) return { ok: true };
  if (buildSubjectRegex(config.types, config.scopes).test(firstLine)) return { ok: true };
  return { ok: false, firstLine };
}

/** 由本仓库用 nx release 发版的四个包（固定分组），也是它们的 scope。 */
export const RELEASE_SCOPES = [
  'rxdb-plugin-bom',
  'rxdb-plugin-bom-angular',
  'rxdb-plugin-bom-react',
  'rxdb-plugin-bom-vue'
];

/** nx release 里 semverBump 不是 none 的 type（单测核对 nx 配置）；带 `!` 的提交无论 type 都升版。 */
export const BUMPING_TYPES = ['feat', 'fix'];

/**
 * nx 把这些根目录文件的任何改动都算成影响全部项目（nx.json 是隐式全量依赖，tsconfig.base.json 被所有 TS 项目引用）。
 * 锁文件与根 package.json 不在此列：nx.json 设了 `projectsAffectedByDependencyUpdates: 'auto'`，按依赖是否真的变了判断。
 * `scripts/nx-release-bump.spec.mjs` 用 nx 自己的「文件 → 项目」映射核对这份清单。
 */
export const GLOBAL_FILES = ['nx.json', 'tsconfig.base.json'];

const RELEASE_FILE = new RegExp(`^packages/(?:${RELEASE_SCOPES.join('|')})/`);

/**
 * 按提交改动的文件核对 scope / type 与 nx release 的升版判定是否一致（nx 沿用默认的 useCommitScope=true）。
 *
 * - 改了发布包的 `feat` 或 `!` 提交，scope 必须是发布包：否则 nx 只把它算「间接相关」，最多升 patch，`feat` 与 `!` 都丢了。
 * - 只改了全局文件（没碰发布包）的升版类提交（`feat` / `fix` / `!`），scope 不是发布包时会让四个包在没有包改动时升 patch；
 *   这类提交 type 只能是不升版的那几类，或者确实是包的改动就写发布包 scope。
 *
 * @param {string} message 提交文案（只看首行）
 * @param {string[]} files 提交（或整个 PR）改动的文件，相对仓库根
 * @returns {string[]} 问题说明；格式不合规的文案交给 validateCommitMessage，这里不重复报
 */
export function releaseScopeProblems(message, files) {
  const header = /^(?<type>[^\s():!]+)\((?<scope>[^)]+)\)(?<breaking>!)?: /.exec(message.split('\n')[0]);
  if (!header) return [];
  const { type, scope, breaking } = header.groups;
  const releaseScoped = RELEASE_SCOPES.includes(scope);
  const touchesRelease = files.some(file => RELEASE_FILE.test(file));
  const globalFiles = files.filter(file => GLOBAL_FILES.includes(file));
  const bumping = BUMPING_TYPES.includes(type) || Boolean(breaking);
  const problems = [];
  if (touchesRelease && (type === 'feat' || breaking) && !releaseScoped) {
    problems.push(
      `改了发布包的 feat / 破坏性提交，scope 必须是发布包（${RELEASE_SCOPES.join(' / ')}）：` +
        `scope 是 ${scope} 时 nx release 只升 patch，feat 与 ! 都会丢失`
    );
  }
  if (!touchesRelease && globalFiles.length > 0 && bumping && !releaseScoped) {
    problems.push(
      `只改了全局文件 ${globalFiles.join('、')} 的 ${type}${breaking ? '!' : ''} 提交会让四个发布包都升版` +
        '（nx 把这些文件算作影响全部项目）：type 改用 chore / build / ci / docs / test / refactor 等不升版的类型，' +
        '确实是包的改动就写发布包 scope'
    );
  }
  return problems;
}

/**
 * 解析 `--flag=value` 或 `--flag value`。
 * @param {string[]} argv 完整 argv
 * @param {string} flag 选项名，含前导 `--`
 * @param {string} hint 缺值时的报错示例
 * @returns {string | null} 选项值；未传返回 null
 */
export function parseOption(argv, flag, hint) {
  const index = argv.findIndex(arg => arg === flag || arg.startsWith(`${flag}=`));
  if (index === -1) return null;
  const value = argv[index].startsWith(`${flag}=`) ? argv[index].slice(flag.length + 1) : argv[index + 1];
  if (!value) throw new Error(`${flag} 需要一个参数，例如 ${hint}`);
  return value;
}

/** 解析 `--range=A..B`。 */
export const parseRange = argv => parseOption(argv, '--range', '--range=origin/main..HEAD');

/** 解析 `--message=…`。 */
export const parseMessage = argv => parseOption(argv, '--message', '--message="feat(aiao-bom): 标题"');

/** 解析 `--files-range=A...B`：PR 标题按整个 PR 改动的文件核对（squash 后就是这些文件）。 */
export const parseFilesRange = argv => parseOption(argv, '--files-range', '--files-range=origin/main...HEAD');

/**
 * 解析 `%H %B%x00` 格式的 git log 输出。用 NUL 分隔：正文是多行的。
 * @param {string} raw git log 原始输出
 * @returns {{sha: string, message: string}[]} 由新到旧
 */
export function parseCommitLog(raw) {
  return raw
    .split('\0')
    .map(chunk => chunk.trim())
    .filter(Boolean)
    .map(chunk => {
      const separator = chunk.indexOf(' ');
      // 空 message 的提交 trim 完只剩 sha，不特判会把 sha 当成文案去校验。
      if (separator === -1) return { sha: chunk, message: '' };
      return { sha: chunk.slice(0, separator), message: chunk.slice(separator + 1).trim() };
    });
}

function reportFailure(firstLine, message) {
  console.log(
    '[Error]: 提交标题不符合约定。\n' +
      `首行（空白可视化）：\n  ${visualizeWhitespace(firstLine)}\n` +
      `完整文案：\n${message}\n\n` +
      '约定：type(scope): subject\n' +
      `✅ type：${COMMIT_TYPES.map(type => type.value).join(' | ')}\n` +
      `✅ scope：${COMMIT_SCOPES.map(scope => scope.value).join(' | ')}\n` +
      `✅ 前缀例外：${ALLOWED_PREFIXES.map(prefix => `${prefix}…"`).join(' / ')}（GitHub Revert 按钮生成）\n` +
      '✅ 冒号后恰好一个 ASCII 空格\n' +
      '示例：feat(rxdb-plugin-bom): 支持替代组；fix(aiao-bom)!: 破坏性修复带感叹号\n'
  );
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const changedFiles = (...args) =>
  git(...args)
    .split('\n')
    .filter(Boolean);

const main = () => {
  const config = { types: COMMIT_TYPES, scopes: COMMIT_SCOPES };
  const message = parseMessage(process.argv);
  if (message !== null) {
    const result = validateCommitMessage(message, config);
    if (!result.ok) {
      console.log('squash merge 时这条标题会成为 main 上的提交，决定 nx release 怎么升版，必须合规。\n');
      reportFailure(result.firstLine, message);
      return 1;
    }
    const filesRange = parseFilesRange(process.argv);
    if (filesRange === null) throw new Error('--message 必须同时给 --files-range，PR 标题要按整个 PR 改动的文件核对');
    const problems = releaseScopeProblems(message, changedFiles('diff', '--name-only', filesRange));
    for (const problem of problems) console.log(`❌ ${problem}`);
    if (problems.length > 0) return 1;
    console.log(`✅ 标题合规：${message}`);
    return 0;
  }

  const range = parseRange(process.argv);
  if (range === null) throw new Error('用法：commit-lint.mjs --message=<标题> | --range=<A..B>');
  const commits = parseCommitLog(git('log', '--no-merges', '--pretty=format:%H %B%x00', range));
  let failures = 0;
  for (const commit of commits) {
    const result = validateCommitMessage(commit.message, config);
    const problems =
      result.ok ?
        releaseScopeProblems(
          commit.message,
          changedFiles('diff-tree', '--no-commit-id', '--name-only', '-r', '--root', commit.sha)
        )
      : [];
    if (result.ok && problems.length === 0) continue;
    failures++;
    console.log(`\n❌ ${commit.sha.slice(0, 8)}`);
    if (!result.ok) reportFailure(result.firstLine, commit.message);
    for (const problem of problems) console.log(`   ${problem}`);
  }
  console.log(`区间 ${range}：${commits.length} 条提交，${failures} 条不合规。`);
  return failures > 0 ? 1 : 0;
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
