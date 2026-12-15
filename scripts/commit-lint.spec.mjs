import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import conventionalCommits from 'nx/src/command-line/release/config/conventional-commits.js';
import nxGit from 'nx/src/command-line/release/utils/git.js';

import { COMMIT_SCOPES, COMMIT_TYPES } from './commit-convention.mjs';
import {
  ALLOWED_PREFIXES,
  buildSubjectRegex,
  parseCommitLog,
  parseFilesRange,
  parseMessage,
  parseRange,
  releaseScopeProblems,
  validateCommitMessage,
  visualizeWhitespace
} from './commit-lint.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const config = { types: COMMIT_TYPES, scopes: COMMIT_SCOPES };
const ok = message => validateCommitMessage(message, config).ok;

test('type(scope): subject 通过，带 ! 的破坏性改动、Dependabot 的 chore(deps) 也通过', () => {
  assert.equal(ok('feat(rxdb-plugin-bom): 支持替代组'), true);
  assert.equal(ok('fix(rxdb-plugin-bom-react)!: 改名 useBomView'), true);
  assert.equal(ok('chore(release): publish 0.0.30'), true);
  assert.equal(ok('chore(deps): bump the actions group across 1 directory with 2 updates'), true);
  assert.equal(ok('docs(requirements): 补模板\n\n正文随便写'), true);
});

// nx 的 ConventionalCommitRegex 要求冒号后紧跟一个 ASCII 空格；否则整条提交归 __INVALID__：不升版，! 也丢失。
test('冒号后必须恰好一个 ASCII 空格：没有空格、制表符、全角空格、两个空格都拒', () => {
  assert.equal(ok('feat(aiao-bom):支持替代组'), false);
  assert.equal(ok('feat(aiao-bom):\t支持替代组'), false);
  assert.equal(ok('feat(aiao-bom):\u3000支持替代组'), false);
  assert.equal(ok('feat(aiao-bom):  支持替代组'), false);
});

test('缺 scope、scope 或 type 不在清单、前后缀杂质都被拒', () => {
  assert.equal(ok('docs: 没有 scope'), false);
  assert.equal(ok('feat(rxdb): rxdb 的包名不是本仓库的 scope'), false);
  assert.equal(ok('feature(aiao-bom): type 拼错'), false);
  assert.equal(ok('[skip ci] fix(aiao-bom): 前缀杂质'), false);
  assert.equal(ok('fix(aiao-bom): '), false);
});

// rxdb 的 wip / Release 例外是给 husky 本地中间提交留的（squash 后不进 main）；本仓库用 merge commit，
// 分支提交原样进 main，只保留 GitHub「Revert」按钮生成的 `Revert "…"`。
test('前缀例外只有 GitHub 生成的 Revert "…"', () => {
  assert.deepEqual(ALLOWED_PREFIXES, ['Revert "']);
  assert.equal(ok('Revert "feat(aiao-bom): x"\n\nThis reverts commit abc.'), true);
  assert.equal(ok('Revert the cache change'), false);
  assert.equal(ok('wip: 占位'), false);
  assert.equal(ok('WIP 支持替代组'), false);
  assert.equal(ok('Release 0.0.30'), false);
  assert.equal(ok("Merge branch 'main' into chore/x"), false);
});

test('失败时带回首行，空白可视化方便看出全角与制表符', () => {
  assert.deepEqual(validateCommitMessage('bad title\nbody', config), { ok: false, firstLine: 'bad title' });
  assert.equal(visualizeWhitespace('a b\tc'), 'a·b→c');
});

test('scope 用非捕获组、整行锚定', () => {
  const regex = buildSubjectRegex([{ value: 'fix' }], [{ value: 'a.b' }]);
  assert.equal(regex.test('fix(a.b): x'), true);
  assert.equal(regex.test('fix(aXb): x'), false);
});

test('--message / --range 两种写法都能解析，缺值报错', () => {
  assert.equal(parseMessage(['node', 'x', '--message=feat(aiao-bom): t']), 'feat(aiao-bom): t');
  assert.equal(parseRange(['node', 'x', '--range', 'a..b']), 'a..b');
  assert.equal(parseRange(['node', 'x']), null);
  assert.throws(() => parseMessage(['node', 'x', '--message']), /--message 需要一个参数/);
  assert.equal(parseFilesRange(['node', 'x', '--files-range=a...b']), 'a...b');
});

test('--message 必须同时给 --files-range：PR 标题要按整个 PR 改动的文件核对', () => {
  const run = (...args) =>
    spawnSync(process.execPath, [path.join(ROOT, 'scripts/commit-lint.mjs'), ...args], { cwd: ROOT, encoding: 'utf8' });
  const missing = run('--message=chore(repo): x');
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /--message 必须同时给 --files-range/);
  // 空区间（HEAD...HEAD）没有改动文件：只校验格式
  assert.equal(run('--message=feat(aiao-bom): x', '--files-range=HEAD...HEAD').status, 0);
});

test('git log 以 NUL 分隔解析，多行正文不被拆开，空 message 不吞 sha', () => {
  const raw = `${'a'.repeat(40)} feat(aiao-bom): x\n\nbody\0${'b'.repeat(40)}\0`;
  assert.deepEqual(parseCommitLog(raw), [
    { sha: 'a'.repeat(40), message: 'feat(aiao-bom): x\n\nbody' },
    { sha: 'b'.repeat(40), message: '' }
  ]);
});

// main 上的提交标题决定 nx release 怎么升版：lint 放行的 type 必须是 nx 认识的 type，
// 否则合进 main 的提交会被 nx 归为 __INVALID__（不升版、changelog 进「Uncategorized」）。
test('type 清单与 nx release 的 conventionalCommits（默认 + nx.json 配置）一致', () => {
  const nxJson = JSON.parse(readFileSync(path.join(ROOT, 'nx.json'), 'utf8'));
  const known = new Set([
    ...Object.keys(conventionalCommits.DEFAULT_CONVENTIONAL_COMMITS_CONFIG.types),
    ...Object.keys(nxJson.release.conventionalCommits?.types ?? {})
  ]);
  known.delete('__INVALID__');
  assert.deepEqual(COMMIT_TYPES.map(type => type.value).sort(), [...known].sort());
});

test('每个 Nx 项目名都是可用 scope（新增项目时一并登记）', () => {
  const scopes = new Set(COMMIT_SCOPES.map(scope => scope.value));
  const projectNames = [];
  for (const parent of ['apps', 'packages', 'modules']) {
    for (const entry of readdirSync(path.join(ROOT, parent))) {
      const projectJson = path.join(ROOT, parent, entry, 'project.json');
      const packageJson = path.join(ROOT, parent, entry, 'package.json');
      if (existsSync(projectJson)) projectNames.push(JSON.parse(readFileSync(projectJson, 'utf8')).name);
      else if (existsSync(packageJson)) projectNames.push(JSON.parse(readFileSync(packageJson, 'utf8')).nx?.name);
    }
  }
  for (const dir of ['benchmarks', 'scripts']) {
    projectNames.push(JSON.parse(readFileSync(path.join(ROOT, dir, 'project.json'), 'utf8')).name);
  }
  for (const name of projectNames.filter(Boolean)) assert.ok(scopes.has(name), `scope 清单缺少 Nx 项目 ${name}`);
});

// lint 放行的标题，nx 必须解析出同一个 type 与破坏性标记；lint 拒绝的格式，nx 也解析不出合法 type。
const SAMPLES = [
  ['feat(rxdb-plugin-bom): 支持替代组', 'feat', false],
  ['fix(aiao-bom)!: 改名', 'fix', true],
  ['feat(repo)!: 三框架绑定同时改名', 'feat', true],
  ['chore(deps): bump vite from 8.4.2 to 8.5.0', 'chore', false],
  ['cleanup(scripts): 去掉死代码', 'cleanup', false]
];

test('lint 放行的标题与 nx 的 conventional commit 解析一致', () => {
  for (const [title, type, breaking] of SAMPLES) {
    assert.equal(ok(title), true, title);
    const parsed = nxGit.parseConventionalCommitsMessage(title);
    assert.deepEqual([parsed.type, parsed.breaking], [type, breaking], title);
  }
  for (const title of ['feat(aiao-bom):x', 'wip: x', 'Release 0.0.30']) {
    assert.equal(ok(title), false, title);
    const { type } = nxGit.parseConventionalCommitsMessage(title);
    assert.ok(type === '__INVALID__' || !COMMIT_TYPES.some(known => known.value === type), title);
  }
});

// nx 默认 useCommitScope=true（本仓库沿用）：scope 不是发布组项目的提交，即使改了包也只算「间接相关」，最多升 patch。
// 所以改了发布包的 feat / 破坏性提交必须写发布包 scope，否则 lint 与 nx 的升版判断对不上。
test('改了发布包的 feat 或 ! 提交，scope 必须是四个发布包之一', () => {
  const pkgFiles = ['packages/rxdb-plugin-bom-react/src/index.ts', 'apps/aiao-bom/src/main.ts'];
  assert.deepEqual(releaseScopeProblems('feat(rxdb-plugin-bom-react): 新增绑定', pkgFiles), []);
  assert.deepEqual(releaseScopeProblems('fix(rxdb-plugin-bom)!: 改名', ['packages/rxdb-plugin-bom/src/x.ts']), []);
  assert.deepEqual(releaseScopeProblems('fix(repo): 修三端绑定', pkgFiles), []);
  assert.deepEqual(releaseScopeProblems('docs(repo): 改 README', ['packages/rxdb-plugin-bom/README.md']), []);
  assert.match(
    releaseScopeProblems('feat(repo): 三端绑定同时新增', pkgFiles).join('\n'),
    /改了发布包的 feat \/ 破坏性提交，scope 必须是发布包/
  );
  assert.match(releaseScopeProblems('fix(aiao-bom)!: 改名', pkgFiles).join('\n'), /scope 必须是发布包/);
});

// nx.json、tsconfig.base.json 的任何改动都被 nx 算成影响全部项目：非发布包 scope 的 fix / feat / ! 会让四个包
// 在没有包改动时升版。这类提交 type 只能是不升版的那几类。
test('只改全局文件（nx.json、tsconfig.base.json）的升版类提交被拒，scope 是发布包或 type 不升版时放行', () => {
  assert.match(releaseScopeProblems('fix(scripts): 改 nx.json', ['nx.json', 'scripts/x.mjs']).join('\n'), /nx\.json/);
  assert.match(
    releaseScopeProblems('feat(aiao-bom)!: 改 tsconfig', ['tsconfig.base.json']).join('\n'),
    /会让四个发布包都升版/
  );
  assert.deepEqual(releaseScopeProblems('chore(repo): 改 nx.json', ['nx.json']), []);
  assert.deepEqual(releaseScopeProblems('ci(ci): 改 nx.json', ['nx.json']), []);
  assert.deepEqual(releaseScopeProblems('fix(rxdb-plugin-bom): 调整 paths', ['tsconfig.base.json']), []);
  // 锁文件与根 package.json 交给 nx 的 projectsAffectedByDependencyUpdates: auto，按依赖是否真的变了判断，不在此列
  assert.deepEqual(
    releaseScopeProblems('feat(aiao-bom)!: 换路由库', ['pnpm-lock.yaml', 'package.json', 'apps/aiao-bom/src/main.ts']),
    []
  );
});

test('升版类 type 与 nx release 配置一致：semverBump 不是 none 的只有 feat、fix', () => {
  const nxJson = JSON.parse(readFileSync(path.join(ROOT, 'nx.json'), 'utf8'));
  const types = {
    ...conventionalCommits.DEFAULT_CONVENTIONAL_COMMITS_CONFIG.types,
    ...nxJson.release.conventionalCommits.types
  };
  const bumping = Object.entries(types)
    .filter(([, value]) => value.semverBump !== 'none')
    .map(([key]) => key);
  assert.deepEqual(bumping.sort(), ['feat', 'fix']);
  assert.equal(nxJson.release.conventionalCommits.useCommitScope, undefined, '沿用 nx 默认的 useCommitScope=true');
});
