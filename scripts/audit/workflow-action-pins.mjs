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
 * 从 aiao-io/rxdb 迁来后改了这些：
 * - 用 YAML 解析器遍历 workflow 的 `jobs.*.steps[*].uses`、`jobs.*.uses`（reusable workflow），复合 action 的
 *   `runs.steps[*].uses` 与 docker 型 action 的 `runs.image`。rxdb 原版逐行正则匹配 `uses:`，flow style
 *   （`steps: [{ uses: x@v1 }]`）、加引号的键（`'uses': x@v1`）都能绕过。解析失败或形状不对直接报错（fail closed）。
 * - `docker://…` 镜像不再整体豁免：镜像 tag 同样能被重新指向，必须钉 `@sha256:<64 位十六进制>` digest。
 * - job 级容器（`jobs.*.container`，字符串或 `.image`）与 service 容器（`jobs.*.services.*.image`）同样以 job 的
 *   secrets 和 token 运行，必须钉 `@sha256:` digest；写成表达式的镜像无法核对，直接报错。
 * - YAML 别名（`*x`、`<<: *x`）一律报错：遍历器看不到别名指向的内容。
 *
 * 豁免一类：`./…` 本仓库内的 reusable workflow / 复合 action —— 它们跟着同一个 commit 走。
 *
 * 触发路径：`pnpm nx run scripts:action-pins`（手动；`.github/workflows/ci.yml` 的 main job 阻塞门禁）。
 */

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMap, isScalar, isSeq, LineCounter, parseDocument, visit } from 'yaml';

/** 不可变引用的唯一形态：`owner/repo@` + 40 位十六进制 commit SHA。 */
const PINNED_REF = /@[0-9a-f]{40}$/;

/** 镜像的不可变引用：`docker://<镜像>@sha256:<64 位十六进制>`。 */
const PINNED_IMAGE = /^docker:\/\/[^@\s]+@sha256:[0-9a-f]{64}$/;

/** job 级容器与 service 容器镜像：`<镜像>@sha256:<64 位十六进制>`（不带 docker:// 前缀）。 */
const PINNED_CONTAINER = /^[^@\s]+@sha256:[0-9a-f]{64}$/;

const isPinnedUses = ref =>
  ref.startsWith('docker://') ? PINNED_IMAGE.test(ref) : ref.startsWith('./') || PINNED_REF.test(ref);

/**
 * 解析一份 YAML，并为它准备「取行号 / 记违规 / 报错」的上下文。
 * 别名（`*x`、合并键 `<<: *x`）一律报错：遍历器看不到别名指向的内容，锚点定义在审计不检查的位置
 * （如 strategy.matrix）时，可变引用会被放过。
 */
function auditContext(file, text) {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter });
  if (doc.errors.length > 0) throw new Error(`${file}: YAML 解析失败：${doc.errors[0].message}`);
  const line = node => lineCounter.linePos(node.range[0]).line;
  visit(doc, {
    Alias(_, node) {
      throw new Error(`${file}:${line(node)}: 不允许 YAML 别名（*${node.source}），把锚点内容直接写出来`);
    }
  });
  const offenders = [];
  const scalar = (node, what) => {
    if (!isScalar(node) || typeof node.value !== 'string') throw new Error(`${file}: ${what} 必须是字符串`);
    return node.value.trim();
  };
  const report = (node, ref) => offenders.push(`${file}:${line(node)} -> ${ref}`);
  const checkUses = node => {
    const ref = scalar(node, 'uses / image');
    if (!isPinnedUses(ref)) report(node, ref);
  };
  const checkContainer = node => {
    const ref = scalar(node, '容器镜像');
    if (ref.includes('${{'))
      throw new Error(`${file}:${line(node)}: 容器镜像不能是表达式（${ref}），无法核对是否钉了 digest`);
    if (!PINNED_CONTAINER.test(ref)) report(node, ref);
  };
  const checkSteps = (steps, where) => {
    if (steps === undefined || steps === null) return;
    if (!isSeq(steps)) throw new Error(`${file}: ${where} 必须是列表`);
    for (const step of steps.items) {
      if (!isMap(step)) throw new Error(`${file}: ${where} 的每一项必须是映射`);
      if (step.has('uses')) checkUses(step.get('uses', true));
    }
  };
  return { file, root: doc.contents, offenders, checkUses, checkContainer, checkSteps };
}

const keyOf = pair => (isScalar(pair.key) ? pair.key.value : String(pair.key));

/** docker 型 / 复合 action：`runs.steps[*].uses` 与 `runs.image`。 */
function auditAction(context) {
  const { file, root } = context;
  const runs = isMap(root) ? root.get('runs', true) : undefined;
  if (!isMap(runs)) throw new Error(`${file}: action 缺少 runs 映射`);
  context.checkSteps(runs.get('steps', true), 'runs.steps');
  const image = runs.get('image', true);
  // 只有 docker:// 开头的 image 是外部镜像；其余是仓库内的 Dockerfile 路径
  if (isScalar(image) && String(image.value).startsWith('docker://')) context.checkUses(image);
}

/** job 级容器（字符串或 `.image`）与 `services.*.image`。 */
function auditContainers(context, job, id) {
  const container = job.get('container', true);
  if (isMap(container)) context.checkContainer(container.get('image', true));
  else if (container !== undefined) context.checkContainer(container);
  const services = job.get('services', true);
  if (services === undefined) return;
  if (!isMap(services)) throw new Error(`${context.file}: jobs.${id}.services 必须是映射`);
  for (const pair of services.items) {
    if (!isMap(pair.value)) throw new Error(`${context.file}: jobs.${id}.services.${keyOf(pair)} 必须是映射`);
    context.checkContainer(pair.value.get('image', true));
  }
}

/** workflow：`jobs.*.uses`（reusable workflow）、`jobs.*.steps[*].uses`、job 级容器与 service 容器。 */
function auditWorkflow(context) {
  const { file, root } = context;
  const jobs = isMap(root) ? root.get('jobs', true) : undefined;
  if (!isMap(jobs)) throw new Error(`${file}: workflow 缺少 jobs 映射`);
  for (const pair of jobs.items) {
    const id = keyOf(pair);
    const job = pair.value;
    if (!isMap(job)) throw new Error(`${file}: jobs.${id} 必须是映射`);
    if (job.has('uses')) context.checkUses(job.get('uses', true));
    context.checkSteps(job.get('steps', true), `jobs.${id}.steps`);
    auditContainers(context, job, id);
  }
}

/**
 * 找出一份 workflow / 复合 action 里所有未钉住的引用。
 *
 * 按路径判断文件种类：`action.yml` / `action.yaml` 是 action，`workflows/` 下的是 workflow，其余 YAML
 * （dependabot、issue 模板、CodeQL 配置）没有 action 引用，只要求能解析、不用别名。
 *
 * @param {string} file 用于报错定位的文件名（相对路径即可）
 * @param {string} text 文件内容
 * @returns {string[]} 形如 `['.github/workflows/ci.yml:4 -> codecov/codecov-action@v7']`
 * @throws YAML 解析失败、用了别名、容器镜像是表达式，或 workflow / action 的结构不是预期形状
 */
export function findUnpinnedRefs(file, text) {
  const context = auditContext(file, text);
  const base = path.basename(file);
  if (base === 'action.yml' || base === 'action.yaml') auditAction(context);
  else if (file.split(/[\\/]/).includes('workflows')) auditWorkflow(context);
  return context.offenders;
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
