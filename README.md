# Aiao BOM

BOM and 3D workbench plus the @aiao/rxdb-plugin-bom plugin family (Angular / React / Vue).

This repository is an [Nx](https://nx.dev) monorepo managed with pnpm, split out of
[aiao-io/rxdb](https://github.com/aiao-io/rxdb) at `2d0224ad2` (main plus the open PRs
#273 #275 #285 #286 #287 #288). Directory layout is unchanged from the original monorepo so that
relative paths keep working:

- `apps/aiao-bom`
- `apps/aiao-bom-e2e`
- `modules/bom-workspace`
- `packages/rxdb-plugin-bom`
- `packages/rxdb-plugin-bom-angular`
- `packages/rxdb-plugin-bom-react`
- `packages/rxdb-plugin-bom-vue`

## Getting started

```bash
nvm use            # Node 26 (.nvmrc)
pnpm install
pnpm nx graph      # project graph
pnpm nx run-many -t lint test build
```

## Status after the split

The code was moved as-is; fixing the build in the new home is a follow-up.

- `@aiao/*` packages that stayed in aiao-io/rxdb are consumed from npm at `0.0.28`:
  `@aiao/rxdb`, `@aiao/rxdb-angular`, `@aiao/rxdb-devtools`, `@aiao/rxdb-adapter-sqlite-core`, `@aiao/rxdb-adapter-pglite`, `@aiao/rxdb-adapter-wa-sqlite`, `@aiao/rxdb-plugin-history`, `@aiao/rxdb-plugin-storage`, `@aiao/rxdb-plugin-working-tree`, `@aiao/utils`.
  The moved code was written against rxdb main, so APIs newer than 0.0.28 will not resolve yet.
- Root scripts copied from rxdb: scripts/audit/link-release-peers.mjs, scripts/audit/requirements-consistency.mjs, scripts/ci/test-prereq-tasks.mjs, scripts/e2e-static-server.mjs
