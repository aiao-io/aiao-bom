// 从 aiao-io/rxdb 迁来的 API 表面提取单测。rxdb 那边另有一组 SC-014 命名门禁（核心包 `rxdb` 的前缀规则与
// 禁用词）断言，它们只约束 rxdb 自己的包，没有迁来。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { baselineCoverageProblems, diff, extractExports, listPublicPackages } from './api-surface.mjs';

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

// rxdb 原版只比对名称和种类：加必填参数、改返回类型、改接口字段都能悄悄通过。
const signatureSrc = fileURLToPath(new URL('./__fixtures__/api-surface/signatures/src/', import.meta.url));
const signatures = file => extractExports(`${signatureSrc}${file}`, signatureSrc);

test('签名变化被找出来：加必填参数、改返回类型、改字段可选性与类型、改联合成员、改构造参数', () => {
  const { removed, added, changed, signatures: changes } = diff(signatures('v1.ts'), signatures('v2.ts'));

  assert.deepEqual({ removed, added, changed }, { removed: [], added: [], changed: [] });
  assert.deepEqual(Object.fromEntries(changes.map(change => [change.name, change.lines])), {
    Box: ['- value: null | T', '+ value: T'],
    Engine: [
      '- new (name: string) => Engine',
      '+ new (name: string, power: number) => Engine',
      '+ readonly power: number'
    ],
    Options: ['- label?: string | undefined', '+ label: string'],
    Phase: ['- = "done" | "idle" | "loading"', '+ = "done" | "error" | "idle" | "loading"'],
    run: ['- (options: Options) => string', '+ (options: Options, retries: number) => string'],
    toLabel: ['- (value: number) => string', '+ (value: number) => number']
  });
});

test('签名只看公共形状：联合成员顺序、private 与 #private 成员不影响；泛型参数、静态成员记在签名里', () => {
  const byName = Object.fromEntries(signatures('v1.ts').map(entry => [entry.name, entry.signature]));

  assert.deepEqual(byName.Mode, ['= "a" | "b" | "c"']);
  // 类：先是构造签名与静态成员，再是实例成员
  assert.deepEqual(byName.Engine, [
    'new (name: string) => Engine',
    'static readonly version: string',
    'readonly name: string',
    'start: (speed: number) => void'
  ]);
  assert.deepEqual(byName.Box, ['<T extends object = Options>', 'value: null | T']);
});

test('名称与种类的判定不变：removed / added / kind 变化照旧分开报', () => {
  const entry = (name, kind, signature = ['x']) => ({ name, kind, signature });
  const result = diff(
    [entry('A', 'value'), entry('B', 'both'), entry('C', 'type')],
    [entry('B', 'type'), entry('C', 'type'), entry('D', 'value')]
  );

  assert.deepEqual(result, { removed: ['A'], added: ['D'], changed: ['B (both → type)'], signatures: [] });
});

// 漏扫包时不能悄悄通过：包被删、标成 private、主入口改名，它的基线都会留在 requirements/api-baseline/ 里。
test('基线与被扫描的包必须一一对应：多出来的基线、缺基线的包都报错；update 模式只查多出来的基线', () => {
  const baselines = ['rxdb-plugin-bom.json', 'rxdb-plugin-bom-angular.json', 'rxdb-plugin-bom-react.json'];

  assert.deepEqual(
    baselineCoverageProblems(
      ['rxdb-plugin-bom', 'rxdb-plugin-bom-angular', 'rxdb-plugin-bom-react'],
      baselines,
      'check'
    ),
    []
  );
  assert.deepEqual(
    baselineCoverageProblems(['rxdb-plugin-bom', 'rxdb-plugin-bom-react', 'rxdb-plugin-bom-vue'], baselines, 'check'),
    [
      'api-baseline/rxdb-plugin-bom-angular.json: 没有对应的被扫描包（包被删除、标成 private，或主入口不是 src/index.ts）',
      'rxdb-plugin-bom-vue: 没有基线文件 api-baseline/rxdb-plugin-bom-vue.json，请运行 --update'
    ]
  );
  assert.deepEqual(baselineCoverageProblems(['rxdb-plugin-bom', 'rxdb-plugin-bom-vue'], baselines, 'update'), [
    'api-baseline/rxdb-plugin-bom-angular.json: 没有对应的被扫描包（包被删除、标成 private，或主入口不是 src/index.ts）',
    'api-baseline/rxdb-plugin-bom-react.json: 没有对应的被扫描包（包被删除、标成 private，或主入口不是 src/index.ts）'
  ]);
  assert.deepEqual(baselineCoverageProblems([], ['README.md'], 'check'), [
    'api-baseline/README.md: 不是 .json 基线文件'
  ]);
});

test('公开包没有 src/index.ts 时报错而不是跳过；private 包不扫', t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'api-surface-packages-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (file, text) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  };
  put('core/package.json', '{"name":"@x/core"}');
  put('core/src/index.ts', 'export const a = 1;\n');
  put('angular/package.json', '{"name":"@x/angular"}');
  put('angular/src/public-api.ts', 'export const b = 1;\n');
  put('internal/package.json', '{"name":"@x/internal","private":true}');

  assert.deepEqual(listPublicPackages(dir), {
    packages: ['core'],
    problems: ['angular: 公开包没有 src/index.ts，无法扫描主入口']
  });
});

test('仓库现状：requirements/api-baseline/ 与 packages/ 下的公开包一一对应（回归护栏）', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const { packages, problems } = listPublicPackages(path.join(root, 'packages'));
  const baselineFiles = readdirSync(path.join(root, 'requirements/api-baseline'));

  assert.deepEqual(problems, []);
  assert.deepEqual(baselineCoverageProblems(packages, baselineFiles, 'check'), []);
  assert.equal(packages.length, 4);
});
