## BOM 基准手动门禁

BOM 插件的 Node 基准依赖 `rxdb-plugin-bom` 与 `rxdb-adapter-pglite` 的构建产物：

```bash
pnpm nx run benchmarks:benchmark-bom
pnpm nx run benchmarks:benchmark-bom-reach
pnpm nx run benchmarks:benchmark-bom-reach-prototype
```

这些绝对 p95 预算只在本机独占 CPU 上作为发布前手动门禁，不进入共享 CI；报告文件按命令说明处理，日常复跑后还原生成物。

CI 只跑冒烟版本（`--smoke`：每项 1 轮、不预热，正确性校验照常执行，不判计时、不写报告），类型检查走 `benchmarks:typecheck`：

```bash
pnpm nx run benchmarks:typecheck
pnpm nx run benchmarks:benchmark-bom-smoke
pnpm nx run benchmarks:benchmark-bom-reach-smoke
pnpm nx run benchmarks:benchmark-bom-reach-prototype-smoke
```
