import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkRequirements } from './check-requirements.mjs';
import { classifyRxdbUrl, urlsInText } from './rxdb-links.mjs';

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
capabilities: [rxdb:US-525]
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

async function fixture(t) {
  const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), 'bom-requirements-'));
  t.after(() => rm(workspaceRoot, { recursive: true, force: true }));
  const appRoot = path.join(workspaceRoot, 'apps/aiao-bom');
  const files = {
    'requirements/stories/domain/US-525-x.md': '---\nid: US-525\nstatus: Done\n---\n',
    // 门禁要求镜像索引必须存在；fixture 显式给一份不含 US-525 的索引，本地故事仍是 US-525 的来源。
    'requirements/external/rxdb-platform-stories.json': JSON.stringify([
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

test('capabilities 校验平台命名空间与真实故事', async t => {
  const f = await fixture(t);
  for (const value of ['[US-525]', '[rxdb:US-9999]']) {
    await f.put(appStory, story('BOM-US-001').replace('[rxdb:US-525]', value));
    assert.match((await checkRequirements(f)).errors.join('\n'), /capabilities/);
  }
});

test('capabilities 也认 rxdb 平台故事镜像索引里的故事', async t => {
  const f = await fixture(t);
  const index = [
    { id: 'US-030', title: '声明式存储约束', path: 'requirements/stories/core/US-030-x.md', url: 'https://x' }
  ];
  await f.put('requirements/external/rxdb-platform-stories.json', JSON.stringify(index));
  await f.put(appStory, story('BOM-US-001').replace('[rxdb:US-525]', '[rxdb:US-525, rxdb:US-030]'));
  assert.deepEqual((await checkRequirements(f)).errors, []);
  await f.put(appStory, story('BOM-US-001').replace('[rxdb:US-525]', '[rxdb:US-031]'));
  assert.match((await checkRequirements(f)).errors.join('\n'), /capabilities 无效或故事不存在: rxdb:US-031/);
});

test('rxdb 平台故事镜像索引缺失时明确报错，不当成空集', async t => {
  const f = await fixture(t);
  await rm(path.join(f.workspaceRoot, 'requirements/external/rxdb-platform-stories.json'));
  assert.match(
    (await checkRequirements(f)).errors.join('\n'),
    /requirements\/external\/rxdb-platform-stories\.json: 镜像索引不存在/
  );
});

test('rxdb 平台故事镜像索引不是合法 JSON 时报一条带文件名的错误', async t => {
  const f = await fixture(t);
  await f.put('requirements/external/rxdb-platform-stories.json', '[{"id":"US-030",');
  assert.match(
    (await checkRequirements(f)).errors.join('\n'),
    /requirements\/external\/rxdb-platform-stories\.json: 不是合法 JSON/
  );
});

test('rxdb 平台故事镜像索引格式错误时阻断', async t => {
  const f = await fixture(t);
  await f.put('requirements/external/rxdb-platform-stories.json', '{"id":"US-030"}');
  assert.match((await checkRequirements(f)).errors.join('\n'), /rxdb-platform-stories\.json/);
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

test('capabilities 认仓库根的包故事 PKG-US-XXX，但模板本身不算故事', async t => {
  const f = await fixture(t);
  await f.put('requirements/stories/domain/PKG-US-001-x.md', '---\nid: PKG-US-001\nstatus: Backlog\n---\n');
  await f.put(appStory, story('BOM-US-001').replace('[rxdb:US-525]', '[rxdb:US-525, PKG-US-001]'));
  assert.deepEqual((await checkRequirements(f)).errors, []);
  await f.put(appStory, story('BOM-US-001').replace('[rxdb:US-525]', '[PKG-US-XXX]'));
  assert.match((await checkRequirements(f)).errors.join('\n'), /capabilities 无效或故事不存在: PKG-US-XXX/);
  await f.put(appStory, story('BOM-US-001').replace('[rxdb:US-525]', '[PKG-US-002]'));
  assert.match((await checkRequirements(f)).errors.join('\n'), /capabilities 无效或故事不存在: PKG-US-002/);
});

test('指向 aiao-io/rxdb 的绝对链接必须钉在登记过的 40 位 SHA 上，模板里的也查', async t => {
  const registered = `https://github.com/aiao-io/rxdb/blob/${'a'.repeat(40)}/requirements/CONVENTIONS.md`;
  const f = await fixture(t);
  await f.put('requirements/CONVENTIONS.md', `# 包需求\n\n[约定](${registered})\n`);
  assert.deepEqual((await checkRequirements(f)).errors, []);
  const cases = [
    [
      'requirements/README.md',
      'https://github.com/aiao-io/rxdb/blob/main/README.md',
      /requirements\/README\.md:3: 指向 aiao-io\/rxdb 的文件引用没有钉 40 位提交 SHA → main/
    ],
    [
      'requirements/stories/story.template.md',
      'https://github.com/aiao-io/rxdb/tree/3e75ddd35/requirements',
      /story\.template\.md:5: 指向 aiao-io\/rxdb 的文件引用没有钉 40 位提交 SHA → 3e75ddd35/
    ],
    [
      'apps/aiao-bom/requirements/README.md',
      `https://github.com/aiao-io/rxdb/raw/${'b'.repeat(40)}/x.json`,
      /apps\/aiao-bom\/requirements\/README\.md:3: 指向 aiao-io\/rxdb 的文件引用钉的提交没有登记 → b{40}/
    ]
  ];
  for (const [file, link, pattern] of cases) {
    const g = await fixture(t);
    const base = file.endsWith('.template.md') ? `---\nid: PKG-US-XXX\n---\n` : '# 文档\n';
    await g.put(file, `${base}\n[链接](${link})\n`);
    assert.match((await checkRequirements(g)).errors.join('\n'), pattern);
  }
});

test('指向 aiao-io/rxdb 的文件引用不论写法都要钉登记的 SHA：引用式、尖括号、裸 URL、raw 域名、大小写、无路径 tree', async t => {
  const sha = 'a'.repeat(40);
  const cases = [
    [`[r]: https://github.com/aiao-io/rxdb/blob/main/README.md`, 'main'],
    [`见 <https://github.com/aiao-io/rxdb/blob/main/README.md>`, 'main'],
    [`裸链接 https://github.com/aiao-io/rxdb/tree/main/packages 也算`, 'main'],
    [`https://raw.githubusercontent.com/aiao-io/rxdb/main/package.json`, 'main'],
    [`[x](https://GitHub.com/Aiao-io/RxDB/blob/dev/README.md)`, 'dev'],
    [`[x](https://github.com/aiao-io/rxdb/tree/main)`, 'main'],
    [`[x](https://github.com/aiao-io/rxdb/raw/${'c'.repeat(40)}/x.json)`, 'c'.repeat(40)]
  ];
  for (const [text, ref] of cases) {
    const f = await fixture(t);
    await f.put('requirements/README.md', `# 包需求\n\n${text}\n`);
    assert.match(
      (await checkRequirements(f)).errors.join('\n'),
      new RegExp(
        `requirements/README\\.md:3: 指向 aiao-io/rxdb 的文件引用(没有钉 40 位提交 SHA|钉的提交没有登记) → ${ref}（`
      ),
      text
    );
  }
  // 登记过的 SHA，各种写法都放行
  const g = await fixture(t);
  await g.put(
    'requirements/README.md',
    `# 包需求\n\n[r]: https://github.com/aiao-io/rxdb/blob/${sha}/README.md\n<https://raw.githubusercontent.com/aiao-io/rxdb/${sha}/package.json>\nhttps://github.com/Aiao-io/RxDB/tree/${sha}\n`
  );
  assert.deepEqual((await checkRequirements(g)).errors, []);
});

test('裸 URL 后面的标点、CJK 括号引号、markdown 强调符号不算进链接，合法引用不误报', async t => {
  const sha = 'a'.repeat(40);
  const pr = 'https://github.com/aiao-io/rxdb/pull/275';
  const f = await fixture(t);
  await f.put(
    'requirements/README.md',
    [
      '# 包需求',
      '',
      `见 ${pr}.`,
      `${pr}, 已合并`,
      `${pr}，已合并`,
      `提交 https://github.com/aiao-io/rxdb/commit/${'d'.repeat(40)}.`,
      `目录 https://github.com/aiao-io/rxdb/tree/${sha}.`,
      `「${pr}」`,
      `【${pr}】`,
      `**${pr}**`,
      `_${pr}_`,
      `${pr}！`,
      `仓库 https://github.com/aiao-io/rxdb。`,
      `\`${pr}\`;`
    ].join('\n')
  );
  assert.deepEqual((await checkRequirements(f)).errors, []);
  // 去掉标点后的 URL 既用来分类也用来报错，报出来的就是真正检查的那个
  const g = await fixture(t);
  await g.put('requirements/README.md', '# 包需求\n\n见 https://github.com/aiao-io/rxdb/blob/main/README.md。\n');
  assert.deepEqual((await checkRequirements(g)).errors, [
    'requirements/README.md:3: 指向 aiao-io/rxdb 的文件引用没有钉 40 位提交 SHA → main（https://github.com/aiao-io/rxdb/blob/main/README.md）'
  ]);
});

// 分词规则见共性规格 M：URL 只认 ASCII，遇到非 ASCII 截断；再去掉结尾 ASCII 标点；`)`、`]` 按配对处理。
test('中文正文紧跟 URL、中文引号与括号、URL 里的配对括号与 _ 结尾文件名都不误报', async t => {
  const sha = 'a'.repeat(40);
  const pr = 'https://github.com/aiao-io/rxdb/pull/275';
  const f = await fixture(t);
  await f.put(
    'requirements/README.md',
    [
      '# 包需求',
      '',
      `${pr}，已合并到 main`,
      `${pr}。后续`,
      `https://github.com/aiao-io/rxdb/tree/${sha}，里面有实现`,
      `https://github.com/aiao-io/rxdb/commit/${'d'.repeat(40)}、${pr} 都已合并`,
      `“${pr}”`,
      `‘https://github.com/aiao-io/rxdb/pull/276’`,
      `（${pr}）里`,
      `「${pr}」中提到`,
      `'${pr}'`,
      `(see ${pr})`,
      `https://github.com/aiao-io/rxdb/blob/${sha}/docs/a(1).md`,
      `[x](https://github.com/aiao-io/rxdb/blob/${sha}/docs/a(1).md)`,
      `https://github.com/aiao-io/rxdb/blob/${sha}/foo_.md`,
      `_${pr}_`
    ].join('\n')
  );
  assert.deepEqual((await checkRequirements(f)).errors, []);
});

test('一行里多个 URL 各自检查：用 ，、、或 ASCII 逗号相连时第二个未钉 SHA 也要报出来', async t => {
  const sha = 'a'.repeat(40);
  const pinned = `https://github.com/aiao-io/rxdb/blob/${sha}/a.md`;
  for (const joiner of ['，', '、', ',']) {
    const f = await fixture(t);
    await f.put(
      'requirements/README.md',
      `# 包需求\n\n${pinned}${joiner}https://github.com/aiao-io/rxdb/blob/main/b.md\n`
    );
    assert.deepEqual(
      (await checkRequirements(f)).errors,
      [
        'requirements/README.md:3: 指向 aiao-io/rxdb 的文件引用没有钉 40 位提交 SHA → main（https://github.com/aiao-io/rxdb/blob/main/b.md）'
      ],
      joiner
    );
  }
});

// N.5：foo_https://… 会不会成为链接以 GFM 解析器为准——它把 foo_ 后面的部分渲染成链接，所以照查；xhttps://… 不是链接。
test('开头识别以解析器为准：_https://… 与 foo_https://… 都是链接要查，xhttps://… 不是链接', async t => {
  const f = await fixture(t);
  await f.put(
    'requirements/README.md',
    '# 包需求\n\n_https://github.com/aiao-io/rxdb/blob/main/x.md_\nfoo_https://github.com/aiao-io/rxdb/blob/dev/y.md\nxhttps://github.com/aiao-io/rxdb/blob/v1/z.md\n'
  );
  assert.deepEqual((await checkRequirements(f)).errors, [
    'requirements/README.md:3: 指向 aiao-io/rxdb 的文件引用没有钉 40 位提交 SHA → main（https://github.com/aiao-io/rxdb/blob/main/x.md）',
    'requirements/README.md:4: 指向 aiao-io/rxdb 的文件引用没有钉 40 位提交 SHA → dev（https://github.com/aiao-io/rxdb/blob/dev/y.md）'
  ]);
});

test('urlsInText：空白或非 ASCII 截断，内嵌的下一个 URL 单独切出，去掉结尾 ASCII 标点', () => {
  const base = `https://github.com/aiao-io/rxdb/blob/${'a'.repeat(40)}`;
  const urls = text => urlsInText(text).map(({ url }) => url);
  assert.deepEqual(urls(`${base}/foo_.md`), [`${base}/foo_.md`]);
  assert.deepEqual(urls(`${base}/a(1).md)`), [`${base}/a(1).md`]);
  assert.deepEqual(urls(`${base}/x.md).`), [`${base}/x.md`]);
  assert.deepEqual(urls(`${base}/x.md]**,`), [`${base}/x.md`]);
  assert.deepEqual(urls("'https://github.com/aiao-io/rxdb/pull/275.'"), ['https://github.com/aiao-io/rxdb/pull/275']);
  assert.deepEqual(urls('https://github.com/aiao-io/rxdb/pull/1，https://github.com/aiao-io/rxdb/pull/2'), [
    'https://github.com/aiao-io/rxdb/pull/1',
    'https://github.com/aiao-io/rxdb/pull/2'
  ]);
  assert.deepEqual(urls("['https://a.example/x','//github.com/aiao-io/rxdb/pull/3'];"), [
    'https://a.example/x',
    '//github.com/aiao-io/rxdb/pull/3'
  ]);
  assert.deepEqual(urls('// 注释 与 ../relative.md'), []);
});

// N：链接用 GFM 解析器提取（link / image / definition / html），code、inlineCode 与 frontmatter 另外补扫。
const SHA = 'a'.repeat(40);
const PINNED = `https://github.com/aiao-io/rxdb/blob/${SHA}/a.md`;
const UNPINNED = 'https://github.com/aiao-io/rxdb/blob/main/b.md';
const unpinnedAt = (line, url = UNPINNED, ref = 'main') =>
  `requirements/README.md:${line}: 指向 aiao-io/rxdb 的文件引用没有钉 40 位提交 SHA → ${ref}（${url}）`;
const errorsOf = async (t, body) => {
  const f = await fixture(t);
  await f.put('requirements/README.md', `# 包需求\n\n${body}\n`);
  return (await checkRequirements(f)).errors;
};

test('相邻的 markdown 链接、徽章、图片、加粗包裹、一行三个、; 连接、仓库根后紧跟链接：第二个未钉 SHA 都报出来', async t => {
  const cases = [
    `[a](${PINNED})[b](${UNPINNED})`,
    `[a](${PINNED}),[b](${UNPINNED})`,
    `[a](${PINNED})/[b](${UNPINNED})`,
    `[![ci](https://github.com/aiao-io/rxdb/blob/${SHA}/badge.svg)](${UNPINNED})`,
    `![a](${PINNED})![b](${UNPINNED})`,
    `**[a](https://github.com/aiao-io/rxdb/pull/1)**,**[b](${UNPINNED})**`,
    `[a](https://github.com/aiao-io/rxdb/pull/1) [b](https://github.com/aiao-io/rxdb/pull/2) [c](${UNPINNED})`,
    `https://github.com/aiao-io/rxdb/pull/1;${UNPINNED}`,
    `[github.com/aiao-io/rxdb](<${UNPINNED}>)`,
    `https://github.com/aiao-io/rxdb[x](${UNPINNED})`
  ];
  for (const body of cases) assert.deepEqual(await errorsOf(t, body), [unpinnedAt(3)], body);
});

test('两个合法的 pull 链接挨在一起不误报', async t => {
  assert.deepEqual(
    await errorsOf(t, '[a](https://github.com/aiao-io/rxdb/pull/1)[b](https://github.com/aiao-io/rxdb/pull/2)'),
    []
  );
  assert.deepEqual(
    await errorsOf(t, 'https://github.com/aiao-io/rxdb/pull/1,https://github.com/aiao-io/rxdb/pull/2'),
    []
  );
});

test('frontmatter 里的 URL 补扫，单引号 YAML 列表逐个检查，报 frontmatter 里的行号', async t => {
  const f = await fixture(t);
  await f.put(
    'requirements/README.md',
    `---\npr: https://github.com/aiao-io/rxdb/pull/3\nrefs: ['${PINNED}','${UNPINNED}']\nnote: 见 //github.com/aiao-io/rxdb/tree/dev，旧版\n---\n\n# 包需求\n`
  );
  assert.deepEqual((await checkRequirements(f)).errors, [
    unpinnedAt(3),
    unpinnedAt(4, '//github.com/aiao-io/rxdb/tree/dev', 'dev')
  ]);
});

test('协议相对写法 //github.com/…、//raw.githubusercontent.com/… 按 https 判定', async t => {
  assert.deepEqual(
    await errorsOf(
      t,
      '[x](//github.com/aiao-io/rxdb/blob/main/a)\n![y](//raw.githubusercontent.com/aiao-io/rxdb/v1/b.png)'
    ),
    [
      unpinnedAt(3, '//github.com/aiao-io/rxdb/blob/main/a'),
      unpinnedAt(4, '//raw.githubusercontent.com/aiao-io/rxdb/v1/b.png', 'v1')
    ]
  );
  assert.deepEqual(await errorsOf(t, `[x](//www.github.com/aiao-io/rxdb/blob/${SHA}/a.md)`), []);
});

test('百分号编码或直接写中文的路径照常判定 SHA', async t => {
  assert.deepEqual(
    await errorsOf(
      t,
      `[x](https://github.com/aiao-io/rxdb/blob/${SHA}/%E9%9C%80%E6%B1%82.md) [y](https://github.com/aiao-io/rxdb/blob/${SHA}/需求.md)`
    ),
    []
  );
  assert.deepEqual(await errorsOf(t, '[x](https://github.com/aiao-io/rxdb/blob/main/%E9%9C%80%E6%B1%82.md)'), [
    unpinnedAt(3, 'https://github.com/aiao-io/rxdb/blob/main/%E9%9C%80%E6%B1%82.md')
  ]);
});

test('代码块与行内代码里的 URL 补扫，报出所在行', async t => {
  assert.deepEqual(
    await errorsOf(
      t,
      `行内 \`${UNPINNED}\` 与 \`${PINNED}\`\n\n\`\`\`js\nconst ok = '${PINNED}';\nfetch("https://github.com/aiao-io/rxdb/blob/dev/d.json");\n\`\`\``
    ),
    [unpinnedAt(3), unpinnedAt(7, 'https://github.com/aiao-io/rxdb/blob/dev/d.json', 'dev')]
  );
});

test('HTML 里的 href / src 也查', async t => {
  assert.deepEqual(
    await errorsOf(
      t,
      `<p align="center"><a href='${UNPINNED}'><img src="https://raw.githubusercontent.com/aiao-io/rxdb/${SHA}/i.png"></a></p>`
    ),
    [unpinnedAt(3)]
  );
});

test('classifyRxdbUrl：new URL() 判定 host 与前两段路径，解析不了或不是 aiao-io/rxdb 的不算', () => {
  assert.deepEqual(classifyRxdbUrl('https://['), { kind: 'none' });
  assert.deepEqual(classifyRxdbUrl('https://gitlab.com/aiao-io/rxdb/blob/main/x'), { kind: 'none' });
  assert.deepEqual(classifyRxdbUrl('https://github.com/aiao-io/rxdb-other/blob/main/x'), { kind: 'none' });
  assert.deepEqual(classifyRxdbUrl('ftp://github.com/aiao-io/rxdb/blob/main/x'), { kind: 'none' });
  assert.deepEqual(classifyRxdbUrl('https://WWW.GitHub.com/AIAO-IO/RXDB/tree/main'), { kind: 'file', ref: 'main' });
  assert.deepEqual(classifyRxdbUrl('https://raw.githubusercontent.com/aiao-io/rxdb'), { kind: 'unknown', detail: '' });
  assert.deepEqual(classifyRxdbUrl('https://github.com/aiao-io/rxdb/tree'), { kind: 'unknown', detail: 'tree' });
  assert.deepEqual(classifyRxdbUrl('https://github.com/aiao-io/rxdb/pull/275#issuecomment-1'), { kind: 'other' });
});

// N 补充（media#2）：分类用 new URL().pathname 归一化后的路径；放行页面限定段数，子页按白名单。
test('伪装成放行页面的 .. / %2e%2e 路径按归一化后的文件引用判定', async t => {
  const cases = [
    ['https://github.com/aiao-io/rxdb/pull/275/../../blob/main/a.md', 'main'],
    ['https://github.com/aiao-io/rxdb/pull/275/%2e%2e/%2e%2e/blob/main/a.md', 'main'],
    ['https://github.com/aiao-io/rxdb/actions/runs/1/../../../blob/main/a.md', 'main'],
    ['https://github.com/aiao-io/rxdb/issues/9/../../tree/main', 'main']
  ];
  for (const [url, ref] of cases) {
    assert.deepEqual(classifyRxdbUrl(url), { kind: 'file', ref }, url);
    assert.deepEqual(await errorsOf(t, `[x](${url})`), [unpinnedAt(3, url, ref)], url);
  }
});

test('pull/<N>、issues/<N> 只放行白名单里的子页，段数多了或子页不认识都报无法识别', () => {
  const pr = 'https://github.com/aiao-io/rxdb/pull/275';
  for (const page of ['files', 'commits', 'checks'])
    assert.deepEqual(classifyRxdbUrl(`${pr}/${page}`), { kind: 'other' }, page);
  assert.deepEqual(classifyRxdbUrl(`${pr}/files/`), { kind: 'other' });
  assert.deepEqual(classifyRxdbUrl(`${pr}/foo`), { kind: 'unknown', detail: 'pull/275/foo' });
  assert.deepEqual(classifyRxdbUrl(`${pr}/files/x`), { kind: 'unknown', detail: 'pull/275/files/x' });
  assert.deepEqual(classifyRxdbUrl('https://github.com/aiao-io/rxdb/issues/9/files'), {
    kind: 'unknown',
    detail: 'issues/9/files'
  });
  assert.deepEqual(classifyRxdbUrl(`https://github.com/aiao-io/rxdb/commit/${'d'.repeat(40)}/x`), {
    kind: 'unknown',
    detail: `commit/${'d'.repeat(40)}/x`
  });
});

test('GFM 的 www 自动链接 www.github.com/aiao-io/rxdb/… 也查', async t => {
  assert.deepEqual(
    await errorsOf(t, '见 www.github.com/aiao-io/rxdb/blob/main/w.md 与 www.github.com/aiao-io/rxdb/pull/7'),
    [unpinnedAt(3, 'http://www.github.com/aiao-io/rxdb/blob/main/w.md')]
  );
});

test('非文件引用明确放行：仓库根、pull/N、issues/N、commit/<40 位 SHA>；其它写法报无法识别', async t => {
  const f = await fixture(t);
  await f.put(
    'requirements/README.md',
    `# 包需求\n\n[仓库](https://github.com/aiao-io/rxdb) https://github.com/aiao-io/rxdb/pull/290 ` +
      `https://github.com/aiao-io/rxdb/issues/12 https://github.com/aiao-io/rxdb/commit/${'d'.repeat(40)}\n`
  );
  assert.deepEqual((await checkRequirements(f)).errors, []);
  for (const [link, detail] of [
    ['https://github.com/aiao-io/rxdb/commit/3e75ddd35', 'commit/3e75ddd35'],
    ['https://github.com/aiao-io/rxdb/releases/tag/v0.0.29', 'releases/tag/v0.0.29']
  ]) {
    const g = await fixture(t);
    await g.put('requirements/README.md', `# 包需求\n\n${link}\n`);
    assert.match(
      (await checkRequirements(g)).errors.join('\n'),
      new RegExp(`无法识别的 aiao-io/rxdb 链接写法 → ${detail}`)
    );
  }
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
