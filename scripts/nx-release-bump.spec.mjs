/**
 * nx release 升版判定的端到端回归。
 *
 * 在临时仓库里造真实的提交，走 nx 自己的「文件 → 项目」映射（nx affected 同一套逻辑）和本仓库 nx.json 的 release
 * 配置，用 `releaseVersion` dry-run 拿四个发布包（固定分组）的新版本。不手工构造 relevantCommits：哪些根目录文件被 nx
 * 算成影响全部项目、锁文件改动怎么映射到项目，都以 nx 的实际结果为准。
 *
 * 每个场景同时在临时仓库里跑 commit-lint（`--range`；squash 场景另跑 `--message` + `--files-range`），断言它的结论和
 * releaseVersion 一致：lint 拒绝，当且仅当 nx 给出的版本不等于「按提交类型应得的版本」——改了包文件时按 type /
 * `!` / `BREAKING CHANGE:` 应得的幅度，没改包文件时不升版。主矩阵从 v1.0.0 起算，避开 0.x 的降级，版本直接反映
 * nx 的升版幅度；0.x 的降级规则单独一组。nx 默认 useCommitScope=true（本仓库沿用），false / all 两组对照记录了
 * 没选它们的原因，lint 也跟着对照组的 nx.json 走。
 */

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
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

import { squashMessage } from './release-bump-lint.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const RELEASE_PACKAGES = ['rxdb-plugin-bom', 'rxdb-plugin-bom-angular', 'rxdb-plugin-bom-react', 'rxdb-plugin-bom-vue'];
const NX_ENV = { ...process.env, NX_DAEMON: 'false', NX_NO_CLOUD: 'true', NX_TUI: 'false', NX_SKIP_NX_CACHE: 'true' };

// 子进程里跑 nx 自己的 releaseVersion（dry-run 不执行 preVersionCommand，不写文件），只输出新版本
const RELEASE_VERSION = `
import { releaseVersion } from 'nx/release';
const { projectsVersionData } = await releaseVersion({ dryRun: true, verbose: false, gitCommit: false, gitTag: false, stageChanges: false });
console.log('@@' + JSON.stringify(Object.fromEntries(Object.entries(projectsVersionData).map(([name, data]) => [name, data.newVersion]))));
`;

let dir;
const git = (...args) => {
  const options = typeof args.at(-1) === 'object' ? args.pop() : {};
  return execFileSync(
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
    { cwd: dir, encoding: 'utf8', ...options }
  );
};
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
  // 基线是工作区的当前内容：HEAD 的文件加上未提交的改动与未跟踪的新文件
  execFileSync('tar', ['-x', '-C', dir], {
    input: execFileSync('git', ['archive', 'HEAD'], { cwd: ROOT, maxBuffer: 1 << 30 })
  });
  const diff = execFileSync('git', ['diff', 'HEAD', '--binary'], { cwd: ROOT, maxBuffer: 1 << 30 });
  git('init', '-q');
  if (diff.length > 0) execFileSync('git', ['apply'], { cwd: dir, input: diff });
  // 还没加进 git 的新文件也带上（本地开发时新写的脚本）
  const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '-z'], {
    cwd: ROOT,
    encoding: 'utf8'
  });
  for (const name of untracked.split('\0').filter(Boolean)) {
    mkdirSync(path.dirname(file(name)), { recursive: true });
    copyFileSync(path.join(ROOT, name), file(name));
  }
  writeFileSync(file('.git/info/exclude'), '/node_modules\n/.nx/\n');
  // dry-run 也会执行 preVersionCommand（构建四个包）。构建不影响升版判定，基线里去掉它，只把构建产物里 nx 要读的
  // package.json 放到 dist/packages/<包>/（被 .gitignore 忽略，不进提交）
  edit('nx.json', text => text.replace(/\n\s*"preVersionCommand": "[^"]*",/, ''));
  for (const name of RELEASE_PACKAGES) {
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

/** 从 base 起依次提交 commits，返回改动的文件。 */
function commitAll(base, tag, commits) {
  git('checkout', '-q', '--detach', base);
  // 只留这一个版本 tag：nx 取最新的版本 tag 作为当前版本
  for (const old of git('tag', '--list').split('\n').filter(Boolean)) git('tag', '-d', old);
  git('tag', tag, base);
  for (const { message, change } of commits) {
    change();
    git('add', '-A');
    git('commit', '-q', '-F', '-', { input: message });
  }
  return git('diff', '--name-only', `${tag}..HEAD`).split('\n').filter(Boolean);
}

/** nx 自己的 releaseVersion dry-run：四个发布包（固定分组，四个相同）的新版本，没有升版是 null。 */
function releaseVersion() {
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', RELEASE_VERSION], {
    cwd: dir,
    encoding: 'utf8',
    env: NX_ENV,
    maxBuffer: 1 << 26
  });
  const line = output.split('\n').find(text => text.startsWith('@@'));
  assert.ok(line, `releaseVersion 没有输出结果：\n${output}`);
  const versions = JSON.parse(line.slice(2));
  assert.deepEqual(Object.keys(versions).sort(), [...RELEASE_PACKAGES].sort());
  const distinct = [...new Set(Object.values(versions))];
  assert.equal(distinct.length, 1, `固定分组四个包应同版本：${JSON.stringify(versions)}`);
  return distinct[0];
}

/** 在临时仓库里跑 commit-lint，返回是否拒绝与输出。 */
function lint(...args) {
  const result = spawnSync(process.execPath, ['scripts/commit-lint.mjs', ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: NX_ENV
  });
  assert.ok(
    result.status === 0 || result.status === 1,
    `commit-lint 异常退出（${result.status}）：\n${result.stdout}\n${result.stderr}`
  );
  return { rejected: result.status === 1, output: result.stdout };
}

const BUMPED = { 3: '2.0.0', 2: '1.1.0', 1: '1.0.1', 0: null };
/** 从 v1.0.0 起，按提交类型应得的版本：改了包文件时按 type / ! / BREAKING CHANGE，没改包文件时不升版。 */
function dueVersion(messages, files) {
  const touched = files.some(name => RELEASE_PACKAGES.some(pkg => name.startsWith(`packages/${pkg}/`)));
  if (!touched) return null;
  const levels = messages.map(message => {
    const header = /^(?<type>[^\s():!]+)\([^)]+\)(?<breaking>!)?: /.exec(message);
    if (header?.groups.breaking || message.includes('BREAKING CHANGE:')) return 3;
    return { feat: 2, fix: 1 }[header?.groups.type] ?? 0;
  });
  return BUMPED[Math.max(...levels)];
}

const append = (name, line) => () => appendFileSync(file(name), `${line}\n`);
const nxJsonTweak = () =>
  edit('nx.json', text => text.replace('"createRelease": false', '"createRelease": false,\n      "renderOptions": {}'));
const dropRootDependency = name => () =>
  edit('package.json', text => text.replace(new RegExp(`\\n\\s*"${name}": "[^"]*",`), ''));
const bumpRootDependency = (name, version) => () =>
  edit('package.json', text => text.replace(new RegExp(`("${name}": ")[^"]*"`), `$1${version}"`));
/** 从锁文件的 packages 一节删掉一个包（nx 解析新旧两版时，这个包在新的项目图里找不到）。 */
const dropLockPackage = name => () =>
  edit('pnpm-lock.yaml', lock =>
    lock
      // packages 与 snapshots 两节里的条目
      .replace(new RegExp(`\\n  ${name}@[^\\n]*:\\n(?:    .*\\n)+`, 'g'), '\n')
      // importers 里的引用
      .replace(new RegExp(`\\n {6}${name}:\\n {8}specifier: .*\\n {8}version: .*`, 'g'), '')
  );

// 主矩阵：v1.0.0 起算。rejected 是 lint 的结论，必须等于「nx 的版本 ≠ 应得的版本」。
const SCENARIOS = [
  {
    title: '只改应用的破坏性提交',
    message: 'feat(aiao-bom)!: 移除旧路由',
    change: append('apps/aiao-bom/src/main.ts', '// x'),
    version: null
  },
  { title: '只改 CI', message: 'fix(ci): 调整缓存', change: append('.github/workflows/ci.yml', '# x'), version: null },
  {
    title: '只改根 eslint 配置与 README（nx 不把它们算全局）',
    message: 'fix(repo): 调整 lint 配置',
    change: () => {
      appendFileSync(file('eslint.config.mjs'), '// x\n');
      appendFileSync(file('README.md'), '\nx\n');
    },
    version: null
  },
  { title: '改 nx.json 的 chore', message: 'chore(repo): 调整 nx 配置', change: nxJsonTweak, version: null },
  {
    title: '改 nx.json 的 fix',
    message: 'fix(scripts): 调整 nx 配置',
    change: nxJsonTweak,
    version: '1.0.1',
    rejected: true
  },
  {
    title: '改 tsconfig.base.json 的破坏性提交',
    message: 'feat(repo)!: 收紧编译选项',
    change: () =>
      edit('tsconfig.base.json', text =>
        text.replace('"compilerOptions": {', '"compilerOptions": {\n    "noImplicitOverride": true,')
      ),
    version: '1.0.1',
    rejected: true
  },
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
    version: '1.0.1',
    rejected: true
  },
  {
    title: '锁文件动了发布包的依赖（chore）',
    message: 'chore(deps): 升级 rxjs',
    change: () => touchLockEntry('rxjs'),
    version: null
  },
  {
    title: '改包文件的 feat',
    message: 'feat(rxdb-plugin-bom-react): 新增导出',
    change: append('packages/rxdb-plugin-bom-react/src/index.ts', 'export const extra = 1;'),
    version: '1.1.0'
  },
  {
    title: '改包文件的破坏性提交',
    message: 'fix(rxdb-plugin-bom)!: 改名',
    change: append('packages/rxdb-plugin-bom/src/index.ts', 'export const renamed = 1;'),
    version: '2.0.0'
  },
  {
    title: '改包文件但 scope 不是发布包的破坏性提交',
    message: 'fix(repo)!: 三端一起改名',
    change: append('packages/rxdb-plugin-bom/src/index.ts', 'export const renamed = 1;'),
    version: '1.0.1',
    rejected: true
  },
  {
    title: '正文里的 BREAKING CHANGE，scope 是受影响的包',
    message: 'fix(rxdb-plugin-bom): 改名\n\nBREAKING CHANGE: 旧名删除',
    change: append('packages/rxdb-plugin-bom/src/index.ts', 'export const renamed = 1;'),
    version: '2.0.0'
  },
  {
    title: '正文里的 BREAKING CHANGE，scope 不是发布包',
    message: 'fix(repo): 改名\n\nBREAKING CHANGE: 旧名删除',
    change: append('packages/rxdb-plugin-bom/src/index.ts', 'export const renamed = 1;'),
    version: '1.0.1',
    rejected: true
  },
  {
    title: '描述里再出现 ): ，nx 的贪婪 scope 吞掉 !',
    message: 'fix(rxdb-plugin-bom)!: 修 explode(): 返回值',
    change: append('packages/rxdb-plugin-bom/src/index.ts', 'export const explode = 1;'),
    version: '1.0.1',
    rejected: true,
    output: /nx 把标题解析成 type=fix scope=rxdb-plugin-bom\)!: 修 explode\(，和标题本身不一致/
  },
  {
    title: 'scope 是发布包但不是实际受影响的包',
    message: 'fix(rxdb-plugin-bom)!: 绑定改名',
    change: append('packages/rxdb-plugin-bom-react/src/index.ts', 'export const renamed = 1;'),
    version: '1.0.1',
    rejected: true
  },
  {
    title: '删除根依赖（chore）',
    message: 'chore(deps): 删除 happy-dom',
    change: dropRootDependency('happy-dom'),
    version: null
  },
  {
    title: '删除根依赖（fix）',
    message: 'fix(deps): 删除 happy-dom',
    change: dropRootDependency('happy-dom'),
    version: '1.0.1',
    rejected: true
  },
  {
    title: '升级 nx 插件 @nx/vite（chore）',
    message: 'chore(deps): 升级 @nx/vite',
    change: bumpRootDependency('@nx/vite', '24.1.2'),
    version: null
  },
  {
    title: '升级 nx 插件 @nx/vite（fix）',
    message: 'fix(deps): 升级 @nx/vite',
    change: bumpRootDependency('@nx/vite', '24.1.2'),
    version: '1.0.1',
    rejected: true
  },
  {
    title: '锁文件里移除包（chore）',
    message: 'chore(deps): 移除 wrangler',
    change: dropLockPackage('wrangler'),
    version: null
  },
  {
    title: '锁文件里移除包（fix）',
    message: 'fix(deps): 移除 wrangler',
    change: dropLockPackage('wrangler'),
    version: '1.0.1',
    rejected: true
  },
  {
    title: '换路由库：只改应用、删了旧依赖的破坏性提交',
    message: 'feat(aiao-bom)!: 换路由库',
    change: () => {
      appendFileSync(file('apps/aiao-bom/src/main.ts'), '// x\n');
      dropRootDependency('@angular/router')();
    },
    version: '1.0.1',
    rejected: true
  },
  // 对照组 useCommitScope=false：scope 不起作用；lint 跟着 nx.json 走，结论照样和 nx 一致
  {
    title: '对照 false：改包文件但 scope 不是发布包的破坏性提交',
    base: 'base-false',
    message: 'fix(repo)!: 三端一起改名',
    change: append('packages/rxdb-plugin-bom/src/index.ts', 'export const renamed = 1;'),
    version: '2.0.0'
  },
  {
    title: '对照 false：只改应用和 nx.json 的破坏性提交',
    base: 'base-false',
    message: 'feat(aiao-bom)!: 移除旧路由并调整 nx 配置',
    change: () => {
      appendFileSync(file('apps/aiao-bom/src/main.ts'), '// x\n');
      nxJsonTweak();
    },
    version: '2.0.0',
    rejected: true
  },
  {
    title: '对照 all：锁文件只动了应用依赖也让四个包升版',
    base: 'base-all',
    message: 'fix(deps): 升级 wrangler',
    change: () => touchLockEntry('wrangler'),
    version: '1.0.1',
    rejected: true
  }
];

for (const scenario of SCENARIOS) {
  test(`${scenario.title} → ${scenario.version ?? '不升版'}${scenario.rejected ? '（lint 拒绝）' : ''}`, () => {
    const files = commitAll(scenario.base ?? 'base', 'v1.0.0', [scenario]);
    const version = releaseVersion();
    const { rejected, output } = lint('--range=v1.0.0..HEAD');
    assert.equal(version, scenario.version);
    assert.equal(rejected, version !== dueVersion([scenario.message], files), `lint 的结论和 nx 不一致：\n${output}`);
    assert.equal(rejected, scenario.rejected ?? false, output);
    if (scenario.output) assert.match(output, scenario.output);
  });
}

// squash：落到 main 的是 PR 标题加上各提交的完整文案，提交正文里的 BREAKING CHANGE 会跟进来
const SQUASH_COMMITS = [
  {
    message: 'feat(rxdb-plugin-bom-react): 新增导出',
    change: append('packages/rxdb-plugin-bom-react/src/index.ts', 'export const extra = 1;')
  },
  { message: 'docs(repo): 说明\n\nBREAKING CHANGE: 旧导出删除', change: append('README.md', 'x') }
];
for (const { title, version, rejected: expected } of [
  { title: 'chore(repo): 合并', version: '1.0.1', rejected: true },
  { title: 'feat(rxdb-plugin-bom-react): 合并', version: '2.0.0', rejected: false }
]) {
  test(`squash 标题 ${title}：提交正文里的 BREAKING CHANGE 跟进来 → ${version}${expected ? '（lint 拒绝）' : ''}`, () => {
    const files = commitAll('base', 'v1.0.0', SQUASH_COMMITS);
    // 逐条提交各自都和 nx 一致
    assert.equal(lint('--range=v1.0.0..HEAD').rejected, false);
    const { rejected, output } = lint(`--message=${title}`, '--files-range=v1.0.0...HEAD');
    const message = squashMessage(
      title,
      SQUASH_COMMITS.map(commit => commit.message)
    );
    git('reset', '-q', '--soft', 'v1.0.0');
    git('commit', '-q', '-F', '-', { input: message });
    const actual = releaseVersion();
    assert.equal(actual, version);
    assert.equal(rejected, actual !== dueVersion([message], files), `lint 的结论和 nx 不一致：\n${output}`);
    assert.equal(rejected, expected, output);
  });
}

// 0.x：nx 的 adjustSemverBumpsForZeroMajorVersion（默认开）把升版降一级
test('0.x 下 feat 升 patch、破坏性升 minor', () => {
  commitAll('base', 'v0.0.29', [
    {
      message: 'feat(rxdb-plugin-bom-react): 新增导出',
      change: append('packages/rxdb-plugin-bom-react/src/index.ts', 'export const extra = 1;')
    }
  ]);
  assert.equal(releaseVersion(), '0.0.30');
  commitAll('base', 'v0.0.29', [
    {
      message: 'fix(rxdb-plugin-bom)!: 改名',
      change: append('packages/rxdb-plugin-bom/src/index.ts', 'export const renamed = 1;')
    }
  ]);
  assert.equal(releaseVersion(), '0.1.0');
});
