/**
 * 生成 `requirements/external/rx-platform-stories.json`：aiao-io/aiao（AiaoRX 平台）的平台故事镜像索引。
 *
 * @remarks
 * 2026-12-14 本仓库从 aiao-io/rxdb 拆出后，应用故事 `capabilities: [rx:US-XXX]` 引用的平台故事
 * 有一部分不在本仓库（如 US-030）。需求门禁照旧要求 ID 真实存在，于是把平台仓库固定提交里全部平台故事的
 * ID、标题、路径与 GitHub 永久链接冻结成这份索引，`apps/aiao-bom/scripts/check-requirements.mjs` 与本地
 * `requirements/stories` 一起对照校验。平台仓库 0.0.30 起迁到 aiao-io/aiao，索引随之改为从那里生成。
 *
 * 对齐新的平台提交时手工重新生成并提交。CI 的 rx-story-index job 会检出 aiao-io/aiao 的固定提交、
 * 用本脚本重新生成并 `git diff`，防止索引被手改或与提交不符。
 *
 * @example
 * ```bash
 * node scripts/audit/rx-platform-stories.mjs --platform ../aiao --ref 555ccb5a68171c8db7c1cc2ae2eb78eb41c8a996
 * ```
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { parseFrontmatter } from './requirements-consistency.mjs';

/** 索引相对仓库根的位置。 */
export const INDEX_FILE = 'requirements/external/rx-platform-stories.json';

/**
 * 从平台故事文件内容构建镜像索引。
 * 没有 frontmatter 的文件是故事的辅助材料（如 `US-225-evidence.md`），与平台仓库的门禁一致不计入。
 * @param {{path: string, text: string}[]} files 平台仓库内 `requirements/stories/**\/US-*.md` 的路径与内容。
 * @param {string} sha 平台仓库的完整提交 SHA，用于生成永久链接。
 * @returns {{id: string, title: string, path: string, url: string}[]} 按 ID 排序的索引条目。
 */
export function buildIndex(files, sha) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`需要完整的 40 位提交 SHA：${sha}`);
  return files
    .map(({ path: file, text }) => ({ file, fm: parseFrontmatter(text) }))
    .filter(({ fm }) => fm !== null)
    .map(({ file, fm }) => {
      if (!/^US-\d{3}$/.test(fm.id ?? '')) throw new Error(`${file}: frontmatter 缺少合法 id`);
      return {
        id: fm.id,
        title: (fm.title ?? '').replace(/^(['"])(.*)\1$/, '$2'),
        path: file,
        url: `https://github.com/aiao-io/aiao/blob/${sha}/${file}`
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

function main() {
  const { values } = parseArgs({ options: { platform: { type: 'string' }, ref: { type: 'string' } } });
  if (!values.platform || !values.ref) throw new Error('用法：--platform <aiao-io/aiao 检出路径> --ref <提交>');
  const git = (...args) =>
    execFileSync('git', ['-C', values.platform, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
  const sha = git('rev-parse', `${values.ref}^{commit}`).trim();
  const files = git('ls-tree', '-r', '--name-only', sha, 'requirements/stories')
    .split('\n')
    .filter(file => /\/US-\d{3}-[^/]*\.md$/.test(file))
    .map(file => ({ path: file, text: git('show', `${sha}:${file}`) }));
  const root = path.resolve(import.meta.dirname, '../..');
  const target = path.join(root, INDEX_FILE);
  mkdirSync(path.dirname(target), { recursive: true });
  const index = buildIndex(files, sha);
  writeFileSync(target, `${JSON.stringify(index, null, 2)}\n`);
  console.log(
    `${INDEX_FILE}: ${index.length} 条故事（读入 ${files.length} 个 US-*.md，` +
      `${files.length - index.length} 个无 frontmatter 的辅助材料不计入；aiao-io/aiao@${sha}）`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
