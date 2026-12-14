# rxdb 演示应用里的 BOM 页面（存档）

2026-12-14 BOM 插件迁出 aiao-io/rxdb 时，rxdb 三个演示应用（dev-rxdb-angular / react / vue）里的 BOM 视图页、
对应 e2e 用例与三端对拍辅助（`modules/e2e-parity/bom-view-parity.mjs`）一并从 rxdb 删除，原样存放在这里供参考：

- `apps/dev-rxdb-angular/src/app/pages/bom-view.ts`、`apps/dev-rxdb-react/src/app/pages/bom-view.tsx`、`apps/dev-rxdb-vue/src/views/BomView.vue` 及其单测；
- `apps/dev-rxdb-*-e2e/src/bom-view.spec.ts`；
- `modules/e2e-parity/bom-view-parity.mjs`。

这些文件没有接入本仓库的任何 Nx 项目，依赖 rxdb 演示应用的外壳与路由，不能直接运行；
三端用法以 `packages/rxdb-plugin-bom-{angular,react,vue}` 与 `apps/aiao-bom` 为准。
