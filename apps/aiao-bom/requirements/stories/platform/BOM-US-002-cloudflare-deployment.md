---
id: BOM-US-002
title: Cloudflare 静态发布与公网验收
status: Done
priority: High
epic: BOM-EPIC-001
created: 2026-11-06
updated: 2026-12-20
tags: [bom, platform, deployment]
dependsOn: [BOM-US-001]
capabilities: []
---

# 用户故事：Cloudflare 静态发布与公网验收

## 作为/我想要/以便

作为使用者，我想通过 HTTPS 打开 BOM 工作台并保留本机数据，以便不依赖开发服务器完成生产改版核对。

## 范围边界

### In Scope

Cloudflare Workers Static Assets、生产产物发布、SPA 深链接、SQLite/WASM 浏览器隔离、本地部署仿真与公网 Chromium 验收。

### Out of Scope

自定义域名、账号与多人同步、跨 origin 自动迁移、历史 schema 升级、全站离线缓存及其他浏览器的正式发行承诺。

## 验收标准

| #   | 前置条件                       | 操作                             | 预期结果                                                                           | 状态 |
| --- | ------------------------------ | -------------------------------- | ---------------------------------------------------------------------------------- | ---- |
| 1   | 已登录目标 Cloudflare 账号     | 运行应用 deploy 目标             | 从生产 browser 目录发布，无需手工选择产物，得到实际 HTTPS 地址                     | ✅   |
| 2   | 生产产物在 Cloudflare 提供服务 | 直接访问所有页面入口并刷新核对页 | 深链接返回应用，COOP/COEP 响应头完整，浏览器处于 crossOriginIsolated               | ✅   |
| 3   | 新浏览器工作区首次打开部署地址 | 加载样本、刷新并执行改版计算     | WASM 返回可编译二进制及正确 MIME；同一 origin 的本地数据重开后可用                 | ✅   |
| 4   | 维护者需要复验部署             | 执行本地仿真与公网部署测试       | 相同验收用例适用于两环境；凭据留在环境或 Wrangler 登录记录，明确跨 origin 数据边界 | ✅   |

## 实现文件

- [Wrangler 配置](../../../wrangler.json)
- [响应头](../../../public/_headers)
- [Nx 发布目标](../../../project.json)
- [部署浏览器配置](../../../../aiao-bom-e2e/playwright.cloudflare.config.mts)
- [部署验收用例](../../../../aiao-bom-e2e/cloudflare/deployment.spec.ts)

## 验收证据

2026-12-20，提交 `d43ce4c` 的生产构建已发布至 [PR #9 独立预览](https://aiao-bom-pr-9.aiao.workers.dev)，Worker 版本 `8fdfda2a-7385-47fd-9247-6ba28df5221d`。本地 Wrangler 与公网 Chromium 同一套用例均为 6/6，99 个发布文件的长度和 SHA-256 均与本地产物一致。

本轮覆盖全部入口与深链接、旧 `/domain` 重定向、隔离响应头、WASM、同源重开、改版计算和窄屏首次核对。命令与数据边界见[本轮验收台账](../../verification-report.md#cloudflare-独立预览)。既有 `aiao-bom` 站点未变更，早期版本见[历史部署记录](../../plans/cloudflare-deployment-verification.md)。

## References

- [工作台需求复核与修复 PR #9](https://github.com/aiao-io/aiao-bom/pull/9)
- [工作台实现与验收 PR #129](https://github.com/aiao-io/rxdb/pull/129)
- [应用决策](../../decisions.md)
- [分层验收台账](../../verification-report.md)
