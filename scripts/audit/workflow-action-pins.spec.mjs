import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';

import { auditGithubDir, findUnpinnedRefs } from './workflow-action-pins.mjs';

const PINNED = 'actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803 # v6';
const DIGEST = 'a'.repeat(64);
const workflow = (...steps) => ['jobs:', '  a:', '    runs-on: ubuntu-latest', '    steps:', ...steps].join('\n');
const unpinned = (text, file = '.github/workflows/ci.yml') => findUnpinnedRefs(file, text);

test('可变 tag 被抓出来，报出文件与行号', () => {
  assert.deepEqual(unpinned(workflow('      - uses: codecov/codecov-action@v7')), [
    '.github/workflows/ci.yml:5 -> codecov/codecov-action@v7'
  ]);
});

test('分支名、语义化版本、`stable` 这类可变引用一并被抓', () => {
  const text = workflow(
    '      - uses: foo/bar@main',
    '      - uses: foo/bar@v1.2.3',
    '      - uses: dtolnay/rust-toolchain@stable'
  );
  assert.equal(unpinned(text).length, 3);
});

test('40 位十六进制 SHA 通过', () => {
  assert.deepEqual(unpinned(workflow(`      - uses: ${PINNED}`)), []);
});

test('短 SHA 不算钉住', () => {
  assert.deepEqual(unpinned(workflow('      - uses: actions/checkout@d23441a')), [
    '.github/workflows/ci.yml:5 -> actions/checkout@d23441a'
  ]);
});

test('完全没有 ref 的 uses 也是可变引用', () => {
  assert.deepEqual(unpinned(workflow('      - uses: foo/bar')), ['.github/workflows/ci.yml:5 -> foo/bar']);
});

test('注释掉的 uses 不算', () => {
  assert.deepEqual(unpinned(workflow('      # - uses: foo/bar@v1', `      - uses: ${PINNED}`)), []);
});

test('本仓库的复合 action / reusable workflow（./…）豁免', () => {
  assert.deepEqual(unpinned(workflow('      - uses: ./.github/actions/setup-workspace')), []);
});

// 逐行正则会放过这些合法写法：flow style 的 steps、加了引号的键、job 级 uses（reusable workflow）。
test('flow style 的 steps、带引号的键、reusable workflow 的 job 级 uses 都被抓', () => {
  const text = [
    'jobs:',
    '  a:',
    '    runs-on: ubuntu-latest',
    '    steps: [{ uses: foo/flow@v1 }, { run: echo }]',
    '  b:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    "      - 'uses': foo/quoted@v2",
    '  c:',
    '    uses: org/repo/.github/workflows/release.yml@main'
  ].join('\n');
  assert.deepEqual(unpinned(text), [
    '.github/workflows/ci.yml:4 -> foo/flow@v1',
    '.github/workflows/ci.yml:8 -> foo/quoted@v2',
    '.github/workflows/ci.yml:10 -> org/repo/.github/workflows/release.yml@main'
  ]);
});

test('复合 action 的 runs.steps[*].uses 一样要钉 SHA', () => {
  const text = [
    'runs:',
    '  using: composite',
    '  steps:',
    '    - uses: actions/cache/restore@v6',
    `    - uses: ${PINNED}`
  ].join('\n');
  assert.deepEqual(unpinned(text, '.github/actions/x/action.yml'), [
    '.github/actions/x/action.yml:4 -> actions/cache/restore@v6'
  ]);
});

// 镜像 tag 和 git tag 一样能被重新指向，容器 step 拿得到工作区与 token；docker 引用必须钉 sha256 digest。
test('docker:// 的 uses 必须带 @sha256 digest，可变 tag 与截断 digest 被抓', () => {
  const text = workflow(
    '      - uses: docker://alpine:3.20',
    '      - uses: docker://ghcr.io/x/y:latest',
    `      - uses: docker://alpine:3.20@sha256:${DIGEST}`,
    '      - uses: docker://alpine@sha256:abc'
  );
  assert.deepEqual(unpinned(text), [
    '.github/workflows/ci.yml:5 -> docker://alpine:3.20',
    '.github/workflows/ci.yml:6 -> docker://ghcr.io/x/y:latest',
    '.github/workflows/ci.yml:8 -> docker://alpine@sha256:abc'
  ]);
});

test('docker 型 action 的 runs.image：外部镜像要钉 digest，仓库内 Dockerfile 不算', () => {
  const action = image => ['runs:', '  using: docker', `  image: ${image}`].join('\n');
  assert.deepEqual(unpinned(action("'docker://node:26'"), '.github/actions/d/action.yml'), [
    '.github/actions/d/action.yml:3 -> docker://node:26'
  ]);
  assert.deepEqual(unpinned(action(`docker://node:26@sha256:${DIGEST}`), '.github/actions/d/action.yml'), []);
  assert.deepEqual(unpinned(action('Dockerfile'), '.github/actions/d/action.yml'), []);
});

test('YAML 解析失败或形状不对时直接报错（fail closed），不当成「没有 uses」放行', () => {
  assert.throws(() => unpinned('jobs:\n  a: [unclosed'), /\.github\/workflows\/ci\.yml: YAML 解析失败/);
  assert.throws(() => unpinned('name: no jobs'), /\.github\/workflows\/ci\.yml: workflow 缺少 jobs 映射/);
  assert.throws(() => unpinned('name: x', '.github/actions/x/action.yml'), /action\.yml: action 缺少 runs 映射/);
  assert.throws(() => unpinned(['jobs:', '  a:', '    steps: { uses: x@v1 }'].join('\n')), /jobs\.a\.steps 必须是列表/);
});

// 别名展开前遍历器看不到它指向的内容：锚点定义在审计不检查的位置（如 strategy.matrix）时，可变引用会被放过。
test('YAML 别名（*x、合并键 <<: *x）直接报错，不静默跳过', () => {
  const anchored = steps =>
    [
      'jobs:',
      '  a:',
      '    runs-on: ubuntu-latest',
      '    strategy:',
      '      matrix:',
      '        hidden: &steps [{ uses: foo/bar@v1 }]',
      '        one: &step { uses: foo/baz@v1 }',
      ...steps
    ].join('\n');
  assert.throws(() => unpinned(anchored(['    steps: *steps'])), /ci\.yml:8: 不允许 YAML 别名（\*steps）/);
  assert.throws(() => unpinned(anchored(['    steps:', '      - *step'])), /ci\.yml:9: 不允许 YAML 别名（\*step）/);
  assert.throws(
    () => unpinned(anchored(['    steps:', '      - <<: *step', '        name: x'])),
    /ci\.yml:9: 不允许 YAML 别名（\*step）/
  );
});

// job 级容器与 service 容器以 job 的 secrets 和 token 运行，风险与 docker:// step 相同。
test('jobs.*.container（字符串或 .image）与 jobs.*.services.*.image 必须钉 @sha256 digest', () => {
  const text = [
    'jobs:',
    '  a:',
    '    runs-on: ubuntu-latest',
    '    container: node:26',
    '    services:',
    '      pg:',
    '        image: postgres:17',
    '      cache:',
    `        image: redis@sha256:${DIGEST}`,
    '    steps: []',
    '  b:',
    '    runs-on: ubuntu-latest',
    '    container:',
    '      image: ghcr.io/x/y:latest',
    '    steps: []',
    '  c:',
    '    runs-on: ubuntu-latest',
    `    container: { image: 'node:26@sha256:${DIGEST}' }`,
    '    steps: []'
  ].join('\n');
  assert.deepEqual(unpinned(text), [
    '.github/workflows/ci.yml:4 -> node:26',
    '.github/workflows/ci.yml:7 -> postgres:17',
    '.github/workflows/ci.yml:14 -> ghcr.io/x/y:latest'
  ]);
});

test('容器镜像写成表达式时无法核对，直接报错', () => {
  const text = [
    'jobs:',
    '  a:',
    '    runs-on: ubuntu-latest',
    '    container: ${{ matrix.image }}',
    '    steps: []'
  ].join('\n');
  assert.throws(() => unpinned(text), /ci\.yml:4: 容器镜像不能是表达式（\$\{\{ matrix\.image \}\}）/);
  const service = ['jobs:', '  a:', '    services:', '      pg: postgres:17', '    steps: []'].join('\n');
  assert.throws(() => unpinned(service), /jobs\.a\.services\.pg 必须是映射/);
});

test('workflow / action 之外的 YAML（dependabot、issue 模板）不按 action 规则检查', () => {
  assert.deepEqual(unpinned('version: 2\nupdates: []', '.github/dependabot.yml'), []);
});

// 复合 action（.github/actions/*/action.yml）里也 `uses:` 第三方 action，审计入口取整个 .github。
test('仓库现状：.github 下全部 workflow 与复合 action 通过（回归护栏）', async () => {
  const githubDir = path.resolve(import.meta.dirname, '../../.github');

  assert.deepEqual(await auditGithubDir(githubDir), []);
});
