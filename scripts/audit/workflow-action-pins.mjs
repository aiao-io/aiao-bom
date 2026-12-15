/**
 * scripts/audit/workflow-action-pins.mjs
 *
 * 第三方 action 钉 commit SHA 审计：扫描 `.github` 下所有 workflow 与复合 action，
 * 拒绝任何指向可变引用（tag / 分支 / 短 SHA）的 `uses:`。
 *
 * 为什么是硬门禁而不是约定：tag 可以被强推。上游账号一旦失陷，把 `v7` 指到新
 * commit 就能拿到本仓库 CI 的 secrets 与 id-token —— 我们这边不会有任何改动，
 * code review 也看不出来。只有 40 位 commit SHA 是不可变的。
 * （`# vX` 尾注保留，Dependabot 靠它识别版本并提 bump PR。）
 *
 * 从 aiao-io/rxdb 迁来后改了两处：
 * - 用 YAML 解析器遍历 workflow 的 `jobs.*.steps[*].uses`、`jobs.*.uses`（reusable workflow），复合 action 的
 *   `runs.steps[*].uses` 与 docker 型 action 的 `runs.image`。rxdb 原版逐行正则匹配 `uses:`，flow style
 *   （`steps: [{ uses: x@v1 }]`）、加引号的键（`'uses': x@v1`）都能绕过。解析失败或形状不对直接报错（fail closed）。
 * - `docker://…` 镜像不再整体豁免：镜像 tag 同样能被重新指向，必须钉 `@sha256:<64 位十六进制>` digest。
 *
 * 豁免一类：`./…` 本仓库内的 reusable workflow / 复合 action —— 它们跟着同一个 commit 走。
 *
 * 触发路径：`pnpm nx run scripts:action-pins`（手动；`.github/workflows/ci.yml` 的 main job 阻塞门禁）。
 */

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMap, isScalar, isSeq, LineCounter, parseDocument } from 'yaml';

/** 不可变引用的唯一形态：`owner/repo@` + 40 位十六进制 commit SHA。 */
const PINNED_REF = /@[0-9a-f]{40}$/;

/** 镜像的不可变引用：`docker://<镜像>@sha256:<64 位十六进制>`。 */
const PINNED_IMAGE = /^docker:\/\/[^@\s]+@sha256:[0-9a-f]{64}$/;

const isPinned = ref =>
  ref.startsWith('docker://') ? PINNED_IMAGE.test(ref) : ref.startsWith('./') || PINNED_REF.test(ref);

/**
 * 找出一份 workflow / 复合 action 里所有未钉住的引用。
 *
 * 按路径判断文件种类：`action.yml` / `action.yaml` 是 action，`workflows/` 下的是 workflow，其余 YAML
 * （dependabot、issue 模板、CodeQL 配置）没有 action 引用，只要求能解析。
 *
 * @param {string} file 用于报错定位的文件名（相对路径即可）
 * @param {string} text 文件内容
 * @returns {string[]} 形如 `['.github/workflows/ci.yml:4 -> codecov/codecov-action@v7']`
 * @throws YAML 解析失败，或 workflow / action 的结构不是预期形状
 */
export function findUnpinnedRefs(file, text) {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter });
  if (doc.errors.length > 0) throw new Error(`${file}: YAML 解析失败：${doc.errors[0].message}`);

  const offenders = [];
  const check = node => {
    if (!isScalar(node) || typeof node.value !== 'string') throw new Error(`${file}: uses / image 必须是字符串`);
    const ref = node.value.trim();
    if (!isPinned(ref)) offenders.push(`${file}:${lineCounter.linePos(node.range[0]).line} -> ${ref}`);
  };
  const checkSteps = (steps, where) => {
    if (steps === undefined || steps === null) return;
    if (!isSeq(steps)) throw new Error(`${file}: ${where} 必须是列表`);
    for (const step of steps.items) {
      if (!isMap(step)) throw new Error(`${file}: ${where} 的每一项必须是映射`);
      const uses = step.get('uses', true);
      if (uses !== undefined) check(uses);
    }
  };

  const base = path.basename(file);
  const root = doc.contents;
  if (base === 'action.yml' || base === 'action.yaml') {
    const runs = isMap(root) ? root.get('runs', true) : undefined;
    if (!isMap(runs)) throw new Error(`${file}: action 缺少 runs 映射`);
    checkSteps(runs.get('steps', true), 'runs.steps');
    const image = runs.get('image', true);
    // 只有 docker:// 开头的 image 是外部镜像；其余是仓库内的 Dockerfile 路径
    if (isScalar(image) && String(image.value).startsWith('docker://')) check(image);
  } else if (file.split(/[\\/]/).includes('workflows')) {
    const jobs = isMap(root) ? root.get('jobs', true) : undefined;
    if (!isMap(jobs)) throw new Error(`${file}: workflow 缺少 jobs 映射`);
    for (const pair of jobs.items) {
      const id = isScalar(pair.key) ? pair.key.value : String(pair.key);
      if (!isMap(pair.value)) throw new Error(`${file}: jobs.${id} 必须是映射`);
      const uses = pair.value.get('uses', true);
      if (uses !== undefined) check(uses);
      checkSteps(pair.value.get('steps', true), `jobs.${id}.steps`);
    }
  }
  return offenders;
}

/** 递归收集目录下的 `.yml` / `.yaml`。 */
async function collectYamlFiles(dir) {
  const files = [];

  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectYamlFiles(full)));
    } else if (/\.ya?ml$/.test(entry.name)) {
      files.push(full);
    }
  }

  return files;
}

/**
 * 扫描 `.github` 下全部 workflow 与复合 action。
 *
 * @param {string} githubDir .github 目录的绝对路径
 * @returns {Promise<string[]>} 全部违规项（路径相对仓库根，如 `.github/workflows/ci.yml:4 -> …`）
 */
export async function auditGithubDir(githubDir) {
  const offenders = [];
  const repoRoot = path.dirname(githubDir);

  for (const file of await collectYamlFiles(githubDir)) {
    const content = await readFile(file, 'utf8');
    offenders.push(...findUnpinnedRefs(path.relative(repoRoot, file).split(path.sep).join('/'), content));
  }

  return offenders;
}

const main = async () => {
  const offenders = await auditGithubDir(path.resolve(import.meta.dirname, '../../.github'));

  if (offenders.length > 0) {
    // 不用 assert：CI 里一屏 AssertionError 堆栈掩盖真正的信息（哪个文件哪一行）。
    console.error('❌ 第三方 action / 镜像未钉不可变引用：');
    for (const offender of offenders) console.error(`   ${offender}`);
    console.error(
      '\n改成 `owner/repo@<40 位 commit SHA> # vX`（尾注供 Dependabot 识别版本），镜像改成 `docker://<镜像>@sha256:<digest>`。'
    );
    process.exit(1);
  }

  process.stdout.write('✅ Workflow action pins passed.\n');
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
