/**
 * scripts/audit/subpath-inventory.mjs
 *
 * API 表面扫描的入口清单：一个包的 `exports` 子路径 → 各自的源文件。
 *
 * @remarks
 * 从 aiao-io/rxdb 迁来并改了源入口的来源。rxdb 从 `exports` 里的 `@aiao/source` 条件读源文件；本仓库四个包的
 * `exports` 不带这个条件（tsconfig 也不设 customConditions，避免把 npm 上 `@aiao/*` 包随发的 src 拉进类型检查），
 * 所以改读 `tsconfig.base.json` 的 `paths`：`<包名><子路径>` → 源文件。TypeScript 解析本仓库包时用的就是这份
 * 映射，不是另一份会各自漂移的清单。主入口仍固定取 `src/index.ts`。
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

/**
 * 判断 `sourceFile` 解析完 `..` 之后是否仍落在包目录内。
 *
 * 只查存在性不够：指向另一个包的源文件时文件确实存在，于是这个包的导出表面会照着别人的源文件生成基线，
 * 之后那边改了导出，报警出现在这边——门禁指错了地方比不报还难查。
 *
 * @param {string} packageDir 包目录（绝对路径）
 * @param {string} sourceFile 待校验的源入口（绝对路径）
 * @returns {boolean} 仍在包目录内为 `true`
 */
function isInsidePackage(packageDir, sourceFile) {
  const rel = relative(resolve(packageDir), resolve(sourceFile));
  return rel.length > 0 && !rel.startsWith(`..${sep}`) && rel !== '..';
}

/**
 * 读出一个包 `exports` 里声明的子路径入口（不含主入口 `.` 与 `./package.json`）。
 *
 * 只认以 `./` 开头的 key —— 这是规范对子路径的唯一形态。据此自然排除简写字符串、fallback 数组
 * 与条件简写对象 `{ import, require }`。
 *
 * @param {object} packageJson 已解析的 package.json
 * @returns {string[]} 排序后的子路径 key，如 `['./client', './testing']`
 */
export function listSubpathExports(packageJson) {
  const exports = packageJson.exports;
  if (typeof exports !== 'object' || exports === null) return [];
  return Object.keys(exports)
    .filter(key => key.startsWith('./') && key !== './package.json')
    .sort();
}

/**
 * 枚举一个包需要纳入 API 表面扫描的入口，并把无导出表面的资产入口挑出来。
 *
 * 失败一律进 `problems` 而不是静默跳过：子路径解析不了却按「零导出」记进基线，
 * 会让「整个入口被删」显示成「表面无变化」——门禁在最该报警时最安静。
 *
 * @param {string} packageDir 包目录（绝对路径）
 * @param {{ assetSubpaths?: string[], paths: Record<string, string[]>, pathsRoot: string }} options
 *   `assetSubpaths` 是该包已登记的资产入口（跳过扫描）；`paths` 是 tsconfig.base.json 的 paths，
 *   `pathsRoot` 是解析 paths 目标的目录（tsconfig.base.json 所在目录）
 * @returns {{
 *   entries: Array<{ subpath: string, sourceFile: string }>,
 *   skippedAssets: string[],
 *   problems: string[]
 * }} `problems` 为空表示该包的入口清单与源入口都自洽
 */
export function resolveScanEntries(packageDir, { assetSubpaths = [], paths, pathsRoot }) {
  const pkgJsonPath = join(packageDir, 'package.json');
  if (!existsSync(pkgJsonPath)) throw new Error(`缺少 package.json：${pkgJsonPath}`);
  const packageJson = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));

  const entries = [{ subpath: '.', sourceFile: join(packageDir, 'src', 'index.ts') }];
  const skippedAssets = [];
  const problems = [];
  const assets = new Set(assetSubpaths);
  const actual = listSubpathExports(packageJson);

  for (const subpath of actual) {
    if (assets.has(subpath)) {
      skippedAssets.push(subpath);
      continue;
    }
    const specifier = `${packageJson.name}${subpath.slice(1)}`;
    const targets = paths[specifier];
    if (targets === undefined) {
      problems.push(
        `${subpath}: tsconfig.base.json 的 paths 没有 ${specifier}，无法定位源入口（无导出表面的资产入口请登记进白名单）`
      );
      continue;
    }
    if (!Array.isArray(targets) || targets.length !== 1) {
      problems.push(`${subpath}: tsconfig.base.json 的 paths 必须恰好登记一个源文件（${specifier}）`);
      continue;
    }
    const sourceFile = resolve(pathsRoot, targets[0]);
    if (!isInsidePackage(packageDir, sourceFile)) {
      problems.push(`${subpath}: paths 指向的 ${targets[0]} 逃出了包目录，会扫到别的包的源文件`);
      continue;
    }
    if (!existsSync(sourceFile)) {
      problems.push(`${subpath}: paths 指向的 ${targets[0]} 不存在`);
      continue;
    }
    entries.push({ subpath, sourceFile });
  }

  for (const subpath of [...assets].sort()) {
    if (!actual.includes(subpath)) problems.push(`${subpath}: 资产白名单登记的子路径已不存在`);
  }

  return { entries, skippedAssets, problems };
}

/**
 * 核对资产白名单里的包是否都还在公开包扫描范围内（包删除 / 转 private 后条目会静默留成孤儿）。
 *
 * @param {string[]} packages 本次纳入扫描的公开包目录名
 * @param {Map<string, string[]>} assets 包名 → 资产入口白名单
 * @returns {string[]} 人类可读的问题描述；为空表示白名单没有孤儿条目
 */
export function auditAssetWhitelistScope(packages, assets) {
  const inScope = new Set(packages);
  return [...assets.keys()]
    .filter(pkg => !inScope.has(pkg))
    .sort()
    .map(pkg => `${pkg}: 已不在公开包扫描范围，请从资产白名单中移除`);
}
