import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkRequirements } from './check-requirements.mjs';
import { decodeLine } from './rxdb-links.mjs';

const story = (id, status = 'Done', extra = '', ac = '✅') => `---
id: ${id}
title: 生产核对
status: ${status}
priority: High
epic: BOM-EPIC-001
created: 2026-11-06
updated: 2026-11-06
tags: [bom]
dependsOn: []
capabilities: [rx:US-525]
${extra}---
# 生产核对

## 验收标准

| # | 前置条件 | 操作 | 预期结果 | 状态 |
| --- | --- | --- | --- | --- |
| 1 | 已有数据 | 核对 | 显示结果 | ${ac} |
`;

const view = `# 当前需求

| 状态 | 数量 |
| --- | --- |
| ✅ Done | 1 |
| 🚧 In Progress | 0 |
| 👀 In Review | 0 |
| 📝 Backlog | 0 |
| 🚫 Blocked | 0 |
| **合计** | 1 |

- ✅ [BOM-US-001](stories/platform/BOM-US-001-workspace.md)
`;

const template = id => `---\nid: ${id}\ntitle: [标题]\n---\n# 模板\n`;
const legacyEpic = 'epic-009-bom-domain-model';
const legacyStory = story('US-525')
  .replace('BOM-EPIC-001', legacyEpic)
  .replace('dependsOn: []\ncapabilities: [rx:US-525]\n', '');
const packageStory = story('PKG-US-001').replace('BOM-EPIC-001', 'PKG-EPIC-001').replace('rx:US-525', 'rx:US-001');
const packageFile = 'requirements/stories/domain/PKG-US-001-x.md';
const packageEpic = `---
id: PKG-EPIC-001
status: Done
---
## 故事

- [PKG-US-001](../stories/domain/PKG-US-001-x.md)
`;

async function fixture(t) {
  const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), 'bom-requirements-'));
  t.after(() => rm(workspaceRoot, { recursive: true, force: true }));
  const appRoot = path.join(workspaceRoot, 'apps/aiao-bom');
  const files = {
    'requirements/stories/domain/US-525-x.md': legacyStory,
    [`requirements/epics/${legacyEpic}.md`]: `---\nid: ${legacyEpic}\nstatus: Done\n---\n## 故事\n- [US-525](../stories/domain/US-525-x.md)\n`,
    // 门禁要求镜像索引必须存在；fixture 显式给一份不含 US-525 的索引，本地故事仍是 US-525 的来源。
    'requirements/external/rx-platform-stories.json': JSON.stringify([
      { id: 'US-001', title: '定义数据模型', path: 'requirements/stories/core/US-001-x.md', url: 'https://x' }
    ]),
    // 指向 aiao-io/rxdb 的绝对链接只能钉在这里登记的提交上。
    'requirements/external/rxdb-pinned-commits.json': JSON.stringify([
      { sha: 'a'.repeat(40), purpose: '测试用登记提交' }
    ]),
    'apps/aiao-bom/README.md': '# BOM 应用\n',
    'apps/aiao-bom/requirements/stories/platform/BOM-US-001-workspace.md': story('BOM-US-001'),
    'apps/aiao-bom/requirements/epics/BOM-EPIC-001.md':
      '---\nid: BOM-EPIC-001\nstatus: Done\n---\n\n- [BOM-US-001](../stories/platform/BOM-US-001-workspace.md)\n'
  };
  for (const file of [
    'README.md',
    'CONVENTIONS.md',
    'decisions.md',
    'future-requirements.md',
    'plans/README.md',
    'reviews/README.md',
    'code-scanning/README.md',
    'code-scanning/code-scanning.template.md'
  ]) {
    files[`apps/aiao-bom/requirements/${file}`] = '# 应用需求\n';
  }
  files['apps/aiao-bom/requirements/stories/story.template.md'] = template('BOM-US-XXX');
  files['apps/aiao-bom/requirements/epics/epic.template.md'] = template('BOM-EPIC-XXX');
  // 仓库根 requirements/ 是 BOM 四包的需求，模板与应用分开放；评审模板只在根目录一份。
  for (const file of ['README.md', 'CONVENTIONS.md', 'plans/README.md', 'reviews/README.md']) {
    files[`requirements/${file}`] = '# 包需求\n';
  }
  files['requirements/stories/story.template.md'] = template('PKG-US-XXX');
  files['requirements/epics/epic.template.md'] = template('PKG-EPIC-XXX');
  files['requirements/reviews/review.template.md'] = template('RV-<uuid>');
  for (const file of ['status-overview.md', 'roadmap.md', 'capability-matrix.md', 'verification-report.md']) {
    files[`apps/aiao-bom/requirements/${file}`] = view;
  }
  async function put(file, text) {
    const target = path.join(workspaceRoot, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, text);
  }
  for (const [file, text] of Object.entries(files)) await put(file, text);
  return { appRoot, workspaceRoot, put };
}

const appStory = 'apps/aiao-bom/requirements/stories/platform/BOM-US-001-workspace.md';

test('合法应用需求通过，应用统计独立于平台故事', async t => {
  const f = await fixture(t);
  const result = await checkRequirements(f);
  assert.deepEqual(result.errors, []);
  assert.equal(result.counts.total, 1);
});

test('缺少目录文件时报告具体路径', async t => {
  const f = await fixture(t);
  await rm(path.join(f.appRoot, 'requirements/decisions.md'));
  assert.match((await checkRequirements(f)).errors.join('\n'), /decisions\.md/);
});

test('YAML 语法错误、重复键和缺失字段均阻断', async t => {
  const f = await fixture(t);
  for (const text of [
    story('BOM-US-001').replace('tags: [bom]', 'tags: [bom'),
    story('BOM-US-001', 'Done', 'status: Backlog\n'),
    story('BOM-US-001').replace('priority: High\n', '')
  ]) {
    await f.put(appStory, text);
    assert.ok((await checkRequirements(f)).errors.length > 0);
  }
});

test('非法状态、日期与非列表依赖均阻断', async t => {
  const f = await fixture(t);
  for (const text of [
    story('BOM-US-001', 'Closed'),
    story('BOM-US-001').replace('updated: 2026-11-06', 'updated: yesterday'),
    story('BOM-US-001').replace('dependsOn: []', 'dependsOn: BOM-US-002')
  ]) {
    await f.put(appStory, text);
    assert.ok((await checkRequirements(f)).errors.length > 0);
  }
});

test('ID 重复、编号段和文件名不符均阻断', async t => {
  const f = await fixture(t);
  await f.put('apps/aiao-bom/requirements/stories/platform/BOM-US-002-copy.md', story('BOM-US-001'));
  assert.match((await checkRequirements(f)).errors.join('\n'), /重复|文件名/);
  await f.put(appStory, story('BOM-US-101'));
  assert.match((await checkRequirements(f)).errors.join('\n'), /编号段|文件名/);
});

test('AC 必须从 1 连续编号，Done 不得保留未验收项', async t => {
  const f = await fixture(t);
  for (const text of [
    story('BOM-US-001').replace('| 1 |', '| 2 |'),
    story('BOM-US-001', 'Done', '', '⚠️'),
    story('BOM-US-001', 'Done', '', '⬜'),
    story('BOM-US-001').replace(/\| 1 \|.*\n/, '')
  ]) {
    await f.put(appStory, text);
    assert.match((await checkRequirements(f)).errors.join('\n'), /AC/);
  }
});

test('候选 AC 必须存在且未标通过', async t => {
  const f = await fixture(t);
  await f.put(appStory, story('BOM-US-001', 'Done', 'candidate_acs: [1]\n', '⬜'));
  assert.deepEqual((await checkRequirements(f)).errors, []);
  for (const extra of [
    'candidate_acs: [2]\n',
    'candidate_acs: [1, 1]\n',
    'candidate_acs: [0]\n',
    'candidate_acs: [1]\n'
  ]) {
    await f.put(appStory, story('BOM-US-001', 'Done', extra));
    assert.match((await checkRequirements(f)).errors.join('\n'), /candidate_acs|候选/);
  }
});

test('硬依赖必须存在，Done 依赖必须关闭', async t => {
  const f = await fixture(t);
  await f.put(appStory, story('BOM-US-001').replace('dependsOn: []', 'dependsOn: [BOM-US-002]'));
  assert.match((await checkRequirements(f)).errors.join('\n'), /依赖.*不存在/);
  await f.put('apps/aiao-bom/requirements/stories/platform/BOM-US-002-next.md', story('BOM-US-002', 'Backlog'));
  assert.match((await checkRequirements(f)).errors.join('\n'), /依赖.*未关闭/);
});

test('硬依赖环必须拒绝', async t => {
  const f = await fixture(t);
  await f.put(appStory, story('BOM-US-001').replace('dependsOn: []', 'dependsOn: [BOM-US-002]'));
  await f.put(
    'apps/aiao-bom/requirements/stories/platform/BOM-US-002-next.md',
    story('BOM-US-002').replace('dependsOn: []', 'dependsOn: [BOM-US-001]')
  );
  assert.match((await checkRequirements(f)).errors.join('\n'), /依赖环/);
});

test('承诺项全部通过时，仅有未关闭的硬依赖才能保留 In Review', async t => {
  const f = await fixture(t);
  const review = story('BOM-US-001', 'In Review');
  const reason = /In Review.*全部通过/;
  await f.put(appStory, review);
  assert.match((await checkRequirements(f)).errors.join('\n'), reason);
  await f.put(appStory, review.replace('✅', '⚠️'));
  assert.doesNotMatch((await checkRequirements(f)).errors.join('\n'), reason);
  await f.put(appStory, review.replace('dependsOn: []', 'dependsOn: [BOM-US-002]'));
  const dep = 'apps/aiao-bom/requirements/stories/platform/BOM-US-002-next.md';
  await f.put(dep, story('BOM-US-002', 'In Progress', '', '⬜'));
  assert.doesNotMatch((await checkRequirements(f)).errors.join('\n'), reason);
  await f.put(dep, story('BOM-US-002'));
  assert.match((await checkRequirements(f)).errors.join('\n'), reason);
});

test('capabilities 校验平台命名空间与真实故事', async t => {
  const f = await fixture(t);
  for (const value of ['[US-525]', '[rx:US-9999]', '[rxdb:US-525]']) {
    await f.put(appStory, story('BOM-US-001').replace('[rx:US-525]', value));
    assert.match((await checkRequirements(f)).errors.join('\n'), /capabilities/);
  }
});

test('capabilities 也认平台故事镜像索引里的故事', async t => {
  const f = await fixture(t);
  const index = [
    { id: 'US-030', title: '声明式存储约束', path: 'requirements/stories/core/US-030-x.md', url: 'https://x' }
  ];
  await f.put('requirements/external/rx-platform-stories.json', JSON.stringify(index));
  await f.put(appStory, story('BOM-US-001').replace('[rx:US-525]', '[rx:US-525, rx:US-030]'));
  assert.deepEqual((await checkRequirements(f)).errors, []);
  await f.put(appStory, story('BOM-US-001').replace('[rx:US-525]', '[rx:US-031]'));
  assert.match((await checkRequirements(f)).errors.join('\n'), /capabilities 无效或故事不存在: rx:US-031/);
});

test('rxdb 平台故事镜像索引缺失时明确报错，不当成空集', async t => {
  const f = await fixture(t);
  await rm(path.join(f.workspaceRoot, 'requirements/external/rx-platform-stories.json'));
  assert.match(
    (await checkRequirements(f)).errors.join('\n'),
    /requirements\/external\/rx-platform-stories\.json: 镜像索引不存在/
  );
});

test('rxdb 平台故事镜像索引不是合法 JSON 时报一条带文件名的错误', async t => {
  const f = await fixture(t);
  await f.put('requirements/external/rx-platform-stories.json', '[{"id":"US-030",');
  assert.match(
    (await checkRequirements(f)).errors.join('\n'),
    /requirements\/external\/rx-platform-stories\.json: 不是合法 JSON/
  );
});

test('rxdb 平台故事镜像索引格式错误时阻断', async t => {
  const f = await fixture(t);
  await f.put('requirements/external/rx-platform-stories.json', '{"id":"US-030"}');
  assert.match((await checkRequirements(f)).errors.join('\n'), /rx-platform-stories\.json/);
});

test('所属 epic 必须存在，Done epic 不得包含未关闭故事', async t => {
  const f = await fixture(t);
  await f.put(appStory, story('BOM-US-001').replace('BOM-EPIC-001', 'BOM-EPIC-002'));
  assert.match((await checkRequirements(f)).errors.join('\n'), /epic/);
  await f.put(appStory, story('BOM-US-001', 'Backlog'));
  assert.match((await checkRequirements(f)).errors.join('\n'), /epic.*未关闭/);
});

test('所有派生视图都校验统计、遗漏与状态标记', async t => {
  const f = await fixture(t);
  for (const file of ['status-overview.md', 'roadmap.md', 'capability-matrix.md', 'verification-report.md']) {
    for (const text of [
      view.replace('| ✅ Done | 1 |', '| ✅ Done | 9 |'),
      view.replace('- ✅ [BOM-US-001]', '- ⬜ [BOM-US-001]'),
      view.replace(/- ✅ \[BOM-US-001\].*\n/, '')
    ]) {
      await f.put(`apps/aiao-bom/requirements/${file}`, text);
      assert.match((await checkRequirements(f)).errors.join('\n'), new RegExp(file.replace('.', '\\.')));
    }
    await f.put(`apps/aiao-bom/requirements/${file}`, view);
  }
});

test('本地链接和标题锚点必须能解析', async t => {
  const f = await fixture(t);
  for (const link of ['[不存在](missing.md)', '[坏标题](#missing)', '[源码](../README.md#missing)']) {
    await f.put('apps/aiao-bom/requirements/README.md', `# 应用需求\n\n${link}\n`);
    assert.match((await checkRequirements(f)).errors.join('\n'), /链接目标不存在|标题锚点/);
  }
});

test('仓库根 requirements/ 里随迁的平台故事链接也必须能解析', async t => {
  const f = await fixture(t);
  await f.put(
    'requirements/stories/domain/US-525-x.md',
    '---\nid: US-525\nstatus: Done\n---\n\n[US-030](../core/US-030-declarative-storage-constraints.md)\n'
  );
  assert.match(
    (await checkRequirements(f)).errors.join('\n'),
    /requirements\/stories\/domain\/US-525-x\.md: 链接目标不存在 → \.\.\/core\/US-030/
  );
});

test('评审模板只在仓库根：应用目录不再要求 reviews/review.template.md，根目录缺了才报', async t => {
  const f = await fixture(t);
  assert.deepEqual((await checkRequirements(f)).errors, []);
  await rm(path.join(f.workspaceRoot, 'requirements/reviews/review.template.md'));
  assert.match(
    (await checkRequirements(f)).errors.join('\n'),
    /仓库根 requirements\/reviews\/review\.template\.md: 必需文件不存在/
  );
});

test('仓库根 requirements/ 的包需求模板缺失时报出具体路径', async t => {
  for (const file of [
    'README.md',
    'CONVENTIONS.md',
    'stories/story.template.md',
    'epics/epic.template.md',
    'plans/README.md',
    'reviews/README.md'
  ]) {
    const f = await fixture(t);
    await rm(path.join(f.workspaceRoot, 'requirements', file));
    assert.match(
      (await checkRequirements(f)).errors.join('\n'),
      new RegExp(`仓库根 requirements/${file.replace('.', '\\.')}: 必需文件不存在`)
    );
  }
});

test('模板的 frontmatter id 必须保持占位符，不能在模板里写成真实编号', async t => {
  const cases = [
    ['apps/aiao-bom/requirements/stories/story.template.md', 'BOM-US-007', 'BOM-US-XXX'],
    ['apps/aiao-bom/requirements/epics/epic.template.md', 'BOM-EPIC-002', 'BOM-EPIC-XXX'],
    ['requirements/stories/story.template.md', 'PKG-US-001', 'PKG-US-XXX'],
    ['requirements/epics/epic.template.md', 'PKG-EPIC-001', 'PKG-EPIC-XXX'],
    ['requirements/reviews/review.template.md', 'RV-1', 'RV-<uuid>']
  ];
  for (const [file, id, placeholder] of cases) {
    const f = await fixture(t);
    await f.put(file, template(id));
    assert.match(
      (await checkRequirements(f)).errors.join('\n'),
      new RegExp(`${file}: 模板 id 必须是占位符 ${placeholder}`)
    );
  }
});

test('随迁包故事同样检查状态、连续编号、验收完成和领域号段', async t => {
  const f = await fixture(t);
  for (const [source, reason] of [
    [legacyStory.replace('status: Done', 'status: Closed'), /非法 status/],
    [legacyStory.replace('| 1 |', '| 2 |'), /AC 必须/],
    [legacyStory.replace('✅', '⬜'), /Done 的 AC#1/],
    [legacyStory.replace('US-525', 'US-526'), /非法 ID|编号段/]
  ]) {
    await f.put('requirements/stories/domain/US-525-x.md', source);
    assert.match((await checkRequirements(f)).errors.join('\n'), reason);
  }
});

test('包依赖只认包故事，平台能力只认镜像，应用状态独立', async t => {
  const f = await fixture(t);
  await f.put('requirements/epics/PKG-EPIC-001.md', packageEpic);
  await f.put(packageFile, packageStory.replace('dependsOn: []', 'dependsOn: [US-525]'));
  const valid = await checkRequirements(f);
  assert.deepEqual(valid.errors, []);
  assert.equal(valid.counts.total, 1);
  for (const [source, reason] of [
    [packageStory.replace('dependsOn: []', 'dependsOn: [PKG-US-001]'), /硬依赖环/],
    [packageStory.replace('dependsOn: []', 'dependsOn: [BOM-US-001]'), /依赖 BOM-US-001 不存在/],
    [packageStory.replace('dependsOn: []', ''), /dependsOn/],
    [packageStory.replace('rx:US-001', 'rx:US-525'), /capabilities 无效/],
    [packageStory.replace('PKG-US-001', 'PKG-US-101'), /编号段/],
    [packageStory.replace('status: Done', 'status: Backlog'), /Done epic 包含未关闭故事/]
  ]) {
    await f.put(packageFile, source);
    assert.match((await checkRequirements(f)).errors.join('\n'), reason);
  }
  await f.put(packageFile, packageStory.replace('dependsOn: []', 'dependsOn: [US-525]'));
  await f.put('requirements/stories/domain/US-525-x.md', legacyStory.replace('status: Done', 'status: In Review'));
  assert.match((await checkRequirements(f)).errors.join('\n'), /依赖 US-525 未关闭/);
});

test('capabilities 认仓库根的包故事 PKG-US-XXX，但模板本身不算故事', async t => {
  const f = await fixture(t);
  await f.put('requirements/epics/PKG-EPIC-001.md', packageEpic.replace('status: Done', 'status: Backlog'));
  await f.put(packageFile, packageStory.replace('status: Done', 'status: Backlog'));
  await f.put(appStory, story('BOM-US-001').replace('[rx:US-525]', '[rx:US-525, PKG-US-001]'));
  assert.deepEqual((await checkRequirements(f)).errors, []);
  await f.put(appStory, story('BOM-US-001').replace('[rx:US-525]', '[PKG-US-XXX]'));
  assert.match((await checkRequirements(f)).errors.join('\n'), /capabilities 无效或故事不存在: PKG-US-XXX/);
  await f.put(appStory, story('BOM-US-001').replace('[rx:US-525]', '[PKG-US-002]'));
  assert.match((await checkRequirements(f)).errors.join('\n'), /capabilities 无效或故事不存在: PKG-US-002/);
});

// 钉 SHA 门禁（共性规格 P）：在原文上逐行、逐处扫描每一处 github.com/aiao-io/rxdb 与 raw.githubusercontent.com/aiao-io/rxdb，
// 不论写法、也不论 GitHub 是否把它渲染成链接；不认识的一律报错。
const SHA = 'a'.repeat(40);
const PINNED = `https://github.com/aiao-io/rxdb/blob/${SHA}/a.md`;
const UNPINNED = 'https://github.com/aiao-io/rxdb/blob/main/b.md';
const REGISTRY = 'requirements/external/rxdb-pinned-commits.json';
const PAGES =
  '仓库根、pull/<N>（及 files / commits / checks）、issues/<N>、commit/<40 位 SHA>、actions/runs/<N>（及 job / attempts）';
const at = (line, file = 'requirements/README.md') => `${file}:${line}`;
const unpinnedAt = (line, snippet = UNPINNED.slice(8), file = undefined) =>
  `${at(line, file)}: 指向 aiao-io/rxdb 的文件引用没有钉 40 位提交 SHA → ${snippet}；改成 ${REGISTRY} 里登记的提交`;
const unregisteredAt = (line, snippet, file = undefined) =>
  `${at(line, file)}: 指向 aiao-io/rxdb 的文件引用钉的提交没有登记 → ${snippet}；把提交登记进 ${REGISTRY}，或改用已登记的提交`;
const unknownAt = (line, snippet) =>
  `${at(line)}: 无法识别的 aiao-io/rxdb 链接写法 → ${snippet}；文件引用写成 blob|tree|raw|blame/<登记的 40 位 SHA>/…，页面只放行${PAGES}`;
const dotAt = (line, snippet) =>
  `${at(line)}: aiao-io/rxdb 链接里有 . 或 .. 路径段，会伪装成别的页面 → ${snippet}；去掉 . / .. 段，直接写目标路径`;
const errorsOf = async (t, body, file = 'requirements/README.md') => {
  const f = await fixture(t);
  await f.put(file, file.endsWith('.template.md') ? `---\nid: PKG-US-XXX\n---\n${body}\n` : `# 包需求\n\n${body}\n`);
  return (await checkRequirements(f)).errors;
};

test('登记过的 SHA 放行；未钉、短 SHA、未登记的报错，模板里的也查', async t => {
  assert.deepEqual(await errorsOf(t, `[约定](${PINNED})`, 'requirements/CONVENTIONS.md'), []);
  assert.deepEqual(await errorsOf(t, `[x](${UNPINNED})`), [unpinnedAt(3)]);
  assert.deepEqual(
    await errorsOf(
      t,
      '[x](https://github.com/aiao-io/rxdb/tree/3e75ddd35/requirements)',
      'requirements/stories/story.template.md'
    ),
    [unpinnedAt(4, 'github.com/aiao-io/rxdb/tree/3e75ddd35/requirements', 'requirements/stories/story.template.md')]
  );
  const raw = `https://github.com/aiao-io/rxdb/raw/${'b'.repeat(40)}/x.json`;
  assert.deepEqual(await errorsOf(t, `[x](${raw})`, 'apps/aiao-bom/requirements/README.md'), [
    unregisteredAt(3, raw.slice(8), 'apps/aiao-bom/requirements/README.md')
  ]);
});

test('各种写法都扫到：引用式、尖括号、裸 URL、raw 域名、大小写、无路径 tree、协议相对、无协议、www、http、blame', async t => {
  const cases = [
    ['[r]: https://github.com/aiao-io/rxdb/blob/main/README.md', 'github.com/aiao-io/rxdb/blob/main/README.md'],
    ['见 <https://github.com/aiao-io/rxdb/blob/main/README.md>', 'github.com/aiao-io/rxdb/blob/main/README.md'],
    ['裸链接 https://github.com/aiao-io/rxdb/tree/main/packages 也算', 'github.com/aiao-io/rxdb/tree/main/packages'],
    [
      'https://raw.githubusercontent.com/aiao-io/rxdb/main/package.json',
      'raw.githubusercontent.com/aiao-io/rxdb/main/package.json'
    ],
    ['[x](https://GitHub.com/Aiao-io/RxDB/blob/main/README.md)', 'GitHub.com/Aiao-io/RxDB/blob/main/README.md'],
    ['[x](https://github.com/aiao-io/rxdb/tree/main)', 'github.com/aiao-io/rxdb/tree/main'],
    ['[x](//github.com/aiao-io/rxdb/blob/main/a)', 'github.com/aiao-io/rxdb/blob/main/a'],
    ['写成 github.com/aiao-io/rxdb/blob/main/a 也算', 'github.com/aiao-io/rxdb/blob/main/a'],
    ['www.github.com/aiao-io/rxdb/blob/main/w.md', 'www.github.com/aiao-io/rxdb/blob/main/w.md'],
    ['http://github.com/aiao-io/rxdb/blob/main/h.md', 'github.com/aiao-io/rxdb/blob/main/h.md'],
    ['https://github.com/aiao-io/rxdb/blame/main/x.ts', 'github.com/aiao-io/rxdb/blame/main/x.ts']
  ];
  for (const [body, snippet] of cases) assert.deepEqual(await errorsOf(t, body), [unpinnedAt(3, snippet)], body);
});

test('解析器对不上 GitHub 渲染的六类写法都扫到：未闭合的 [、HTML 块、实体编码 / 开头空白 / 反斜杠、srcset、百分号编码的 owner、截断后的 /../..', async t => {
  assert.deepEqual(await errorsOf(t, '[见 https://github.com/aiao-io/rxdb/blob/main/a.md'), [
    unpinnedAt(3, 'github.com/aiao-io/rxdb/blob/main/a.md')
  ]);
  assert.deepEqual(
    await errorsOf(
      t,
      '<details>\n<summary>旧链接</summary>\nhttps://github.com/aiao-io/rxdb/blob/main/a.md\n</details>\n\n<table><tr><td>https://github.com/aiao-io/rxdb/tree/dev</td></tr></table>'
    ),
    [unpinnedAt(5, 'github.com/aiao-io/rxdb/blob/main/a.md'), unpinnedAt(8, 'github.com/aiao-io/rxdb/tree/dev')]
  );
  const encoded = 'github.com&#47;aiao-io&#x2F;rxdb&sol;blob&#47;main&#47;e.md';
  assert.deepEqual(await errorsOf(t, `<a href="&#104;ttps://${encoded}">x</a>`), [unpinnedAt(3, encoded)]);
  assert.deepEqual(await errorsOf(t, '<a href=" https://github.com/aiao-io/rxdb/blob/main/s.md">x</a>'), [
    unpinnedAt(3, 'github.com/aiao-io/rxdb/blob/main/s.md')
  ]);
  assert.deepEqual(await errorsOf(t, '[x](https:\\\\github.com\\aiao-io\\rxdb\\blob\\main\\b.md)'), [
    unpinnedAt(3, 'github.com\\aiao-io\\rxdb\\blob\\main\\b.md')
  ]);
  assert.deepEqual(
    await errorsOf(
      t,
      `<img srcset="https://raw.githubusercontent.com/aiao-io/rxdb/${SHA}/a.png 1x, https://raw.githubusercontent.com/aiao-io/rxdb/main/b.png 2x">`
    ),
    [unpinnedAt(3, 'raw.githubusercontent.com/aiao-io/rxdb/main/b.png')]
  );
  assert.deepEqual(await errorsOf(t, 'https://github.com/%61iao-io/%72xdb/blob/main/p.md'), [
    unpinnedAt(3, 'github.com/%61iao-io/%72xdb/blob/main/p.md')
  ]);
  assert.deepEqual(await errorsOf(t, 'https://github.com/aiao-io/rxdb/pull/275，/../../blob/main/a.md'), [
    dotAt(3, 'github.com/aiao-io/rxdb/pull/275，/../../blob/main/a.md')
  ]);
});

test('点段伪装：. / .. / %2e%2e 段一律报错', async t => {
  for (const path of [
    'pull/275/../../blob/main/a.md',
    'pull/275/%2e%2e/%2E%2E/blob/main/a.md',
    'issues/9/../../tree/main',
    'pull/275/.',
    'pull/275/..',
    `blob/${SHA}/x/y/../../../../blob/main/z.md`,
    './blob/main/a.md'
  ]) {
    const errors = await errorsOf(t, `https://github.com/aiao-io/rxdb/${path}`);
    assert.equal(errors.length, 1, path);
    assert.match(errors[0], /aiao-io\/rxdb 链接里有 \. 或 \.\. 路径段/, path);
  }
});

test('相邻链接、徽章、一行多个 URL、YAML 列表、代码块与行内代码：每一处单独判定', async t => {
  const cases = [
    `[a](${PINNED})[b](${UNPINNED})`,
    `[a](${PINNED}),[b](${UNPINNED})`,
    `[![ci](https://github.com/aiao-io/rxdb/blob/${SHA}/badge.svg)](${UNPINNED})`,
    `![a](${PINNED})![b](${UNPINNED})`,
    `**[a](https://github.com/aiao-io/rxdb/pull/1)**,**[b](${UNPINNED})**`,
    `[a](https://github.com/aiao-io/rxdb/pull/1) [b](https://github.com/aiao-io/rxdb/pull/2) ${UNPINNED}`,
    `${PINNED}，${UNPINNED}`,
    `${PINNED},${UNPINNED}`,
    `https://github.com/aiao-io/rxdb[x](${UNPINNED})`,
    `[github.com/aiao-io/rxdb](<${UNPINNED}>)`,
    `\`fetch("${UNPINNED}")\``
  ];
  for (const body of cases) assert.deepEqual(await errorsOf(t, body), [unpinnedAt(3)], body);
  assert.deepEqual(await errorsOf(t, `\`\`\`yaml\nrefs: ['${PINNED}', '${UNPINNED}']\n\`\`\``), [unpinnedAt(4)]);
  const f = await fixture(t);
  await f.put(
    'requirements/README.md',
    `---\npr: https://github.com/aiao-io/rxdb/pull/3\nrefs: ['${PINNED}','${UNPINNED}']\n---\n\n# 包需求\n`
  );
  assert.deepEqual((await checkRequirements(f)).errors, [unpinnedAt(3)]);
});

test('合法写法不误报：相邻 pull 链接、仓库根、URL 后加了空格、白名单子页、commit、actions 运行、空段折叠', async t => {
  assert.deepEqual(
    await errorsOf(
      t,
      [
        '[a](https://github.com/aiao-io/rxdb/pull/1)[b](https://github.com/aiao-io/rxdb/pull/2)',
        'https://github.com/aiao-io/rxdb/pull/1 https://github.com/aiao-io/rxdb/pull/2',
        '[仓库](https://github.com/aiao-io/rxdb) https://github.com/aiao-io/rxdb?tab=readme https://github.com/aiao-io/rxdb#readme 仓库 https://github.com/aiao-io/rxdb。',
        'https://github.com/aiao-io/rxdb/pull/275 已合并到 main',
        '“https://github.com/aiao-io/rxdb/pull/275 ”（https://github.com/aiao-io/rxdb/issues/12 ）里',
        'https://github.com/aiao-io/rxdb/pull/275/files https://github.com/aiao-io/rxdb/pull/275/commits/ https://github.com/aiao-io/rxdb/pull/275#discussion',
        `https://github.com/aiao-io/rxdb/commit/${'d'.repeat(40)}.`,
        '见 https://github.com/aiao-io/rxdb/pull/275. 与 https://github.com/aiao-io/rxdb/issues/9, 以及 https://github.com/aiao-io/rxdb/pull/275/files;',
        'https://github.com/aiao-io/rxdb/actions/runs/123 https://github.com/aiao-io/rxdb/actions/runs/123/job/456',
        'https://github.com/aiao-io/rxdb/pull//275 https://github.com//aiao-io//rxdb',
        `https://github.com/aiao-io/rxdb/blob/${SHA}/docs/a(1).md https://github.com/aiao-io/rxdb/blob/${SHA}/%E9%9C%80%E6%B1%82.md https://github.com/aiao-io/rxdb/blob/${SHA}/需求.md`
      ].join('\n')
    ),
    []
  );
});

test('别的仓库、别的主机不误扫：rxdb-test、rxdb.git、notgithub.com、github.com.evil', async t => {
  assert.deepEqual(
    await errorsOf(
      t,
      [
        'https://github.com/aiao-io/rxdb-test/blob/main/x',
        'https://github.com/aiao-io/rxdb.git',
        'https://notgithub.com/aiao-io/rxdb/blob/main/x',
        'https://my-github.com/aiao-io/rxdb/blob/main/x',
        'https://github.com.evil/aiao-io/rxdb/blob/main/x',
        'https://github.com/aiao-io/rxdb_other/blob/main/x'
      ].join('\n')
    ),
    []
  );
});

test('不认识的页面一律报无法识别（fail closed），段数按白名单写死', async t => {
  for (const [path, snippet] of [
    ['releases/tag/v0.0.29', 'releases/tag/v0.0.29'],
    ['commit/3e75ddd35', 'commit/3e75ddd35'],
    ['pull/275/foo', 'pull/275/foo'],
    ['pull/275/files/x', 'pull/275/files/x'],
    ['issues/9/files', 'issues/9/files'],
    [`commit/${'d'.repeat(40)}/x`, `commit/${'d'.repeat(40)}/x`],
    ['actions/runs/123/logs', 'actions/runs/123/logs'],
    ['wiki', 'wiki'],
    ['pull/%E4', 'pull/%E4']
  ]) {
    assert.deepEqual(
      await errorsOf(t, `https://github.com/aiao-io/rxdb/${path}`),
      [unknownAt(3, `github.com/aiao-io/rxdb/${snippet}`)],
      path
    );
  }
  // 文件引用缺 ref 也不放行
  assert.deepEqual(await errorsOf(t, 'https://github.com/aiao-io/rxdb/blob'), [
    unpinnedAt(3, 'github.com/aiao-io/rxdb/blob')
  ]);
});

// P 补充（bom#3 第三轮）：owner / repo 之间允许多个斜杠、空段折叠、段内读到边界字符为止（允许非 ASCII）、点段覆盖整条路径。
test('owner、repo 之间的多个斜杠与路径里的空段都折叠后判定', async t => {
  for (const url of [
    'https://github.com//aiao-io//rxdb/blob/main/a.md',
    'https://github.com/aiao-io//rxdb/tree/main',
    'https://github.com/aiao-io/rxdb//blob/main/a.md',
    'https://raw.githubusercontent.com//aiao-io/rxdb//main/a.md'
  ]) {
    const errors = await errorsOf(t, url);
    assert.equal(errors.length, 1, url);
    assert.match(errors[0], /指向 aiao-io\/rxdb 的文件引用没有钉 40 位提交 SHA/, url);
  }
});

test('段里允许非 ASCII：pull/275，已合并 不是纯数字，报无法识别并提示加空格；中文后面的 /../.. 照样是点段', async t => {
  const hint = '；URL 后面紧跟的文字被读进了路径（GitHub 也会把它并进链接），在 URL 后加空格';
  for (const [body, snippet] of [
    ['https://github.com/aiao-io/rxdb/pull/275，已合并到 main', 'github.com/aiao-io/rxdb/pull/275，已合并到'],
    ['“https://github.com/aiao-io/rxdb/pull/275”', 'github.com/aiao-io/rxdb/pull/275”'],
    ['（https://github.com/aiao-io/rxdb/issues/12）里', 'github.com/aiao-io/rxdb/issues/12）里']
  ]) {
    assert.deepEqual(await errorsOf(t, body), [unknownAt(3, snippet) + hint], body);
  }
  assert.deepEqual(await errorsOf(t, 'https://github.com/aiao-io/rxdb/pull/275中/../../blob/main/a.md'), [
    dotAt(3, 'github.com/aiao-io/rxdb/pull/275中/../../blob/main/a.md')
  ]);
  assert.deepEqual(
    await errorsOf(t, `https://github.com/aiao-io/rxdb/blob/${SHA}/a/b/c/../../../../../blob/main/z.md`),
    [dotAt(3, `github.com/aiao-io/rxdb/blob/${SHA}/a/b/c/../../../../../blob/main/z.md`)]
  );
  assert.deepEqual(await errorsOf(t, `https://github.com/aiao-io/rxdb/blob/${SHA}/%E9%9C%80/%2E%2E/%2e/x.md`), [
    dotAt(3, `github.com/aiao-io/rxdb/blob/${SHA}/%E9%9C%80/%2E%2E/%2e/x.md`)
  ]);
});

test('模板占位符：只有 *.template.md 里 ref 写成 <…> 或 XXX 放行，普通文档照报', async t => {
  const body = [
    'https://github.com/aiao-io/rxdb/blob/<sha>/requirements/CONVENTIONS.md',
    'https://github.com/aiao-io/rxdb/tree/XXX/packages',
    'https://raw.githubusercontent.com/aiao-io/rxdb/<ref>/package.json'
  ].join('\n');
  assert.deepEqual(await errorsOf(t, body, 'requirements/stories/story.template.md'), []);
  assert.deepEqual(await errorsOf(t, body), [
    unpinnedAt(3, 'github.com/aiao-io/rxdb/blob/'),
    unpinnedAt(4, 'github.com/aiao-io/rxdb/tree/XXX/packages'),
    unpinnedAt(5, 'raw.githubusercontent.com/aiao-io/rxdb/')
  ]);
});

test('decodeLine：解码实体（命名、数字、旧式无分号）、反斜杠换成 /、只解码 unreserved 的 %XX，并记住每个字符的原文位置', () => {
  assert.equal(decodeLine('&#104;ttps&colon;&sol;&#x2F;a&amp;b &nbsp;&ltc').text, 'https://a&b  <c');
  assert.equal(decodeLine('a\\b&#92;c').text, 'a/b/c');
  assert.equal(decodeLine('%61%2D%2e%7E%2F%25%5C').text, 'a-.~%2F%25%5C');
  assert.equal(decodeLine('&unknown; & &;').text, '&unknown; & &;');
  const { text, origin } = decodeLine('x&#47;y');
  assert.equal(text, 'x/y');
  assert.deepEqual(origin, [
    [0, 1],
    [1, 6],
    [6, 7]
  ]);
});

test('rxdb 固定提交登记表缺失或格式不对时明确报错', async t => {
  const f = await fixture(t);
  await rm(path.join(f.workspaceRoot, 'requirements/external/rxdb-pinned-commits.json'));
  assert.match((await checkRequirements(f)).errors.join('\n'), /rxdb-pinned-commits\.json: 登记表不存在/);
  const g = await fixture(t);
  await g.put('requirements/external/rxdb-pinned-commits.json', '[{"sha":"main"}]');
  assert.match(
    (await checkRequirements(g)).errors.join('\n'),
    /rxdb-pinned-commits\.json: 必须是 \[\{sha: 40 位提交, purpose\}\] 列表/
  );
});

test('无 frontmatter 的故事辅助材料不进入状态统计，截断 YAML 仍拒绝', async t => {
  const f = await fixture(t);
  const auxiliary = 'apps/aiao-bom/requirements/stories/platform/BOM-US-001-evidence.md';
  await f.put(auxiliary, '# 工作区证据\n\n辅助材料不参与状态统计。\n');
  assert.deepEqual((await checkRequirements(f)).errors, []);
  await f.put(auxiliary, '---\nid: BOM-US-002\nstatus: Done\n');
  assert.match((await checkRequirements(f)).errors.join('\n'), /YAML/);
});

test('epic 使用根约定的三态与精确文件名', async t => {
  const f = await fixture(t);
  const file = 'apps/aiao-bom/requirements/epics/BOM-EPIC-001.md';
  await f.put(
    file,
    '---\nid: BOM-EPIC-001\nstatus: In Review\n---\n\n- [BOM-US-001](../stories/platform/BOM-US-001-workspace.md)\n'
  );
  assert.match((await checkRequirements(f)).errors.join('\n'), /epic status/);
  await rm(path.join(f.workspaceRoot, file));
  await f.put(
    file.replace('.md', '-wrong.md'),
    '---\nid: BOM-EPIC-001\nstatus: Done\n---\n\n- [BOM-US-001](../stories/platform/BOM-US-001-workspace.md)\n'
  );
  assert.match((await checkRequirements(f)).errors.join('\n'), /epic.*文件名/);
});

test('承接 AC 必须指向存在的应用故事及源 AC', async t => {
  const f = await fixture(t);
  for (const extra of [
    'inherited_acs:\n  - from: BOM-US-999\n    ac: 1\n',
    'inherited_acs:\n  - from: BOM-US-001\n    ac: 9\n'
  ]) {
    await f.put(appStory, story('BOM-US-001', 'Done', extra));
    assert.match((await checkRequirements(f)).errors.join('\n'), /inherited_acs/);
  }
});
