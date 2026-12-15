import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aiaoPeerDrift, testArtifacts, workspaceProtocolEdges } from './release-manifests.mjs';

test('@aiao/* peer 必须是 ^<devDependencies 里的精确版本>，Dependabot 只升 devDependencies 时报出漂移', () => {
  const synced = {
    name: '@aiao/rxdb-plugin-bom-react',
    peerDependencies: { '@aiao/rxdb': '^0.0.30', '@aiao/rxdb-plugin-bom': 'workspace:^', react: '^19.3.0' },
    devDependencies: { '@aiao/rxdb': '0.0.30', '@aiao/rxdb-plugin-bom': 'workspace:*' }
  };
  assert.deepEqual(aiaoPeerDrift(synced), []);
  const drifted = { ...synced, peerDependencies: { ...synced.peerDependencies, '@aiao/rxdb': '^0.0.29' } };
  assert.deepEqual(aiaoPeerDrift(drifted), [
    '@aiao/rxdb-plugin-bom-react: peerDependencies["@aiao/rxdb"] 是 ^0.0.29，应为 ^0.0.30（与 devDependencies 一致）'
  ]);
  const undeclared = { name: 'x', peerDependencies: { '@aiao/utils': '^0.0.30' }, devDependencies: {} };
  assert.deepEqual(aiaoPeerDrift(undeclared), [
    'x: peerDependencies["@aiao/utils"] 没有对应的 devDependencies 精确版本，构建与测试用的版本无从核对'
  ]);
});

test('发布清单里残留的 workspace: 协议依赖边都被列出', () => {
  assert.deepEqual(
    workspaceProtocolEdges({
      dependencies: { '@aiao/utils': '^0.0.30' },
      peerDependencies: { '@aiao/rxdb-plugin-bom': 'workspace:^', rxjs: '^7.8.2' },
      devDependencies: { '@aiao/rxdb-plugin-bom': 'workspace:*' }
    }),
    ['peerDependencies["@aiao/rxdb-plugin-bom"] = workspace:^']
  );
  assert.deepEqual(workspaceProtocolEdges({ peerDependencies: { '@aiao/rxdb-plugin-bom': '^0.0.30' } }), []);
});

test('tarball 里的测试产物（__tests__ 目录、*.spec / *.test 文件）都被列出', () => {
  assert.deepEqual(
    testArtifacts([
      'package/package.json',
      'package/dist/index.js',
      'package/dist/__tests__/fixtures.d.ts',
      'package/dist/bom-tree.spec.d.ts',
      'package/src/use-bom-view.test.ts',
      'package/dist/testing/index.js'
    ]),
    ['package/dist/__tests__/fixtures.d.ts', 'package/dist/bom-tree.spec.d.ts', 'package/src/use-bom-view.test.ts']
  );
});
