import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildIndex } from './rxdb-platform-stories.mjs';

const sha = '3e75ddd35af44a056dc4794555642fde17c15e35';
const story = (id, title) => `---\nid: ${id}\ntitle: ${title}\nstatus: Done\n---\n# x\n`;

test('按 ID 排序生成固定提交永久链接', () => {
  const index = buildIndex(
    [
      { path: 'requirements/stories/core/US-030-x.md', text: story('US-030', "'声明式约束'") },
      { path: 'requirements/stories/adapter/US-201-y.md', text: story('US-201', 'SQLite 适配器') }
    ],
    sha
  );
  assert.deepEqual(index, [
    {
      id: 'US-030',
      title: '声明式约束',
      path: 'requirements/stories/core/US-030-x.md',
      url: `https://github.com/aiao-io/rxdb/blob/${sha}/requirements/stories/core/US-030-x.md`
    },
    {
      id: 'US-201',
      title: 'SQLite 适配器',
      path: 'requirements/stories/adapter/US-201-y.md',
      url: `https://github.com/aiao-io/rxdb/blob/${sha}/requirements/stories/adapter/US-201-y.md`
    }
  ]);
});

test('没有 frontmatter 的辅助材料不计入', () => {
  assert.deepEqual(
    buildIndex([{ path: 'requirements/stories/adapter/US-225-evidence.md', text: '# 证据\n' }], sha),
    []
  );
});

test('缺少合法 id 或提交不是完整 SHA 时拒绝', () => {
  assert.throws(() => buildIndex([{ path: 'a.md', text: '---\ntitle: x\n---\n' }], sha), /a\.md/);
  assert.throws(() => buildIndex([], '3e75ddd35'), /40 位/);
});
