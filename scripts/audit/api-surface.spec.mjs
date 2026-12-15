// 从 aiao-io/rxdb 迁来的 API 表面提取单测。rxdb 那边另有一组 SC-014 命名门禁（核心包 `rxdb` 的前缀规则与
// 禁用词）断言，它们只约束 rxdb 自己的包，没有迁来。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { extractExports } from './api-surface.mjs';

const fixtureSrc = fileURLToPath(new URL('./__fixtures__/api-surface/type-only-reexport/src/', import.meta.url));
const kindOf = (exports, name) => exports.find(e => e.name === name)?.kind;

test('`export type { Klass }` 记为 type —— 运行时没有这个值', () => {
  // 门禁存在的意义是拦「破坏性 API 变化」。把 `export { X }` 改成 `export type { X }`
  // 会抽掉运行时的值，所有 `new X()` / `extends X` 的使用者当场炸；若两种形式都记成
  // `both`，这次改动在基线 diff 里完全看不见。
  const exports = extractExports(`${fixtureSrc}index.ts`, fixtureSrc);

  assert.equal(kindOf(exports, 'Widget'), 'type');
});

test('逐 specifier 的 `export { type Klass }` 同样记为 type', () => {
  // 与语句级 type-only 是不同的 AST 形状（ExportSpecifier.isTypeOnly 而非
  // ExportDeclaration.isTypeOnly），只认一种就会漏掉另一种。
  const exports = extractExports(`${fixtureSrc}index.ts`, fixtureSrc);

  assert.equal(kindOf(exports, 'Gadget'), 'type');
});

test('值形式转出的类仍是 both —— 不能把所有类一律降级', () => {
  const exports = extractExports(`${fixtureSrc}index.ts`, fixtureSrc);

  assert.equal(kindOf(exports, 'Sprocket'), 'both');
});

test('纯类型与纯值不受影响', () => {
  const exports = extractExports(`${fixtureSrc}index.ts`, fixtureSrc);

  assert.equal(kindOf(exports, 'WidgetOptions'), 'type');
  assert.equal(kindOf(exports, 'VERSION'), 'value');
});

test('纯值（常量、函数）改成 type-only 转出记为 type：语句级、逐 specifier、import type 后再转出都算', () => {
  // 纯值的声明处没有 Type flag，type-only 转出又让 isValue 为假；两者都假时不能退回 value，
  // 否则 `export { VERSION }` → `export type { VERSION }` 前后都是 value，基线 diff 看不见这次破坏。
  const kinds = file => extractExports(`${fixtureSrc}${file}`, fixtureSrc).map(({ name, kind }) => [name, kind]);

  assert.deepEqual(kinds('before.ts'), [
    ['LIMIT', 'value'],
    ['runTask', 'value'],
    ['VERSION', 'value']
  ]);
  assert.deepEqual(kinds('after.ts'), [
    ['Ceiling', 'type'],
    ['LIMIT', 'type'],
    ['runTask', 'type'],
    ['VERSION', 'type']
  ]);
  // 与 TypeScript 发射一致：after.ts 发射后没有任何运行时导出
  const emitted = ts.transpileModule(readFileSync(`${fixtureSrc}after.ts`, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
  }).outputText;
  assert.doesNotMatch(emitted, /Ceiling|LIMIT|runTask|VERSION/);
});
