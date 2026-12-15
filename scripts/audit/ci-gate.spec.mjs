import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';

import { gateProblems, prTitleProblems } from './ci-gate.mjs';

const workflow = jobs => ({ jobs });
const gate = (needs, extra = {}) => ({ name: 'gate', needs, if: 'always()', ...extra });

test('gate 的 needs 覆盖其余全部 job 时通过', () => {
  assert.deepEqual(gateProblems(workflow({ main: {}, e2e: { needs: 'main' }, gate: gate(['main', 'e2e']) })), []);
});

test('新增 job 忘了加进 gate.needs 时报出', () => {
  assert.deepEqual(gateProblems(workflow({ main: {}, lint: {}, gate: gate(['main']) })), ['gate.needs 缺少 job：lint']);
});

test('needs 里写了不存在的 job、缺 gate、名字不对、不是 if: always() 都报出', () => {
  assert.deepEqual(gateProblems(workflow({ main: {} })), ['缺少 id 为 gate 的汇总 job']);
  assert.deepEqual(gateProblems(workflow({ main: {}, gate: gate(['main', 'ghost'], { name: 'all green' }) })), [
    'gate.needs 含不存在的 job：ghost',
    'gate 的 name 必须是 gate（分支保护按它设必需检查），现在是 all green'
  ]);
  assert.deepEqual(gateProblems(workflow({ main: {}, gate: gate(['main'], { if: 'success()' }) })), [
    'gate 必须 if: always()，否则上游失败时它被跳过，跳过的检查在分支保护里算通过'
  ]);
});

// 逐行正则读 YAML 会漏掉这些合法写法，让新 job 漏进 gate.needs 而审计照报 ✅；这里用真实 YAML 解析器。
test('键后注释、带引号的键、flow style、前一行顶格注释写出的 job 都算进全部 job', () => {
  const yaml = [
    'jobs:',
    '  main: # 主 job',
    '    runs-on: ubuntu-latest',
    "  'lint':",
    '    runs-on: ubuntu-latest',
    '  "build":',
    '    runs-on: ubuntu-latest',
    '# 顶格注释',
    '  e2e: { runs-on: ubuntu-latest, needs: main }',
    '  gate:',
    '    name: gate',
    '    if: always()',
    '    needs: [main]'
  ].join('\n');
  assert.deepEqual(gateProblems(parse(yaml)), ['gate.needs 缺少 job：lint, build, e2e']);
});

test('解析结果不是预期形状时直接报错（fail closed），不当成「没有 job」放行', () => {
  assert.throws(() => gateProblems(null), /workflow 必须是对象/);
  assert.throws(() => gateProblems(parse('- a\n- b')), /workflow 必须是对象/);
  assert.throws(() => gateProblems({ jobs: ['main'] }), /jobs 必须是映射/);
  assert.throws(() => gateProblems({}), /缺少 jobs/);
  assert.throws(
    () => gateProblems({ jobs: { main: {}, gate: { name: 'gate', if: 'always()', needs: { a: 1 } } } }),
    /gate.needs 必须是字符串或字符串数组/
  );
});

test('仓库现状：ci.yml 的 gate 覆盖全部 job（回归护栏）', () => {
  const ci = parse(readFileSync(path.resolve(import.meta.dirname, '../../.github/workflows/ci.yml'), 'utf8'));
  assert.deepEqual(gateProblems(ci), []);
});

const prTitleWorkflow = (overrides = {}) => ({
  on: { pull_request: { types: ['opened', 'edited', 'synchronize', 'reopened'] } },
  jobs: {
    'pr-title': {
      name: 'pr-title',
      steps: [
        {
          env: {
            PR_TITLE: '${{ github.event.pull_request.title }}',
            BASE_SHA: '${{ github.event.pull_request.base.sha }}',
            HEAD_SHA: '${{ github.event.pull_request.head.sha }}'
          },
          run: 'node scripts/commit-lint.mjs --message="$PR_TITLE" --files-range="$BASE_SHA...$HEAD_SHA"'
        },
        {
          env: {
            BASE_SHA: '${{ github.event.pull_request.base.sha }}',
            HEAD_SHA: '${{ github.event.pull_request.head.sha }}'
          },
          run: 'node scripts/commit-lint.mjs --range="$BASE_SHA..$HEAD_SHA"'
        }
      ]
    }
  },
  ...overrides
});

test('pr-title workflow：edited 也触发、job 名固定、标题与全部提交都查、标题只经 env 传入', () => {
  assert.deepEqual(prTitleProblems(prTitleWorkflow()), []);
  assert.deepEqual(prTitleProblems(prTitleWorkflow({ on: { pull_request: {} } })), [
    'pr-title.yml 的 pull_request.types 缺少：opened, edited, synchronize, reopened'
  ]);
  const inlined = prTitleWorkflow();
  inlined.jobs['pr-title'].steps[0] = {
    run: 'node scripts/commit-lint.mjs --message="${{ github.event.pull_request.title }}"'
  };
  assert.deepEqual(prTitleProblems(inlined), [
    'pr-title.yml 把 PR 标题直接插值进了 run:（必须经 env 传参）',
    'pr-title.yml 没有用 commit-lint --message 检查 PR 标题'
  ]);
  // 标题要按整个 PR 改动的文件核对 scope（squash 后就是这些文件），漏了 --files-range 或 SHA 不经 env 都不行
  const noFiles = prTitleWorkflow();
  noFiles.jobs['pr-title'].steps[0].run = 'node scripts/commit-lint.mjs --message="$PR_TITLE"';
  assert.deepEqual(prTitleProblems(noFiles), ['pr-title.yml 没有用 commit-lint --message 检查 PR 标题']);
  const noShaEnv = prTitleWorkflow();
  delete noShaEnv.jobs['pr-title'].steps[0].env.BASE_SHA;
  assert.deepEqual(prTitleProblems(noShaEnv), ['pr-title.yml 没有用 commit-lint --message 检查 PR 标题']);
  const noRange = prTitleWorkflow();
  noRange.jobs['pr-title'].steps.pop();
  assert.deepEqual(prTitleProblems(noRange), ['pr-title.yml 没有用 commit-lint --range 检查 PR 内全部提交']);
  assert.deepEqual(prTitleProblems({ ...prTitleWorkflow(), jobs: { lint: {} } }), [
    'pr-title.yml 缺少 id 与 name 都是 pr-title 的 job'
  ]);
});

test('仓库现状：pr-title.yml 合规，ci.yml 不再查 PR 标题（回归护栏）', () => {
  const dir = path.resolve(import.meta.dirname, '../../.github/workflows');
  assert.deepEqual(prTitleProblems(parse(readFileSync(path.join(dir, 'pr-title.yml'), 'utf8'))), []);
  assert.doesNotMatch(readFileSync(path.join(dir, 'ci.yml'), 'utf8'), /commit-lint/);
});
