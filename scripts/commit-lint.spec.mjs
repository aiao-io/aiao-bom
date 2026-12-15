import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import conventionalCommits from 'nx/src/command-line/release/config/conventional-commits.js';

import { COMMIT_SCOPES, COMMIT_TYPES } from './commit-convention.mjs';
import {
  ALLOWED_PREFIXES,
  buildSubjectRegex,
  parseCommitLog,
  parseMessage,
  parseRange,
  validateCommitMessage,
  visualizeWhitespace
} from './commit-lint.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const config = { types: COMMIT_TYPES, scopes: COMMIT_SCOPES };
const ok = message => validateCommitMessage(message, config).ok;

test('type(scope): subject 通过，带 ! 的破坏性改动与冒号后少空格也通过', () => {
  assert.equal(ok('feat(rxdb-plugin-bom): 支持替代组'), true);
  assert.equal(ok('fix(rxdb-plugin-bom-react)!: 改名 useBomView'), true);
  assert.equal(ok('chore(release):publish 0.0.30'), true);
  assert.equal(ok('docs(requirements): 补模板\n\n正文随便写'), true);
});

test('缺 scope、scope 或 type 不在清单、前后缀杂质都被拒', () => {
  assert.equal(ok('docs: 没有 scope'), false);
  assert.equal(ok('feat(rxdb): rxdb 的包名不是本仓库的 scope'), false);
  assert.equal(ok('feature(aiao-bom): type 拼错'), false);
  assert.equal(ok('[skip ci] fix(aiao-bom): 前缀杂质'), false);
  assert.equal(ok('fix(aiao-bom): '), false);
});

test('Revert / Release / wip 例外只认首行开头的完整词', () => {
  assert.deepEqual(ALLOWED_PREFIXES, ['Revert', 'Release', 'wip']);
  assert.equal(ok('Revert "feat(aiao-bom): x"'), true);
  assert.equal(ok('wip: 占位'), true);
  assert.equal(ok('wipe out the cache'), false);
  assert.equal(ok('Released 1.2.3'), false);
  assert.equal(ok('fix the release notes'), false);
});

test('失败时带回首行，空白可视化方便看出全角与制表符', () => {
  assert.deepEqual(validateCommitMessage('bad title\nbody', config), { ok: false, firstLine: 'bad title' });
  assert.equal(visualizeWhitespace('a b\tc'), 'a·b→c');
});

test('scope 用非捕获组、整行锚定', () => {
  const regex = buildSubjectRegex([{ value: 'fix' }], [{ value: 'a.b' }]);
  assert.equal(regex.test('fix(a.b): x'), true);
  assert.equal(regex.test('fix(aXb): x'), false);
});

test('--message / --range 两种写法都能解析，缺值报错', () => {
  assert.equal(parseMessage(['node', 'x', '--message=feat(aiao-bom): t']), 'feat(aiao-bom): t');
  assert.equal(parseRange(['node', 'x', '--range', 'a..b']), 'a..b');
  assert.equal(parseRange(['node', 'x']), null);
  assert.throws(() => parseMessage(['node', 'x', '--message']), /--message 需要一个参数/);
});

test('git log 以 NUL 分隔解析，多行正文不被拆开，空 message 不吞 sha', () => {
  const raw = `${'a'.repeat(40)} feat(aiao-bom): x\n\nbody\0${'b'.repeat(40)}\0`;
  assert.deepEqual(parseCommitLog(raw), [
    { sha: 'a'.repeat(40), message: 'feat(aiao-bom): x\n\nbody' },
    { sha: 'b'.repeat(40), message: '' }
  ]);
});

// main 上的提交标题决定 nx release 怎么升版：lint 放行的 type 必须是 nx 认识的 type，
// 否则合进 main 的提交会被 nx 归为 __INVALID__（不升版、changelog 进「Uncategorized」）。
test('type 清单与 nx release 的 conventionalCommits（默认 + nx.json 配置）一致', () => {
  const nxJson = JSON.parse(readFileSync(path.join(ROOT, 'nx.json'), 'utf8'));
  const known = new Set([
    ...Object.keys(conventionalCommits.DEFAULT_CONVENTIONAL_COMMITS_CONFIG.types),
    ...Object.keys(nxJson.release.conventionalCommits?.types ?? {})
  ]);
  known.delete('__INVALID__');
  assert.deepEqual(COMMIT_TYPES.map(type => type.value).sort(), [...known].sort());
});

test('每个 Nx 项目名都是可用 scope（新增项目时一并登记）', () => {
  const scopes = new Set(COMMIT_SCOPES.map(scope => scope.value));
  const projectNames = [];
  for (const parent of ['apps', 'packages', 'modules']) {
    for (const entry of readdirSync(path.join(ROOT, parent))) {
      const projectJson = path.join(ROOT, parent, entry, 'project.json');
      const packageJson = path.join(ROOT, parent, entry, 'package.json');
      if (existsSync(projectJson)) projectNames.push(JSON.parse(readFileSync(projectJson, 'utf8')).name);
      else if (existsSync(packageJson)) projectNames.push(JSON.parse(readFileSync(packageJson, 'utf8')).nx?.name);
    }
  }
  for (const dir of ['benchmarks', 'scripts']) {
    projectNames.push(JSON.parse(readFileSync(path.join(ROOT, dir, 'project.json'), 'utf8')).name);
  }
  for (const name of projectNames.filter(Boolean)) assert.ok(scopes.has(name), `scope 清单缺少 Nx 项目 ${name}`);
});
