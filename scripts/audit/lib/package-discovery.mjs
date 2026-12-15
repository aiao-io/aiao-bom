/**
 * 包扫描：门禁范围读工作区 `packages/*`，返回包记录 `{ name, directory, source, manifest }`。
 *
 * @remarks
 * 从 aiao-io/rxdb 的 `scripts/audit/lib/package-discovery.mjs` 迁来，只保留 `scanPackages`
 * （rxdb 的发布标签树发现与依赖边在本仓库没有使用方）。
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const byName = (a, b) => a.name.localeCompare(b.name, 'en');

function packageName({ source, manifest }) {
  if (typeof manifest.name !== 'string' || !manifest.name) throw new Error(`${source}: manifest 缺少 name`);
  return manifest.name;
}

/**
 * 扫描门禁范围：`packages/*` 下带 `package.json` 且非 private 的包。
 *
 * @param packagesRoot - `packages/` 目录（路径或 file URL）
 * @param includeDirectory - 解析 manifest 之前的目录过滤，API 基线范围用它裁剪
 * @returns 按包名排序的包记录
 * @throws 非 private 的 manifest 缺少 `name` 时，错误指向该 manifest
 */
export function scanPackages(packagesRoot, includeDirectory = () => true) {
  const root = packagesRoot instanceof URL ? fileURLToPath(packagesRoot) : packagesRoot;
  return readdirSync(root)
    .map(name => join(root, name))
    .filter(
      directory =>
        statSync(directory).isDirectory() && includeDirectory(directory) && existsSync(join(directory, 'package.json'))
    )
    .map(directory => {
      const source = join(directory, 'package.json');
      return { directory, source, manifest: JSON.parse(readFileSync(source, 'utf8')) };
    })
    .filter(record => record.manifest.private !== true)
    .map(record => ({ name: packageName(record), ...record }))
    .sort(byName);
}
