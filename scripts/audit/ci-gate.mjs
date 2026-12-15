/**
 * scripts/audit/ci-gate.mjs
 *
 * 汇总 job `gate` 的覆盖审计：`.github/workflows/ci.yml` 里 `gate` 必须 needs 其余**全部** job。
 *
 * @remarks
 * 分支保护只把 `gate` 设为必需检查（参照 aiao-io/rxdb ci-template.yml 的 `gate`）。新增 job 却忘了加进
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
  const jobs = workflow.jobs ?? {};
  const gate = jobs.gate;
  if (!gate) return ['缺少 id 为 gate 的汇总 job'];
  const needs = new Set([gate.needs ?? []].flat());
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

const main = () => {
  const file = path.resolve(import.meta.dirname, '../../.github/workflows/ci.yml');
  const problems = gateProblems(parse(readFileSync(file, 'utf8')));
  if (problems.length > 0) {
    console.error('❌ ci.yml 的 gate job 没有覆盖全部 job：');
    for (const problem of problems) console.error(`   ${problem}`);
    process.exit(1);
  }
  process.stdout.write('✅ CI gate covers every job.\n');
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main();
