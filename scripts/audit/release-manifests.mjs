/**
 * BOM 四包发布清单的两道检查。
 *
 * @remarks
 * 1. `peers`：四包对 aiao-io/rxdb 发布的 `@aiao/*` 声明 `peerDependencies: "^<版本>"`，构建与测试用的是
 *    `devDependencies` 里的精确版本。0.0.x 下 `^0.0.29` 只匹配 0.0.29 本身，`^0.1.0` 只匹配 0.1.x，而 Dependabot
 *    升级 `@aiao/*` 时只改 `devDependencies`，不改 `peerDependencies`；不同步的话，发布出去的包会拒绝实际测过的
 *    `@aiao/*` 版本，或放行没测过的旧版本。
 *    这道检查要求 peer 恰好是 `^<devDependencies 版本>`，让 Dependabot 的 aiao 组 PR 先红，手工同步 peer 后再绿。
 *    范围沿用 rxdb 的约定（`workspace:^` 发布成 `^<版本>`），不放宽成跨多个版本线的区间：1.0 之前换次版本也会有破坏性改动。
 *    平台发版前的候选版 `x.y.z-rc.N` 也算精确版本：本仓库先升到候选版、跑完自己的 CI，平台才发正式版。
 * 2. `packed <tarball…>`：发布 tarball 里的 package.json 不得残留 `workspace:` 协议（dependencies、
 *    peerDependencies、optionalDependencies），否则 npm 上的消费者装不上；tarball 里也不得带测试产物
 *    （`__tests__/` 目录、`*.spec.*` / `*.test.*` 文件）。
 *
 * @example
 * ```bash
 * node scripts/audit/release-manifests.mjs peers
 * node scripts/audit/release-manifests.mjs packed /tmp/packs/*.tgz
 * ```
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** 平台的正式版 `x.y.z`，或发版前给使用方验证的候选版 `x.y.z-rc.N`。 */
const EXACT_VERSION = /^\d+\.\d+\.\d+(-rc\.\d+)?$/;

/** 由本仓库发布的四个包。 */
export const RELEASE_PACKAGES = [
  'packages/rxdb-plugin-bom',
  'packages/rxdb-plugin-bom-angular',
  'packages/rxdb-plugin-bom-react',
  'packages/rxdb-plugin-bom-vue'
];

/**
 * 列出 `@aiao/*` peer 与 devDependencies 精确版本不同步的条目（workspace: 协议的工作区包不在此列）。
 * @param {{name: string, peerDependencies?: Record<string, string>, devDependencies?: Record<string, string>}} manifest 包清单。
 * @returns {string[]} 每条漂移一行说明。
 */
export function aiaoPeerDrift(manifest) {
  const problems = [];
  for (const [name, range] of Object.entries(manifest.peerDependencies ?? {})) {
    if (!name.startsWith('@aiao/') || range.startsWith('workspace:')) continue;
    const pinned = manifest.devDependencies?.[name];
    if (pinned === undefined || !EXACT_VERSION.test(pinned)) {
      problems.push(
        `${manifest.name}: peerDependencies["${name}"] 没有对应的 devDependencies 精确版本，构建与测试用的版本无从核对`
      );
    } else if (range !== `^${pinned}`) {
      problems.push(
        `${manifest.name}: peerDependencies["${name}"] 是 ${range}，应为 ^${pinned}（与 devDependencies 一致）`
      );
    }
  }
  return problems;
}

/**
 * 列出发布清单里仍带 `workspace:` 协议、会传给消费者的依赖边。
 * @param {Record<string, unknown>} manifest 发布 tarball 里的 package.json。
 * @returns {string[]} 形如 `peerDependencies["x"] = workspace:^` 的条目。
 */
export function workspaceProtocolEdges(manifest) {
  const edges = [];
  for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
    for (const [name, range] of Object.entries(manifest[field] ?? {})) {
      if (String(range).startsWith('workspace:')) edges.push(`${field}["${name}"] = ${range}`);
    }
  }
  return edges;
}

/**
 * 列出 tarball 条目里的测试产物。`testing/` 是 rxdb-plugin-bom 公开的测试夹具入口，不算。
 * @param {string[]} entries `tar -tzf` 列出的条目。
 * @returns {string[]} 不该发布的条目。
 */
export function testArtifacts(entries) {
  return entries.filter(
    entry =>
      /(^|\/)__tests__\//.test(entry) ||
      /\.(spec|test)\.[cm]?[jt]sx?(\.map)?$|\.(spec|test)\.d\.[cm]?ts(\.map)?$/.test(entry)
  );
}

function main([command, ...args]) {
  const root = path.resolve(import.meta.dirname, '../..');
  let problems;
  if (command === 'peers') {
    problems = RELEASE_PACKAGES.flatMap(dir =>
      aiaoPeerDrift(JSON.parse(readFileSync(path.join(root, dir, 'package.json'), 'utf8')))
    );
  } else if (command === 'packed' && args.length > 0) {
    problems = args.flatMap(tarball => {
      const manifest = JSON.parse(
        execFileSync('tar', ['-xzOf', tarball, 'package/package.json'], { encoding: 'utf8' })
      );
      const entries = execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8' }).split('\n').filter(Boolean);
      return [
        ...workspaceProtocolEdges(manifest),
        ...testArtifacts(entries).map(entry => `测试产物不应发布：${entry}`)
      ].map(problem => `${path.basename(tarball)}: ${problem}`);
    });
  } else {
    throw new Error('用法：release-manifests.mjs peers | packed <tarball…>');
  }
  problems.forEach(problem => console.error(`❌ ${problem}`));
  if (problems.length) process.exitCode = 1;
  else console.log(`✅ release manifests: ${command} ok`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
