import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

import { splitRange } from './commit-lint.mjs';
import { headerIntent, NX_INTERNALS, NX_VERIFIED_VERSION } from './release-bump-lint.mjs';

// release-bump-lint 直接调用 nx 的内部函数（nx/src/...）。nx 升级后这些函数的位置或形状可能变，这里先失败：
// Dependabot 升 nx 的 PR 会先变红，核对 release-bump-lint.mjs 与 nx-release-bump.spec.mjs 之后再更新 NX_VERIFIED_VERSION。
test('用到的 nx 内部函数钉在核对过的 nx 版本上，形状没变', () => {
  const nxVersion = createRequire(import.meta.url)('nx/package.json').version;
  assert.equal(nxVersion, NX_VERIFIED_VERSION, 'nx 版本变了：核对 release-bump-lint.mjs 用到的内部函数后再更新');
  for (const [name, [fn, length]] of Object.entries(NX_INTERNALS)) {
    assert.equal(typeof fn, 'function', name);
    assert.equal(fn.length, length, `${name} 的形参个数变了`);
  }
});

test('headerIntent 按登记过的 scope 解析标题本身的 type / scope / !（第一个 ) 就是 scope 结尾）', () => {
  assert.deepEqual(headerIntent('fix(rxdb-plugin-bom)!: 修 explode(): 返回值'), {
    type: 'fix',
    scope: 'rxdb-plugin-bom',
    breaking: true
  });
  assert.deepEqual(headerIntent('feat(aiao-bom): x'), { type: 'feat', scope: 'aiao-bom', breaking: false });
  assert.equal(headerIntent('Revert "feat(aiao-bom): x"'), null);
});

test('splitRange 拆开 A..B / A...B，写法不对时报错', () => {
  assert.deepEqual(splitRange('origin/main..HEAD', '..'), { from: 'origin/main', to: 'HEAD' });
  assert.deepEqual(splitRange('a...b', '...'), { from: 'a', to: 'b' });
  assert.throws(() => splitRange('a...b', '..'), /区间写法不对/);
  assert.throws(() => splitRange('HEAD', '..'), /区间写法不对/);
});
