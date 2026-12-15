/**
 * nx release 升版判定的端到端回归。
 *
 * 在临时仓库里造真实的提交，走 nx 自己的「文件 → 项目」映射（nx affected 同一套逻辑）和本仓库 nx.json 的 release
 * 配置，用 `releaseVersion` dry-run 拿四个发布包（固定分组）的新版本。不手工构造 relevantCommits：哪些根目录文件被 nx
 * 算成影响全部项目、锁文件改动怎么映射到项目，都以 nx 的实际结果为准。
 *
 * 每个场景同时核对 `releaseScopeProblems`：发布包会在没有包改动时升版，或者破坏性改动被压成 patch 的提交，lint 必须拒绝；
 * 正常的提交 lint 必须放行。nx 默认 useCommitScope=true（本仓库沿用），false 下的对照场景记录了没选它的原因。
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { RELEASE_SCOPES, releaseScopeProblems } from './commit-lint.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const BASE_VERSION = '0.0.29';
const NX_ENV = { ...process.env, NX_DAEMON: 'false', NX_NO_CLOUD: 'true', NX_TUI: 'false', NX_SKIP_NX_CACHE: 'true' };

// 子进程里跑 nx 自己的 releaseVersion（dry-run 不执行 preVersionCommand，不写文件），只输出新版本
const RELEASE_VERSION = `
import { releaseVersion } from 'nx/release';
const { projectsVersionData } = await releaseVersion({ dryRun: true, verbose: false, gitCommit: false, gitTag: false, stageChanges: false });
console.log('@@' + JSON.stringify(Object.fromEntries(Object.entries(projectsVersionData).map(([name, data]) => [name, data.newVersion]))));
`;

let dir;
const git = (...args) =>
  execFileSync(
    'git',
    [
      '-c',
      'init.defaultBranch=main',
      '-c',
      'user.name=nx-release-bump',
      '-c',
      'user.email=nx-release-bump@example.invalid',
      ...args
    ],
    {
      cwd: dir,
      encoding: 'utf8'
    }
  );
const file = name => path.join(dir, name);
const edit = (name, replace) => {
  const before = readFileSync(file(name), 'utf8');
  const after = replace(before);
  assert.notEqual(after, before, `${name} 没有改动`);
  writeFileSync(file(name), after);
};

/** 改锁文件里某个包的 integrity：锁文件仍然合法，nx 解析前后两版能定位到具体是哪个包变了。 */
const touchLockEntry = name =>
  edit('pnpm-lock.yaml', lock =>
    lock.replace(
      new RegExp(`(\\n  ${name}@[^:(\\s]+:\\n    resolution: \\{integrity: sha512-)(\\w)`),
      (_, head, char) => head + (char === 'A' ? 'B' : 'A')
    )
  );

before(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'nx-release-bump-'));
  // 基线是工作区的当前内容：HEAD 的文件加上未提交的改动
  execFileSync('tar', ['-x', '-C', dir], {
    input: execFileSync('git', ['archive', 'HEAD'], { cwd: ROOT, maxBuffer: 1 << 30 })
  });
  const diff = execFileSync('git', ['diff', 'HEAD', '--binary'], { cwd: ROOT, maxBuffer: 1 << 30 });
  git('init', '-q');
  if (diff.length > 0) execFileSync('git', ['apply'], { cwd: dir, input: diff });
  writeFileSync(file('.git/info/exclude'), '/node_modules\n/.nx/\n');
  // dry-run 也会执行 preVersionCommand（构建四个包）。构建不影响升版判定，基线里去掉它，只把构建产物里 nx 要读的
  // package.json 放到 dist/packages/<包>/（被 .gitignore 忽略，不进提交）
  edit('nx.json', text => text.replace(/\n\s*"preVersionCommand": "[^"]*",/, ''));
  for (const name of RELEASE_SCOPES) {
    mkdirSync(file(`dist/packages/${name}`), { recursive: true });
    copyFileSync(file(`packages/${name}/package.json`), file(`dist/packages/${name}/package.json`));
  }
  symlinkSync(path.join(ROOT, 'node_modules'), file('node_modules'));
  git('add', '-A');
  git('commit', '-q', '-m', 'chore(repo): 基线');
  git('branch', 'base');
  // 对照组：同一基线改成 useCommitScope=false（chore 不升版，只用来当起点）
  edit('nx.json', text =>
    text.replace('"conventionalCommits": {', '"conventionalCommits": {\n      "useCommitScope": false,')
  );
  git('commit', '-q', '-am', 'chore(repo): 对照组 useCommitScope=false');
  git('branch', 'base-false');
  // 对照组：同一基线去掉 projectsAffectedByDependencyUpdates=auto，回到 nx 默认的 'all'
  git('checkout', '-q', '--detach', 'base');
  edit('nx.json', text => text.replace(/\n {2}"pluginsConfig": \{[^}]*\}\n {2}\},/, ''));
  git('commit', '-q', '-am', 'chore(repo): 对照组 projectsAffectedByDependencyUpdates=all');
  git('branch', 'base-all');
});

after(() => {
  // 只删自己建的临时目录；node_modules 是符号链接，rm 不跟随
  if (dir) rmSync(dir, { recursive: true, force: true });
});

/**
 * 从基线造一个提交，返回四个发布包的新版本（固定分组，四个相同；没有升版是 null）。
 * @param {{ base?: string, message: string, change: () => void }} options 基线分支、提交文案、文件改动
 */
function bump({ base = 'base', message, change }) {
  git('checkout', '-q', '--detach', base);
  git('tag', '-f', `v${BASE_VERSION}`, base);
  change();
  git('add', '-A');
  git('commit', '-q', '-m', message);
  const files = git('diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD').split('\n').filter(Boolean);
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', RELEASE_VERSION], {
    cwd: dir,
    encoding: 'utf8',
    env: NX_ENV,
    maxBuffer: 1 << 26
  });
  const line = output.split('\n').find(text => text.startsWith('@@'));
  assert.ok(line, `releaseVersion 没有输出结果：\n${output}`);
  const versions = JSON.parse(line.slice(2));
  assert.deepEqual(Object.keys(versions).sort(), [...RELEASE_SCOPES].sort());
  const distinct = [...new Set(Object.values(versions))];
  assert.equal(distinct.length, 1, `固定分组四个包应同版本：${JSON.stringify(versions)}`);
  return { version: distinct[0], lint: releaseScopeProblems(message, files) };
}

const appendLine = (name, line) => () => appendFileSync(file(name), `${line}\n`);

const SCENARIOS = [
  // 只改应用 / CI / 非全局的根文件：发布包不受影响，type 是什么都不升版
  {
    title: '只改应用的破坏性提交',
    message: 'feat(aiao-bom)!: 移除旧路由',
    change: appendLine('apps/aiao-bom/src/main.ts', '// x'),
    version: null
  },
  {
    title: '只改 CI',
    message: 'fix(ci): 调整缓存',
    change: appendLine('.github/workflows/ci.yml', '# x'),
    version: null
  },
  {
    title: '只改根 eslint 配置与 README（nx 不把它们算全局）',
    message: 'fix(repo): 调整 lint 配置',
    change: () => {
      appendFileSync(file('eslint.config.mjs'), '// x\n');
      appendFileSync(file('README.md'), '\nx\n');
    },
    version: null
  },
  // nx.json、tsconfig.base.json 影响全部项目：不升版的 type 没事，升版类 type 会让四个包在没有包改动时升 patch，lint 拒绝
  {
    title: '改 nx.json 的 chore',
    message: 'chore(repo): 调整 nx 配置',
    change: () =>
      edit('nx.json', text =>
        text.replace('"createRelease": false', '"createRelease": false,\n      "renderOptions": {}')
      ),
    version: null
  },
  {
    title: '改 nx.json 的 fix（lint 拒绝）',
    message: 'fix(scripts): 调整 nx 配置',
    change: () =>
      edit('nx.json', text =>
        text.replace('"createRelease": false', '"createRelease": false,\n      "renderOptions": {}')
      ),
    version: '0.0.30',
    rejected: true
  },
  {
    title: '改 tsconfig.base.json 的破坏性提交（scope 不是发布包，压成 patch；lint 拒绝）',
    message: 'feat(repo)!: 收紧编译选项',
    change: () =>
      edit('tsconfig.base.json', text =>
        text.replace('"compilerOptions": {', '"compilerOptions": {\n    "noImplicitOverride": true,')
      ),
    version: '0.0.30',
    rejected: true
  },
  // 锁文件：projectsAffectedByDependencyUpdates=auto，只影响依赖确实变了的项目
  {
    title: '锁文件只动了应用依赖',
    message: 'fix(deps): 升级 wrangler',
    change: () => touchLockEntry('wrangler'),
    version: null
  },
  {
    title: '锁文件动了发布包的依赖（fix）',
    message: 'fix(deps): 升级 rxjs',
    change: () => touchLockEntry('rxjs'),
    version: '0.0.30'
  },
  {
    title: '锁文件动了发布包的依赖（chore）',
    message: 'chore(deps): 升级 rxjs',
    change: () => touchLockEntry('rxjs'),
    version: null
  },
  {
    title: '对照 all：锁文件只动了应用依赖也让四个包升版',
    base: 'base-all',
    message: 'fix(deps): 升级 wrangler',
    change: () => touchLockEntry('wrangler'),
    version: '0.0.30'
  },
  // 改包文件：0.x 下 feat 升 patch、破坏性升 minor（adjustSemverBumpsForZeroMajorVersion 默认 true）
  {
    title: '改包文件的 feat',
    message: 'feat(rxdb-plugin-bom-react): 新增导出',
    change: appendLine('packages/rxdb-plugin-bom-react/src/index.ts', 'export const extra = 1;'),
    version: '0.0.30'
  },
  {
    title: '改包文件的破坏性提交',
    message: 'fix(rxdb-plugin-bom)!: 改名',
    change: appendLine('packages/rxdb-plugin-bom/src/index.ts', 'export const renamed = 1;'),
    version: '0.1.0'
  },
  {
    title: '改包文件但 scope 不是发布包的破坏性提交（压成 patch；lint 拒绝）',
    message: 'fix(repo)!: 三端一起改名',
    change: appendLine('packages/rxdb-plugin-bom/src/index.ts', 'export const renamed = 1;'),
    version: '0.0.30',
    rejected: true
  },
  // 对照组 useCommitScope=false：跨包 scope 的破坏性改动能升 minor，但碰了全局文件的应用提交会让四个包整类型升版
  {
    title: '对照 false：改包文件但 scope 不是发布包的破坏性提交升 minor',
    base: 'base-false',
    message: 'fix(repo)!: 三端一起改名',
    change: appendLine('packages/rxdb-plugin-bom/src/index.ts', 'export const renamed = 1;'),
    version: '0.1.0',
    rejected: true
  },
  {
    title: '对照 false：只改应用和 nx.json 的破坏性提交让四个包升 minor',
    base: 'base-false',
    message: 'feat(aiao-bom)!: 移除旧路由并调整 nx 配置',
    change: () => {
      appendFileSync(file('apps/aiao-bom/src/main.ts'), '// x\n');
      edit('nx.json', text =>
        text.replace('"createRelease": false', '"createRelease": false,\n      "renderOptions": {}')
      );
    },
    version: '0.1.0',
    rejected: true
  }
];

for (const scenario of SCENARIOS) {
  test(`${scenario.title} → ${scenario.version ?? '不升版'}`, () => {
    const { version, lint } = bump(scenario);
    assert.equal(version, scenario.version);
    if (scenario.rejected) assert.notDeepEqual(lint, [], 'commit-lint 应拒绝这条提交');
    else assert.deepEqual(lint, []);
  });
}
