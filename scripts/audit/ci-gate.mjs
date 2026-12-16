/**
 * scripts/audit/ci-gate.mjs
 *
 * 必需检查的配置审计：`.github/workflows/ci.yml` 里 `gate` 必须 needs 其余**全部** job；
 * `.github/workflows/pr-title.yml` 必须在 edited 时重跑、经 env 检查 PR 标题（连同整个 PR 改动的文件）与全部提交。
 *
 * @remarks
 * 分支保护要把 `gate` 与 `pr-title` 都设为必需检查（`gate` 参照 aiao-io/rxdb ci-template.yml）。新增 job 却忘了加进
 * `gate.needs` 时，那个 job 红了 `gate` 照样绿，必需检查形同虚设；`gate` 不是 `if: always()` 时，上游失败
 * 会让它被跳过，而跳过的必需检查在 GitHub 里算通过。`gate` 的断言步骤用 `toJSON(needs)` 逐个检查结果，
 * 所以 needs 写全就够了，不必在脚本里再列一遍 job 名。
 *
 * 触发路径：`pnpm nx run scripts:ci-gate`（CI main job 阻塞门禁）；单测里也有仓库现状护栏。
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';

/**
 * 找出 workflow 里 `gate` job 的问题。
 * @param {{jobs?: Record<string, {name?: string, needs?: string | string[], if?: string}>}} workflow 解析后的 workflow
 * @returns {string[]} 每条问题一行；没有问题时为空
 */
export function gateProblems(workflow) {
  // 形状不对就抛错（fail closed）：把解析失败当成「没有 job」会让审计在最该报警时报 ✅。
  const isMap = value => typeof value === 'object' && value !== null && !Array.isArray(value);
  if (!isMap(workflow)) throw new Error('workflow 必须是对象（YAML 解析结果形状不对）');
  if (workflow.jobs === undefined) throw new Error('workflow 缺少 jobs');
  if (!isMap(workflow.jobs)) throw new Error('workflow 的 jobs 必须是映射');
  const jobs = workflow.jobs;
  const gate = jobs.gate;
  if (!gate) return ['缺少 id 为 gate 的汇总 job'];
  const rawNeeds = [gate.needs ?? []].flat();
  if (!rawNeeds.every(need => typeof need === 'string')) throw new Error('gate.needs 必须是字符串或字符串数组');
  const needs = new Set(rawNeeds);
  const others = Object.keys(jobs).filter(id => id !== 'gate');
  const problems = [];
  const missing = others.filter(id => !needs.has(id));
  if (missing.length) problems.push(`gate.needs 缺少 job：${missing.join(', ')}`);
  const unknown = [...needs].filter(id => !others.includes(id));
  if (unknown.length) problems.push(`gate.needs 含不存在的 job：${unknown.join(', ')}`);
  if (gate.name !== 'gate') problems.push(`gate 的 name 必须是 gate（分支保护按它设必需检查），现在是 ${gate.name}`);
  if (String(gate.if ?? '').replace(/^\$\{\{\s*|\s*\}\}$/g, '') !== 'always()')
    problems.push('gate 必须 if: always()，否则上游失败时它被跳过，跳过的检查在分支保护里算通过');
  return problems;
}

/**
 * 找出 `.github/workflows/pr-title.yml` 的问题。
 *
 * 标题检查单独成一个 workflow：它要在 `edited`（改标题、改 base）时重跑，而 ci.yml 不能加 `edited`——
 * 那样会给同一个 SHA 再产出一份 gate 结果，可能把之前红的 gate 盖绿。
 * @param {Record<string, unknown>} workflow 解析后的 pr-title.yml
 * @returns {string[]} 每条问题一行；没有问题时为空
 */
export function prTitleProblems(workflow) {
  const problems = [];
  const types = workflow?.on?.pull_request?.types ?? [];
  const missingTypes = ['opened', 'edited', 'synchronize', 'reopened'].filter(type => !types.includes(type));
  if (missingTypes.length) problems.push(`pr-title.yml 的 pull_request.types 缺少：${missingTypes.join(', ')}`);
  const job = workflow?.jobs?.['pr-title'];
  if (!job || job.name !== 'pr-title') return [...problems, 'pr-title.yml 缺少 id 与 name 都是 pr-title 的 job'];
  const steps = job.steps ?? [];
  const runs = steps.map(step => String(step.run ?? ''));
  if (runs.some(run => run.includes('github.event.pull_request.title')))
    problems.push('pr-title.yml 把 PR 标题直接插值进了 run:（必须经 env 传参）');
  // 标题按整个 PR 改动的文件核对 scope 与 type（squash 后就是这些文件），所以还要 --files-range
  const titleStep = steps.find(step =>
    String(step.run ?? '').includes('commit-lint.mjs --message="$PR_TITLE" --files-range="$BASE_SHA...$HEAD_SHA"')
  );
  if (
    !titleStep ||
    titleStep.env?.PR_TITLE !== '${{ github.event.pull_request.title }}' ||
    titleStep.env?.BASE_SHA !== '${{ github.event.pull_request.base.sha }}' ||
    titleStep.env?.HEAD_SHA !== '${{ github.event.pull_request.head.sha }}'
  )
    problems.push('pr-title.yml 没有用 commit-lint --message 检查 PR 标题');
  if (!runs.some(run => run.includes('commit-lint.mjs --range="$BASE_SHA..$HEAD_SHA"')))
    problems.push('pr-title.yml 没有用 commit-lint --range 检查 PR 内全部提交');
  return problems;
}

const main = () => {
  const dir = path.resolve(import.meta.dirname, '../../.github/workflows');
  const problems = [
    ...gateProblems(parse(readFileSync(path.join(dir, 'ci.yml'), 'utf8'))),
    ...prTitleProblems(parse(readFileSync(path.join(dir, 'pr-title.yml'), 'utf8')))
  ];
  if (problems.length > 0) {
    console.error('❌ 必需检查（ci.yml 的 gate、pr-title.yml）配置不完整：');
    for (const problem of problems) console.error(`   ${problem}`);
    process.exit(1);
  }
  process.stdout.write('✅ CI gate covers every job; pr-title checks the title and every commit.\n');
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main();
