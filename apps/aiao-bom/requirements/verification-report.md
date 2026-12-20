# Aiao BOM 分层验收台账

## 状态汇总

| 状态           | 数量 |
| -------------- | ---- |
| ✅ Done        | 6    |
| 🚧 In Progress | 0    |
| 👀 In Review   | 0    |
| 📝 Backlog     | 1    |
| 🚫 Blocked     | 0    |
| **合计**       | 7    |

## 2026-12-20 工作台复验

[PR #9](https://github.com/aiao-io/aiao-bom/pull/9) 核对了两处 story YAML。四个发布包共 19 条故事，296 项 AC 已通过。应用 6 条实现故事共 27 项 AC 已通过。[BOM-US-202 试用记录](plans/real-sample-pilot-verification.md) 的 3 项 AC 待验证。SC-100、PCBA 和 Windrose 都不能替代获准脱敏样本、独立人工基线与目标工程师的实际记录。

| 检查         | 范围及结果                                                                                                                                                                                                                                                                                                                                                                       |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 需求门禁     | `aiao-bom:requirements-check` 校验应用和包故事、硬依赖、Epic、视图及引用。`aiao-bom:requirements-test` 通过 44/44。                                                                                                                                                                                                                                                              |
| 工作台       | 提交 [d43ce4c](https://github.com/aiao-io/aiao-bom/commit/d43ce4c4946dbbb43f67683b69355bd2834d52ed) 的 `bom-workspace` 通过 lint、typecheck、spec-typecheck 和 32 个文件的 451/451 项单测。                                                                                                                                                                                      |
| 远端回归     | [cc46630 的 CI](https://github.com/aiao-io/aiao-bom/actions/runs/50525708712) 通过。应用 132/132、插件 1567 通过和 1 项后端条件跳过、三框架绑定 107/107、PostgreSQL 22/22、[生产浏览器 62/62 和本地部署 6/6](https://github.com/aiao-io/aiao-bom/actions/runs/50525708712/job/155904459261)。后续提交的实际状态见 [PR 检查](https://github.com/aiao-io/aiao-bom/pull/9/checks)。 |
| 包与发布预检 | [公共 API、基准冒烟、包体积和发布 dry-run](https://github.com/aiao-io/aiao-bom/actions/runs/50525708712/job/155900761549) 通过。核心、testing、Angular、React、Vue 的静态 gzip 分别为 49,329、39,332、4,091、2,484、3,362 字节，均小于 50,000 字节。                                                                                                                             |

评审和复现分别见[撤销确认后仍可下载](../../../requirements/reviews/bom-workspace/RV-f3d440d045ec46ff93388b6f1b18abfb.md)、[重置提示和连接期间清库](../../../requirements/reviews/bom-workspace/RV-7e53e310bd044e6fba8cd7078bf7978e.md)、[同名物料误用演示条件](../../../requirements/reviews/bom-workspace/RV-92735d31d14f4d2f825088ed87d29cb0.md)。三项已在分支复核，合并状态以 PR 为准。

### Cloudflare 独立预览

源码 `d43ce4c4946dbbb43f67683b69355bd2834d52ed`。从 `dist/apps/aiao-bom/browser` 发布到[独立 Worker](https://aiao-bom-pr-9.aiao.workers.dev)，版本 `8fdfda2a-7385-47fd-9247-6ba28df5221d`。现有 `aiao-bom` 站点未切换。不同 origin 的浏览器数据彼此隔离，跨站迁移须自行导出与校验恢复。

```bash
pnpm nx run aiao-bom:deploy-check --parallel=1
pnpm nx run aiao-bom-e2e:e2e-cloudflare --parallel=1
pnpm nx run aiao-bom:deploy --args="--name=aiao-bom-pr-9" --parallel=1
BASE_URL=https://aiao-bom-pr-9.aiao.workers.dev pnpm nx run aiao-bom-e2e:e2e-cloudflare --parallel=1
```

本地与公网均单 worker、零重试，分别通过 6/6（26.3 秒）和 6/6（36.2 秒）。使用全新 Chromium 上下文逐一读取每个发布路径，验证长度和 SHA-256。99 个文件共 39,410,402 字节全部一致，含 GLB、WASM、脚本和首页。控制文件 `_headers` 不计入资产，COOP、COEP 与浏览器隔离由部署套件验证。首页 SHA-256 为 `f23f102c18fad13c08d2bc9c686986bd7d3a10a5829a220cd55b9386248572dc`。

### 手动性能复验

[手动门禁](../../../benchmarks/README.md) 要求独占 CPU。首轮使用 Apple M1 Max、Node 26.12.0、内存 PGlite，存在其他负载。保留以下实测结果，不据此批准发布或认定包代码回退。本次 PR 未修改插件及基准代码。

- `benchmarks:benchmark-bom` 的活视图查询、保存及快照更新 p95 分别为 15.69、1.30、34.47 毫秒，满足 16、100、100 毫秒预算。另有非强制参考项 export 为 25.39 毫秒，超过参考值 16 毫秒。
- `benchmarks:benchmark-bom-reach` 的 100、1,000、10,000 物料普通非空反查在子件索引下 p95 分别为 43.11、16.82、43.87 毫秒，超过 16 毫秒。该命令退出 0 只说明正确性校验通过。
- `benchmarks:benchmark-bom-reach-prototype` 的 10,000 物料新增、删除、保存数量 p95 分别为 45.29、130.46、9.46 毫秒。删除超出 100 毫秒，命令退出 1。按 [SC-004](../../../specs/024-bom-reach/spec.md) 单独记录 20 个串联菱形返回 10,000 条路径的截断场景，索引查询 p95 为 69.14 毫秒。
- `benchmarks:audit-bom-bundle` 的五个入口均通过，数据见上表。共享 CI 的基准冒烟只校验正确性。

## 历史证据层级

下表保留整合前的记录。目录整合后的结果与复验命令见[2026-11-15 迁移记录](application-consolidation-2026-11-15.md)。

| 层级                    | 复验入口或证据                                                                                                                                        | 当前结论                                                                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| L1 需求结构             | `pnpm nx run aiao-bom:requirements-check`                                                                                                             | 通过，7 条应用故事独立计数，四份派生视图与本地链接一致                                                                         |
| L1 门禁回归             | `pnpm nx run aiao-bom:requirements-test`                                                                                                              | 16/16 通过；行 94.90%、分支 93.96%、函数 93.48%，默认阈值均为 80%                                                              |
| L2 静态与单元测试       | `pnpm nx run-many --projects=aiao-bom,aiao-bom-e2e --targets=lint,typecheck,spec-typecheck,test --parallel=1 --skipRemoteCache --output-style=static` | lint 零警告、typecheck 与 spec-typecheck 通过；单测 25 文件、229/229 通过                                                      |
| L3 生产产物及浏览器     | `pnpm nx run aiao-bom-e2e:e2e`                                                                                                                        | 生产构建及浏览器 40/40 通过，单 worker、零重试；含既有库重开、离线热页重算、375px 窄屏，以及首次准备至依据查看、返回和摘要下载 |
| L4 真实业务试用         | BOM-US-202 的样本、人工基线与目标用户记录                                                                                                             | 缺少真实样本与目标用户试用证据                                                                                                 |
| L3 Cloudflare 本地仿真  | `pnpm nx run aiao-bom-e2e:e2e-cloudflare`                                                                                                             | Wrangler 服务生产产物，部署验收 5/5 通过，单 worker、零重试                                                                    |
| L4 Cloudflare 公网部署  | [旧开发预览记录](plans/cloudflare-deployment-verification.md)                                                                                         | 实际发布成功，公网 Chromium 5/5 通过；64 个发布资产 SHA-256 均与本地产物一致，含首次窄屏主入口核对流程                         |
| L4 历史库迁移与正式发行 | 受支持浏览器、历史版本及发行产物记录                                                                                                                  | 跨 origin 自动迁移、历史 schema 升级及正式发行仍需独立验收                                                                     |

## 复验规则

AC 标为 ✅ 仅代表表内承诺与对应证据匹配。按[应用约定](CONVENTIONS.md#工作流)，当前承诺的 AC 和硬依赖全部通过后，在实现 PR 内标为 Done，合并后生效。平台能力、历史测试计数和结构门禁均不能代替应用实测。自动化不证明首次用户三分钟理解，也不证明真实客户适用。

研究及旧运行记录见[产品体验研究](plans/bom-product-ux-2026-10-19.md)。工程迁移证据见[应用化验收记录](plans/application-promotion-verification.md)，实际部署地址、Worker 版本与公网验收见[Cloudflare 部署验收](plans/cloudflare-deployment-verification.md)。

## 故事索引

- ✅ [BOM-US-001 独立应用目录、需求与工程门禁](stories/platform/BOM-US-001-application-workspace.md)
- ✅ [BOM-US-002 Cloudflare 静态发布与公网验收](stories/platform/BOM-US-002-cloudflare-deployment.md)
- ✅ [BOM-US-101 结构、数量、成本与变更分析](stories/analysis/BOM-US-101-structure-cost-analysis.md)
- ✅ [BOM-US-102 连续工作条件、结果快照与窄屏操作](stories/analysis/BOM-US-102-continuous-workflow.md)
- ✅ [BOM-US-201 生产改版核对与人工交接摘要](stories/production/BOM-US-201-change-review.md)
- ⬜ [BOM-US-202 真实生产样本的业务试用验收](stories/production/BOM-US-202-real-sample-pilot.md)
- ✅ [BOM-US-301 导入草稿恢复、导出与实例追溯](stories/data/BOM-US-301-data-instance-workflow.md)
