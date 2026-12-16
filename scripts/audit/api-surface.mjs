/**
 * scripts/audit/api-surface.mjs
 *
 * API 表面基线 / diff 工具 —— 四个发布包的公共 API 任何变化都要在同一个 PR 里更新基线并评估是否破坏性。从 aiao-io/rxdb 迁来。
 *
 * 工作方式：
 *   - 对每个公开包（packages/ 下非 private 的包，主入口固定为 src/index.ts）枚举 `exports` 声明的**全部**入口
 *     （主入口 + 子路径），用 TypeScript 编译器解析各自的源文件，展开 export * / re-export，得到真实可见的
 *     `{ name, kind: 'type' | 'value' | 'both', signature: string[] }[]`；
 *   - signature 是导出的类型签名：函数 / 常量的类型，接口与类的全部公开成员（含继承来的、构造签名、静态成员），
 *     类型别名展开一层的定义。由 TypeScript 的类型检查器打印，联合类型成员与成员行排序，不受声明顺序影响；
 *     引用到的具名类型只写名字（它自己若是导出，形状记在它自己的条目里）；
 *   - 对比 requirements/api-baseline/<pkg>.json，任何差异都让 --check 失败：
 *       removed / kind changed  → 破坏性，PR 写迁移说明，提交标题带 `!`；
 *       signature changed       → 门禁拦下，是否破坏性由评审判断（加必填参数、改返回类型、改字段类型通常是），
 *                                 破坏性的同样带 `!`；
 *       added only              → 基线漂移，跑 --update 同步即可；
 *   - 基线与被扫描的包必须一一对应：基线没有对应的包（包被删、标成 private、主入口改名）或包没有基线都直接报错。
 *
 * 局限：没有导出的内部类型被公共签名引用时，它的形状变化不会被发现（签名里只有它的名字）。
 *
 * 与 rxdb 的差别：子路径入口的源文件取自 tsconfig.base.json 的 paths（见 subpath-inventory.mjs），
 * 不读 `@aiao/source` 条件、不设 customConditions；rxdb 核心包专用的 SC-014 命名规则没有迁来；rxdb 只比对名称和
 * 种类，签名比对与基线 ↔ 包的一一对应是这里加的。
 *
 * 用法：
 *   pnpm nx run scripts:api-surface                  # --check（CI 门禁）
 *   node scripts/audit/api-surface.mjs --update      # 重新生成基线（预期变更时使用）
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { scanPackages } from './lib/package-discovery.mjs';

import { auditAssetWhitelistScope, resolveScanEntries } from './subpath-inventory.mjs';

const root = resolve(import.meta.dirname, '../..');
const packagesDir = join(root, 'packages');
const baselineDir = join(root, 'requirements', 'api-baseline');

/** 不纳入 API 基线的包。四个发布包都纳入，目前为空。 */
const EXCLUDED = new Set();

/**
 * **无导出表面**的资产入口白名单（exports 子路径指向 wasm / CSS 等没有 TS 源的文件）。四个包目前没有这类入口；
 * 新增时登记在这里，其余子路径一律必须在 tsconfig.base.json 的 paths 里有源文件并进基线。
 * @type {Map<string, string[]>}
 */
const ASSET_SUBPATHS = new Map();

const mode = process.argv.includes('--update') ? 'update' : 'check';

/**
 * 列出需要纳入 API 表面扫描的公开包：packages/ 下有 package.json、private !== true、不在 EXCLUDED 里的目录。
 * 公开包没有 src/index.ts（主入口解析目标固定）时报问题，不悄悄跳过。
 * @param {string} dir packages 目录
 * @returns {{ packages: string[], problems: string[] }} 包名（目录名）排序后，以及问题说明
 */
export function listPublicPackages(dir) {
  const records = scanPackages(dir, directory => !EXCLUDED.has(basename(directory)));
  const problems = records
    .filter(record => !existsSync(join(record.directory, 'src/index.ts')))
    .map(record => `${basename(record.directory)}: 公开包没有 src/index.ts，无法扫描主入口`);
  const packages = records
    .filter(record => existsSync(join(record.directory, 'src/index.ts')))
    .map(record => basename(record.directory))
    .sort();
  return { packages, problems };
}

/**
 * 基线文件与被扫描的包必须一一对应。
 * @param {string[]} packages 被扫描到的包（目录名）
 * @param {string[]} baselineFiles requirements/api-baseline/ 下的文件名
 * @param {'check' | 'update'} mode update 模式会为新包写基线，只核对多余的基线
 * @returns {string[]} 问题说明
 */
export function baselineCoverageProblems(packages, baselineFiles, mode) {
  const scanned = new Set(packages);
  const baselines = new Set(baselineFiles.filter(name => name.endsWith('.json')).map(name => name.slice(0, -5)));
  const problems = baselineFiles
    .filter(name => !name.endsWith('.json'))
    .map(name => `api-baseline/${name}: 不是 .json 基线文件`);
  for (const name of [...baselines].sort()) {
    if (!scanned.has(name)) {
      problems.push(
        `api-baseline/${name}.json: 没有对应的被扫描包（包被删除、标成 private，或主入口不是 src/index.ts）`
      );
    }
  }
  if (mode === 'check') {
    for (const name of packages) {
      if (!baselines.has(name)) problems.push(`${name}: 没有基线文件 api-baseline/${name}.json，请运行 --update`);
    }
  }
  return problems;
}

/**
 * 用 TS 编译器解析入口文件真实可见的导出，返回 `{ name, kind }[]`。
 * kind: 'type' | 'value' | 'both'
 */
const baseConfig = ts.readConfigFile(join(root, 'tsconfig.base.json'), ts.sys.readFile);
if (baseConfig.error) {
  throw new Error(
    `无法读取 tsconfig.base.json：${ts.flattenDiagnosticMessageText(baseConfig.error.messageText, '\n')}`
  );
}
const workspacePaths = baseConfig.config.compilerOptions?.paths ?? {};

/** 收集包 src 下的 `.d.ts`（如 vue-shims），作为 program 根文件以加载 ambient module 声明。排序：readdir 的顺序随文件系统而变。 */
function listAmbientDeclarations(srcDir) {
  return readdirSync(srcDir, { recursive: true })
    .filter(name => typeof name === 'string' && name.endsWith('.d.ts'))
    .sort()
    .map(name => join(srcDir, name));
}

const NODE_FLAGS =
  ts.NodeBuilderFlags.NoTruncation |
  ts.NodeBuilderFlags.IgnoreErrors |
  ts.NodeBuilderFlags.UseAliasDefinedOutsideCurrentScope |
  ts.NodeBuilderFlags.AllowUniqueESSymbolType;
const printer = ts.createPrinter({ removeComments: true });
const scratchFile = ts.createSourceFile('api-surface.d.ts', '', ts.ScriptTarget.ESNext, false, ts.ScriptKind.TS);
const printNode = node => printer.printNode(ts.EmitHint.Unspecified, node, scratchFile).replace(/\s+/g, ' ').trim();

/** 联合类型成员按打印结果排序：检查器按内部 type id 排列成员，id 取决于检查顺序，不能进基线。 */
const sortUnions = context => {
  const visit = node => {
    const visited = ts.visitEachChild(node, visit, context);
    if (!ts.isUnionTypeNode(visited)) return visited;
    const types = [...visited.types].sort((a, b) => printNode(a).localeCompare(printNode(b), 'en'));
    return context.factory.updateUnionTypeNode(visited, context.factory.createNodeArray(types));
  };
  return node => ts.visitNode(node, visit);
};

function canonical(node, what) {
  if (!node) throw new Error(`无法打印 ${what} 的类型`);
  const { transformed } = ts.transform(node, [sortUnions]);
  const text = printNode(transformed[0]);
  // 没有 enclosingDeclaration 时检查器只写类型名；万一写出 import("绝对路径")，基线会随机器变化，直接报错
  if (text.includes('import(')) throw new Error(`${what} 的签名含 import(...)：${text}`);
  return text;
}

/**
 * 一个导出的类型签名，每行一项，便于基线 diff 定位到具体成员。
 * @param {import('typescript').Symbol} resolved 别名解析后的符号
 * @param {import('typescript').TypeChecker} checker 同一 program 的类型检查器
 * @returns {string[]} 签名行
 */
function signatureOf(resolved, checker) {
  const name = resolved.getName();
  const flags = ts.SymbolFlags;
  const printType = (type, extra = 0) => canonical(checker.typeToTypeNode(type, undefined, NODE_FLAGS | extra), name);
  const printSignature = (signature, kind) =>
    canonical(checker.signatureToSignatureDeclaration(signature, kind, undefined, NODE_FLAGS), name);
  const typeParameters = type =>
    (type.typeParameters ?? []).map(parameter => {
      const constraint = parameter.getConstraint();
      const fallback = parameter.getDefault();
      return `<${printType(parameter)}${constraint ? ` extends ${printType(constraint)}` : ''}${fallback ? ` = ${printType(fallback)}` : ''}>`;
    });
  const members = (type, prefix = '') => {
    const lines = [
      ...type.getCallSignatures().map(signature => printSignature(signature, ts.SyntaxKind.FunctionType)),
      ...type.getConstructSignatures().map(signature => printSignature(signature, ts.SyntaxKind.ConstructorType)),
      ...checker
        .getIndexInfosOfType(type)
        .map(info => `${info.isReadonly ? 'readonly ' : ''}[key: ${printType(info.keyType)}]: ${printType(info.type)}`)
    ];
    for (const property of checker.getPropertiesOfType(type)) {
      const modifiers = ts.getDeclarationModifierFlagsFromSymbol(property);
      // private 与 #private 成员不是公共 API；prototype 是构造函数类型自带的
      if (modifiers & ts.ModifierFlags.Private || property.name.startsWith('#') || property.name === 'prototype')
        continue;
      const getterOnly = property.flags & flags.GetAccessor && !(property.flags & flags.SetAccessor);
      const readonly = modifiers & ts.ModifierFlags.Readonly || getterOnly ? 'readonly ' : '';
      const access = modifiers & ts.ModifierFlags.Protected ? 'protected ' : '';
      const optional = property.flags & flags.Optional ? '?' : '';
      lines.push(
        `${prefix}${access}${readonly}${property.name}${optional}: ${printType(checker.getTypeOfSymbol(property))}`
      );
    }
    return lines.sort((a, b) => a.localeCompare(b, 'en'));
  };

  if (resolved.flags & flags.Class) {
    const instance = checker.getDeclaredTypeOfSymbol(resolved);
    return [
      ...typeParameters(instance),
      ...members(checker.getTypeOfSymbol(resolved), 'static '),
      ...members(instance)
    ];
  }
  if (resolved.flags & (flags.Enum | flags.Module)) {
    throw new Error(`${name}: 枚举 / 命名空间导出的签名还没有实现，先补上再导出`);
  }
  const lines = [];
  if (resolved.flags & flags.Interface) {
    const declared = checker.getDeclaredTypeOfSymbol(resolved);
    lines.push(...typeParameters(declared), ...members(declared));
  }
  if (resolved.flags & flags.TypeAlias) {
    const declaration = resolved.declarations.find(ts.isTypeAliasDeclaration);
    const parameters = (declaration.typeParameters ?? []).map(node => checker.getTypeAtLocation(node));
    lines.push(...typeParameters({ typeParameters: parameters }));
    lines.push(`= ${printType(checker.getDeclaredTypeOfSymbol(resolved), ts.NodeBuilderFlags.InTypeAlias)}`);
  }
  if (resolved.flags & flags.Value) lines.push(printType(checker.getTypeOfSymbol(resolved)));
  return lines;
}

/**
 * 判断某个导出符号是否经**仅类型**的导出/导入语法转出。
 *
 * 必要性：`kind` 若只读声明处的 flags，`export { Klass }` 与 `export type { Klass }`
 * 会得到同一个 `both` —— 而后者抽掉了运行时的值，所有 `new Klass()` / `extends Klass`
 * 的使用者当场炸。这正是本门禁要拦的破坏性变化，不能对它失明。
 *
 * 两种 AST 形状都要认：语句级 `export type { A, B } from '...'`（ExportDeclaration.isTypeOnly）
 * 与逐 specifier 的 `export { type A, b }`（ExportSpecifier.isTypeOnly）；`import type` 后
 * 再本地 `export { A }` 时，导出符号自己的声明是普通 ExportSpecifier，type-only 在它指向的
 * 导入别名上，所以沿别名链逐跳看，链上任何一跳仅类型，运行时就没有这个值。
 * @param {import('typescript').Symbol} symbol 入口模块上的导出符号（别名解析**之前**的那个）
 * @param {import('typescript').TypeChecker} checker 同一 program 的类型检查器
 */
function isTypeOnlyExport(symbol, checker) {
  for (
    let alias = symbol;
    alias && alias.flags & ts.SymbolFlags.Alias;
    alias = checker.getImmediateAliasedSymbol(alias)
  ) {
    if (declaredTypeOnly(alias)) return true;
  }
  return false;
}

function declaredTypeOnly(alias) {
  const declarations = alias.declarations ?? [];
  // 同名符号有多处声明时，只要有一处是值形式转出，运行时就有这个值。
  return declarations.length > 0 && declarations.every(isTypeOnlyAliasDeclaration);
}

function isTypeOnlyAliasDeclaration(declaration) {
  if (ts.isExportSpecifier(declaration) || ts.isImportSpecifier(declaration)) {
    return declaration.isTypeOnly || declaration.parent.parent.isTypeOnly;
  }
  if (ts.isImportClause(declaration)) return declaration.isTypeOnly;
  return ts.isNamespaceImport(declaration) && declaration.parent.isTypeOnly;
}

/**
 * 用 TypeScript 编译器解析入口文件真实可见的导出，返回 `{ name, kind, signature }[]`。
 * kind: 'type' | 'value' | 'both'；signature 见 signatureOf
 * @param {string} entryFile 入口路径（如 packages/rxdb-core/src/index.ts）
 * @param {string} srcDir 同包 src/ 目录，用于加载 .d.ts ambient 声明
 */
export function extractExports(entryFile, srcDir) {
  const program = ts.createProgram([entryFile, ...listAmbientDeclarations(srcDir)], {
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ESNext,
    baseUrl: root,
    paths: workspacePaths,
    jsx: ts.JsxEmit.Preserve,
    noEmit: true,
    skipLibCheck: true,
    // 不开 strictNullChecks 时检查器把 `string | null` 打成 `string`，可空性变化就看不见了
    strict: true,
    allowJs: false
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(entryFile);
  if (!source) throw new Error(`无法加载入口文件：${entryFile}`);

  const moduleSymbol = checker.getSymbolAtLocation(source);
  if (!moduleSymbol) return [];

  const flags = ts.SymbolFlags;
  const results = [];
  for (const symbol of checker.getExportsOfModule(moduleSymbol)) {
    let resolved = symbol;
    if (symbol.flags & flags.Alias) resolved = checker.getAliasedSymbol(symbol);
    // 别名解析失败时 TS 返回无声明的 unknown symbol（带 Property flag），
    // 若不拦截会被误记为 value —— 这里必须硬失败。
    if (!resolved.declarations?.length) {
      throw new Error(`导出符号 ${symbol.getName()} 无法解析（re-export 目标缺失或路径未配置）`);
    }
    // `export type { X }` 只转类型，运行时没有这个值 —— 声明处是不是 class 都一样；
    // 纯值（常量、函数）这样转出后只剩 `typeof X` 可用，同样记为 type，不能因声明处没有 Type flag 退回 value。
    const typeOnly = isTypeOnlyExport(symbol, checker);
    const isValue = !typeOnly && Boolean(resolved.flags & flags.Value);
    const isType =
      typeOnly || Boolean(resolved.flags & (flags.Type | flags.Interface | flags.TypeAlias | flags.TypeParameter));
    const kind =
      isType && isValue ? 'both'
      : isValue ? 'value'
      : 'type';
    results.push({ name: symbol.getName(), kind, signature: signatureOf(resolved, checker) });
  }
  return results.sort((a, b) => a.name.localeCompare(b.name));
}

function baselinePath(pkg) {
  return join(baselineDir, `${pkg}.json`);
}

/**
 * 读取基线文件，返回 `{ [subpath]: exports[] }`。
 *
 * 旧的单入口格式（`{ exports: [] }`）不做兼容读取——留一条兼容分支就等于允许一半的包
 * 停在旧格式；这里直接报错，让作者跑一次 `--update` 全量重写。
 * @returns {Record<string, Array<{ name: string, kind: string }>> | null} 无基线文件时为 null
 */
function loadBaseline(pkg) {
  const p = baselinePath(pkg);
  if (!existsSync(p)) return null;
  const parsed = JSON.parse(readFileSync(p, 'utf8'));
  if (typeof parsed.entries !== 'object' || parsed.entries === null) {
    throw new Error('基线为旧的单入口格式，请运行 --update 全量重写为 { entries: { ... } }');
  }
  const outdated = Object.values(parsed.entries)
    .flat()
    .some(entry => !Array.isArray(entry.signature));
  if (outdated) throw new Error('基线缺少 signature（旧的只记名称和种类的格式），请运行 --update 全量重写');
  return parsed.entries;
}

/** 按子路径排序序列化，让 diff 只反映真实变化而非枚举顺序。 */
function serialize(entriesBySubpath) {
  const sorted = Object.fromEntries(Object.entries(entriesBySubpath).sort(([a], [b]) => a.localeCompare(b)));
  return `${JSON.stringify({ entries: sorted }, null, 2)}\n`;
}

/**
 * 计算新旧两个导出列表的差集：
 *   - removed：上一版有、这一版没；
 *   - added：上一版没、这一版有；
 *   - changed：name 都在但 kind 不同（type/value/both 任一变化都算）；
 *   - signatures：name 与 kind 都没变但签名变了，逐行列出删掉的（-）和新增的（+）签名行。
 * @param {Array<{ name: string, kind: 'type' | 'value' | 'both', signature: string[] }>} previous
 * @param {Array<{ name: string, kind: 'type' | 'value' | 'both', signature: string[] }>} current
 */
export function diff(previous, current) {
  const prevMap = new Map(previous.map(e => [e.name, e]));
  const currMap = new Map(current.map(e => [e.name, e]));
  const removed = previous.filter(e => !currMap.has(e.name)).map(e => e.name);
  const added = current.filter(e => !prevMap.has(e.name)).map(e => e.name);
  const changed = current
    .filter(e => prevMap.has(e.name) && prevMap.get(e.name).kind !== e.kind)
    .map(e => `${e.name} (${prevMap.get(e.name).kind} → ${e.kind})`);
  const signatures = current
    .filter(e => prevMap.has(e.name) && prevMap.get(e.name).kind === e.kind)
    .map(e => {
      const before = prevMap.get(e.name).signature;
      return {
        name: e.name,
        lines: [
          ...before.filter(line => !e.signature.includes(line)).map(line => `- ${line}`),
          ...e.signature.filter(line => !before.includes(line)).map(line => `+ ${line}`)
        ]
      };
    })
    // 行集合相同、只是顺序变了（如重载顺序）也算签名变化，lines 为空
    .filter(
      change =>
        JSON.stringify(prevMap.get(change.name).signature) !== JSON.stringify(currMap.get(change.name).signature)
    );
  return { removed, added, changed, signatures };
}

/**
 * 在入口维度与符号维度上同时求差。
 *
 * 入口整体消失是破坏性的最强信号（使用者的 import 直接解析失败），必须与
 * 「入口还在、少了个符号」区分输出；入口新增则只是漂移。
 * @param {Record<string, Array<{ name: string, kind: string }>>} previous
 * @param {Record<string, Array<{ name: string, kind: string }>>} current
 */
function diffEntries(previous, current) {
  const removedEntries = Object.keys(previous)
    .filter(subpath => !(subpath in current))
    .sort();
  const addedEntries = Object.keys(current)
    .filter(subpath => !(subpath in previous))
    .sort();
  const perEntry = Object.keys(current)
    .filter(subpath => subpath in previous)
    .sort()
    .map(subpath => ({ subpath, ...diff(previous[subpath], current[subpath]) }))
    .filter(d => d.removed.length > 0 || d.added.length > 0 || d.changed.length > 0 || d.signatures.length > 0);
  return { removedEntries, addedEntries, perEntry };
}

/** CLI 主流程：枚举包 → 提取表面 → 与基线比对（或重写基线）。 */
function main() {
  const { packages, problems: packageProblems } = listPublicPackages(packagesDir);
  if (mode === 'update' && !existsSync(baselineDir)) mkdirSync(baselineDir, { recursive: true });
  const coverageProblems = [
    ...packageProblems,
    ...baselineCoverageProblems(packages, existsSync(baselineDir) ? readdirSync(baselineDir) : [], mode)
  ];
  if (coverageProblems.length > 0) {
    console.log('❌ API 基线与被扫描的包不一一对应：');
    for (const problem of coverageProblems) console.log(`   ${problem}`);
    console.log('   → 删包或改成 private 时同一 PR 删掉它的基线；新包运行 --update 生成基线。');
    process.exit(1);
  }

  // —— 第一遍：枚举入口并解析源文件位置 ——
  // 入口清单错了，基线内容就是错的，因此两种模式下都先拦住：`--update` 若带着「解析不了的
  // 入口」继续写基线，等于把一个入口静默从快照里删掉。
  const scanPlan = new Map();
  const planProblems = [];
  for (const pkg of packages) {
    const { entries, skippedAssets, problems } = resolveScanEntries(join(packagesDir, pkg), {
      assetSubpaths: ASSET_SUBPATHS.get(pkg) ?? [],
      paths: workspacePaths,
      pathsRoot: root
    });
    scanPlan.set(pkg, { entries, skippedAssets });
    for (const problem of problems) planProblems.push(`${pkg} ${problem}`);
  }
  for (const problem of auditAssetWhitelistScope(packages, ASSET_SUBPATHS)) planProblems.push(problem);

  if (planProblems.length > 0) {
    console.log('❌ `exports` 入口与源入口声明不一致：');
    for (const problem of planProblems) console.log(`   ${problem}`);
    console.log('   → 有导出表面的子路径请在 tsconfig.base.json 的 paths 里登记 `<包名><子路径>` → .ts 源文件；');
    console.log('     无导出表面的资产入口请登记进 api-surface.mjs 的 ASSET_SUBPATHS。');
    process.exit(1);
  }

  let breaking = 0; // 入口移除 / 符号 removed / 种类 changed —— 需迁移说明
  let signatureChanges = 0; // 签名变化 —— 评审判断是否破坏性
  let drift = 0; // 仅新增入口或新增符号 —— 更新基线即可
  let errors = 0; // 解析失败 / 缺基线
  let updated = 0;
  let scannedEntries = 0;
  let skippedAssetEntries = 0;

  for (const pkg of packages) {
    const { entries, skippedAssets } = scanPlan.get(pkg);
    const srcDir = join(packagesDir, pkg, 'src');
    skippedAssetEntries += skippedAssets.length;
    for (const subpath of skippedAssets) {
      console.log(`⏭️  ${pkg}${subpath.slice(1)}: 资产入口，无导出表面（内容由供应链审计守护）`);
    }

    const current = {};
    let failed = false;
    for (const { subpath, sourceFile } of entries) {
      try {
        current[subpath] = extractExports(sourceFile, srcDir);
      } catch (error) {
        console.log(`❌ ${pkg} ${subpath}: 解析失败（${relative(root, sourceFile)}）— ${error.message}`);
        failed = true;
        break;
      }
    }
    if (failed) {
      errors++;
      continue;
    }
    scannedEntries += entries.length;
    const symbolCount = Object.values(current).reduce((sum, list) => sum + list.length, 0);

    if (mode === 'update') {
      writeFileSync(baselinePath(pkg), serialize(current));
      console.log(`📝 ${pkg}: 基线已更新（${entries.length} 个入口 / ${symbolCount} 个导出）`);
      updated++;
      continue;
    }

    let baseline;
    try {
      baseline = loadBaseline(pkg);
    } catch (error) {
      console.log(`❌ ${pkg}: ${error.message}`);
      errors++;
      continue;
    }
    if (!baseline) {
      console.log(`⚠️  ${pkg}: 无基线文件，请先运行 --update`);
      errors++;
      continue;
    }

    const { removedEntries, addedEntries, perEntry } = diffEntries(baseline, current);
    const hasBreaking = removedEntries.length > 0 || perEntry.some(d => d.removed.length > 0 || d.changed.length > 0);
    const hasSignature = perEntry.some(d => d.signatures.length > 0);
    const hasDrift = addedEntries.length > 0 || perEntry.some(d => d.added.length > 0);

    if (!hasBreaking && !hasSignature && !hasDrift) {
      console.log(`✅ ${pkg}: 表面无变化（${entries.length} 个入口 / ${symbolCount} 个导出）`);
      continue;
    }

    if (hasBreaking) {
      breaking++;
      console.log(`❌ ${pkg}: 破坏性 API 变化`);
    } else if (hasSignature) {
      signatureChanges++;
      console.log(`❌ ${pkg}: 导出的签名变了（是否破坏性由评审判断）`);
    } else {
      drift++;
      console.log(`🟡 ${pkg}: 仅新增入口 / 导出（基线漂移）`);
    }
    if (removedEntries.length > 0) console.log(`   入口移除（破坏性）：${removedEntries.join(', ')}`);
    if (addedEntries.length > 0) console.log(`   入口新增：${addedEntries.join(', ')}`);
    for (const { subpath, removed, added, changed, signatures } of perEntry) {
      if (removed.length > 0) console.log(`   ${subpath} 移除（破坏性）：${removed.join(', ')}`);
      if (changed.length > 0) console.log(`   ${subpath} 种类变化（破坏性）：${changed.join(', ')}`);
      if (added.length > 0) console.log(`   ${subpath} 新增：${added.join(', ')}`);
      for (const change of signatures) {
        console.log(`   ${subpath} 签名变化：${change.name}`);
        for (const line of change.lines) console.log(`      ${line}`);
      }
    }
  }

  if (mode === 'update') {
    if (errors > 0) {
      console.log(`\n❌ ${errors} 个包解析失败，基线未完整重写。`);
      process.exit(1);
    }
    console.log(`\n✅ 已更新 ${updated} 个包的 API 基线（共 ${scannedEntries} 个入口）。`);
    process.exit(0);
  }

  if (breaking + signatureChanges + drift + errors > 0) {
    console.log('');
    if (errors > 0) console.log(`📋 ${errors} 处解析失败 / 缺少基线文件 / 基线格式过期，请先排查 / 运行 --update。`);
    if (breaking > 0) {
      console.log(
        `📋 ${breaking} 个包存在破坏性变化（入口或符号移除 / 种类变化）：更新基线之外，` +
          `还需在 PR 中提供迁移说明（breaking note），提交标题带 \`!\`。`
      );
    }
    if (signatureChanges > 0) {
      console.log(
        `📋 ${signatureChanges} 个包的导出签名变了：运行 --update 更新基线，在 PR 里评估是否破坏性` +
          `（加必填参数、改返回类型、删字段或改字段类型通常是），破坏性的提供迁移说明、提交标题带 \`!\`。`
      );
    }
    if (drift > 0) {
      console.log(
        `📋 ${drift} 个包仅新增入口 / 导出：运行 \`node scripts/audit/api-surface.mjs --update\` 同步基线即可。`
      );
    }
    process.exit(1);
  }

  console.log(
    `\n✅ 全部 ${packages.length} 个公开包、${scannedEntries} 个公开入口的 API 表面与基线一致` +
      `（另跳过 ${skippedAssetEntries} 个无导出表面的资产入口）。`
  );
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
