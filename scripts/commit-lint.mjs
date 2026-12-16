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
 * `commit-convention.mjs`；唯一的前缀例外是 GitHub 生成的 `Revert "…"`。格式合规之后，再按 nx release 自己的解析
 * 与受影响项目计算核对升版（release-bump-lint.mjs）：PR 标题按 squash 后的提交（标题加各提交正文、整个 PR 的改动），
 * `--range` 按区间里的每条提交。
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

/** 解析 `--files-range=A...B`：PR 标题连同整个 PR 的改动按 squash 后的提交核对。 */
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

/** 拆开 `A..B` / `A...B`。 */
export function splitRange(range, separator) {
  const [from, to, ...rest] = range.split(separator);
  if (!from || !to || rest.length > 0 || to.startsWith('.'))
    throw new Error(`区间写法不对：${range}，应为 A${separator}B`);
  return { from, to };
}

/** 按 nx release 的计算核对升版（release-bump-lint.mjs）；它加载 nx 的项目图，只在 CLI 里按需导入。 */
async function reportBumpProblems(range) {
  const { releaseBumpProblems } = await import('./release-bump-lint.mjs');
  const problems = await releaseBumpProblems(range);
  for (const problem of problems) console.log(`❌ ${problem}`);
  return problems.length;
}

const main = async () => {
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
    if (filesRange === null) throw new Error('--message 必须同时给 --files-range，PR 标题要连同整个 PR 的改动核对');
    const { from: base, to: head } = splitRange(filesRange, '...');
    const { squashCommit } = await import('./release-bump-lint.mjs');
    if ((await reportBumpProblems(squashCommit({ title: message, base, head }))) > 0) {
      console.log('\nsquash 合并后这条标题（加上各提交的正文）就是 main 上的提交，nx release 按它升版。');
      return 1;
    }
    console.log(`✅ 标题合规：${message}`);
    return 0;
  }

  const range = parseRange(process.argv);
  if (range === null) throw new Error('用法：commit-lint.mjs --message=<标题> | --range=<A..B>');
  const commits = parseCommitLog(git('log', '--no-merges', '--pretty=format:%H %B%x00', range));
  let failures = 0;
  for (const commit of commits) {
    const result = validateCommitMessage(commit.message, config);
    if (result.ok) continue;
    failures++;
    console.log(`\n❌ ${commit.sha.slice(0, 8)}`);
    reportFailure(result.firstLine, commit.message);
  }
  console.log(`区间 ${range}：${commits.length} 条提交，${failures} 条格式不合规。`);
  const bumpFailures = await reportBumpProblems(splitRange(range, '..'));
  console.log(`区间 ${range}：${bumpFailures} 条提交的升版和 nx release 的计算对不上。`);
  return failures + bumpFailures > 0 ? 1 : 0;
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // 不合规退出 1；脚本自身出错退出 2，和「提交不合规」区分开
  const code = await main().catch(error => {
    console.error(error);
    return 2;
  });
  process.exit(code);
}
