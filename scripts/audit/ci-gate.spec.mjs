import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';

import { gateProblems } from './ci-gate.mjs';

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

test('仓库现状：ci.yml 的 gate 覆盖全部 job（回归护栏）', () => {
  const ci = parse(readFileSync(path.resolve(import.meta.dirname, '../../.github/workflows/ci.yml'), 'utf8'));
  assert.deepEqual(gateProblems(ci), []);
});
