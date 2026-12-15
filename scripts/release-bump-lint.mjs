/**
 * scripts/release-bump-lint.mjs
 *
 * 提交会怎样让四个发布包升版，直接用 nx release 自己的函数算（共性规格 Q），不再手写模拟：
 *
 * - 解析：nx 的 `getGitDiff` + `parseCommits`（`parseGitCommit`：标题按 nx 的 ConventionalCommitRegex 解析，正文里的
 *   `BREAKING CHANGE:` 也算破坏性）。
 * - 受影响项目与升版幅度：nx 的 `getCommitsRelevantToProjects` + `determineSemverChange`，文件 → 项目用 nx release 自己的
 *   `ReleaseGraph.resolveAffectedFilesPerCommitInProjectGraph`（与 `nx affected` 同一套：删根依赖、改 nx 插件、锁文件里
 *   移除包、nx.json、tsconfig.base.json 都会被算成影响全部项目，以 nx 的计算为准）。
 *
 * 对每条提交（squash 时是 PR 标题加拼进来的各提交正文，见 squashCommit）断言：
 * (a) 改了包文件、按类型应升 minor / major（feat，或带 `!` / `BREAKING CHANGE:`），nx 给出的幅度却更低 → 报错：
 *     scope 改成实际受影响的发布包，或拆分提交；
 * (b) 没改任何包文件，nx 却会让发布包升版 → 报错：改用不触发升版的 type，或拆分提交；
 * (c) nx 解析出的 type / scope / `!` 和标题本身不一致（描述里再出现 `): ` 时 nx 的贪婪 scope 会一路吞到那里）→ 报错。
 *
 * 用到的是 nx 的内部 API（`nx/src/...`），钉在 NX_VERIFIED_VERSION；`release-bump-lint.spec.mjs` 在 nx 版本或这些函数
 * 的形状变了时先失败，Dependabot 升 nx 的 PR 会先变红，核对后再更新这里。
 *
 * 只能在工作区根目录（cwd）里调用：nx 在加载时按 cwd 定位工作区。
 */

import { execFileSync } from 'node:child_process';
import conventionalCommits from 'nx/src/command-line/release/config/conventional-commits.js';
import nxGit from 'nx/src/command-line/release/utils/git.js';
import releaseGraphModule from 'nx/src/command-line/release/utils/release-graph.js';
import nxSemver from 'nx/src/command-line/release/utils/semver.js';
import nxShared from 'nx/src/command-line/release/utils/shared.js';
import nxJsonModule from 'nx/src/config/nx-json.js';
import projectGraphModule from 'nx/src/project-graph/project-graph.js';
import matching from 'nx/src/utils/find-matching-projects.js';

/** 这些 nx 内部函数核对过的 nx 版本。 */
export const NX_VERIFIED_VERSION = '24.1.1';

/** release-bump-lint 依赖的 nx 内部函数及其形参个数，nx 升级后形状变了时单测先失败。 */
export const NX_INTERNALS = {
  'utils/git.getGitDiff': [nxGit.getGitDiff, 1],
  'utils/git.parseCommits': [nxGit.parseCommits, 1],
  'utils/git.parseConventionalCommitsMessage': [nxGit.parseConventionalCommitsMessage, 1],
  'utils/shared.getCommitsRelevantToProjects': [nxShared.getCommitsRelevantToProjects, 5],
  'utils/semver.determineSemverChange': [nxSemver.determineSemverChange, 2],
  'utils/release-graph.ReleaseGraph#resolveAffectedFilesPerCommitInProjectGraph': [
    releaseGraphModule.ReleaseGraph.prototype.resolveAffectedFilesPerCommitInProjectGraph,
    2
  ],
  'project-graph.createProjectGraphAsync': [projectGraphModule.createProjectGraphAsync, 0],
  'config/nx-json.readNxJson': [nxJsonModule.readNxJson, 0],
  'utils/find-matching-projects.findMatchingProjects': [matching.findMatchingProjects, 0]
};

const LEVEL_NAMES = ['不升版', 'patch', 'minor', 'major'];
const LEVELS = { none: 0, patch: 1, minor: 2, major: 3 };

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });

/**
 * 标题本身（commit-lint 已校验过格式，scope 在登记表里，第一个 `)` 就是 scope 的结尾）的 type / scope / `!`。
 * @param {string} subject 标题
 * @returns {{ type: string, scope: string, breaking: boolean } | null} 解析不了时为 null
 */
export function headerIntent(subject) {
  const match = /^(?<type>[^\s():!]+)\((?<scope>[^)]+)\)(?<breaking>!)?: /.exec(subject);
  return match ?
      { type: match.groups.type, scope: match.groups.scope, breaking: Boolean(match.groups.breaking) }
    : null;
}

/**
 * GitHub 默认的 squash 文案：PR 标题，空一行，再是各提交的完整文案（由旧到新，每条前面加 `* `）。
 * @param {string} title PR 标题
 * @param {string[]} messages 各提交的完整文案
 * @returns {string} squash 提交的文案
 */
export function squashMessage(title, messages) {
  const bodies = messages
    .map(text => text.trim())
    .filter(Boolean)
    .map(text => `* ${text}`);
  return [title, ...bodies].join('\n\n');
}

/**
 * squash 合并后落到 main 上的提交：树取 head，父提交取与 base 的分叉点，文案是 PR 标题加上各提交的完整文案
 * （GitHub 默认的 squash 文案就是这样拼的，提交正文里的 `BREAKING CHANGE:` 会跟进来）。只写一个悬空的提交对象，
 * 不动分支和工作区。
 * @param {{ title: string, base: string, head: string }} pr PR 标题与 base / head
 * @returns {{ from: string, to: string }} 交给 getGitDiff 的区间（只含这一个提交）
 */
export function squashCommit({ title, base, head }) {
  const mergeBase = git('merge-base', base, head).trim();
  const messages = git('log', '--reverse', '--format=%B%x00', `${mergeBase}..${head}`).split('\0');
  const message = squashMessage(title, messages);
  // 只是一个用来交给 nx 计算的悬空对象；CI 里没有配置 git 身份，这里给一个固定的
  const identity = { NAME: 'commit-lint', EMAIL: 'commit-lint@example.invalid' };
  const env = { ...process.env };
  for (const role of ['AUTHOR', 'COMMITTER']) {
    env[`GIT_${role}_NAME`] = identity.NAME;
    env[`GIT_${role}_EMAIL`] = identity.EMAIL;
  }
  const sha = execFileSync('git', ['commit-tree', `${head}^{tree}`, '-p', mergeBase, '-F', '-'], {
    encoding: 'utf8',
    input: message,
    env
  }).trim();
  return { from: mergeBase, to: sha };
}

/** nx release 的升版配置：nx 默认的 conventional commit types 加上 nx.json 里的。 */
function semverConfig(nxJson) {
  const conventional = nxJson.release?.conventionalCommits ?? {};
  return {
    useCommitScope: conventional.useCommitScope ?? true,
    types: { ...conventionalCommits.DEFAULT_CONVENTIONAL_COMMITS_CONFIG.types, ...conventional.types }
  };
}

/** 一条提交的问题；没有问题时为空。 */
function commitProblems({ commit, relevant, bumps, touched, config }) {
  const problems = [];
  const label = `${commit.shortHash} ${commit.message}`;
  const intent = headerIntent(commit.message);
  const parsed = nxGit.parseConventionalCommitsMessage(commit.message);
  const mismatch =
    intent !== null &&
    (parsed.type !== intent.type || parsed.scope !== intent.scope || parsed.breaking !== intent.breaking);
  if (mismatch) {
    problems.push(
      `${label}: nx 把标题解析成 type=${parsed.type} scope=${parsed.scope}${parsed.breaking ? ' !' : ''}，和标题本身不一致` +
        '（描述里再出现 "): " 会让 nx 的 scope 一路吞到那里，! 跟着丢失）——改写描述'
    );
  }
  const actual = Math.max(0, ...[...bumps.values()].map(level => level ?? 0));
  const breaking = commit.isBreaking || Boolean(intent?.breaking);
  const due = breaking ? LEVELS.major : (LEVELS[config.types[commit.type]?.semverBump] ?? 0);
  const affected = [...relevant.keys()];
  if (touched.length > 0 && due >= LEVELS.minor && actual < due) {
    problems.push(
      `${label}: 改了发布包 ${touched.join('、')}，按类型应升 ${LEVEL_NAMES[due]}，nx 只会升 ${LEVEL_NAMES[actual]}` +
        `——scope 改成实际受影响的发布包（${affected.join(' / ') || '无'}）之一，或者拆分提交`
    );
  }
  if (touched.length === 0 && actual > 0) {
    problems.push(
      `${label}: 没有改发布包的文件，nx 却会让 ${affected.join('、')} 升 ${LEVEL_NAMES[actual]}` +
        '（根依赖、nx 插件、锁文件、nx.json / tsconfig.base.json 这类改动会被 nx 算成影响全部项目）' +
        '——改用不触发升版的 type（chore / build / ci / docs / test / refactor …），或者拆分提交'
    );
  }
  return problems;
}

/**
 * 区间里每条提交按 nx release 的计算核对升版。
 * @param {{ from: string, to: string }} range getGitDiff 的区间（from 不含、to 含）
 * @returns {Promise<string[]>} 问题说明，每条带提交短 hash 与标题
 */
export async function releaseBumpProblems({ from, to }) {
  const graph = await projectGraphModule.createProjectGraphAsync({ exitOnError: true });
  const nxJson = nxJsonModule.readNxJson();
  const releaseProjects = matching.findMatchingProjects(nxJson.release.projects, graph.nodes);
  const roots = releaseProjects.map(name => [name, `${graph.nodes[name].data.root}/`]);
  const config = semverConfig(nxJson);
  const releaseGraph = {
    resolveAffectedFilesPerCommitInProjectGraph:
      releaseGraphModule.ReleaseGraph.prototype.resolveAffectedFilesPerCommitInProjectGraph.bind({
        affectedGraphPerCommit: new Map()
      })
  };
  // 不传 release 提交模板：nx 会跳过自动发版提交，那些提交是 chore，本来也不升版
  const nxReleaseConfig = { git: {}, version: { git: {} }, changelog: { git: {} } };
  const problems = [];
  for (const commit of nxGit.parseCommits(await nxGit.getGitDiff(from, to))) {
    const relevant = await nxShared.getCommitsRelevantToProjects(
      graph,
      [commit],
      releaseProjects,
      nxReleaseConfig,
      releaseGraph,
      releaseProjects
    );
    const bumps = nxSemver.determineSemverChange(relevant, config);
    const touched = roots
      .filter(([, root]) => commit.affectedFiles.some(file => file.startsWith(root)))
      .map(([name]) => name);
    problems.push(...commitProblems({ commit, relevant, bumps, touched, config }));
  }
  return problems;
}
