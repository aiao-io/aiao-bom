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

## 拆分后的已知问题（Status after the split）

Dependencies and CI were brought up to date on branch `chore/deps-0.0.29-ci`:

- `@aiao/*` packages that stayed in aiao-io/rxdb are consumed from npm at `0.0.29`
  (`@aiao/rxdb`, `-angular`, `-devtools`, `-adapter-sqlite-core`, `-adapter-pglite`, `-adapter-wa-sqlite`,
  `-plugin-history`, `-plugin-storage`, `-plugin-working-tree`, `@aiao/utils`). The four BOM packages are
  workspace packages of this repository and are released from here (see below).
- Requirements: links that pointed into the old monorepo now use permanent GitHub URLs at
  aiao-io/rxdb@`3e75ddd35`. `capabilities: [rxdb:US-XXX]` are checked against the local platform stories
  (`requirements/stories`, US-507..US-525) plus the frozen index
  `requirements/external/rxdb-platform-stories.json`, regenerated with
  `node scripts/audit/rxdb-platform-stories.mjs --rxdb <rxdb checkout> --ref <sha>`.
- Release: `nx release` is configured for the four packages as one fixed group (tag `v{version}`); CI only runs
  `nx release version patch --dry-run` and `nx release publish --dry-run`. There is no publish workflow yet —
  publishing is a manual `pnpm nx release` with npm credentials.
- CI (`.github/workflows/ci.yml`): format, requirements gate, lint / typecheck / build, BOM bundle budget
  (`benchmarks:audit-bom-bundle`, 50000 gzip bytes), `wrangler deploy --dry-run`, release dry run, unit tests
  (Vitest browser mode on Chromium), `rxdb-plugin-bom:test-pg` on the runner's PostgreSQL, Playwright e2e
  (Chromium, plus Firefox / WebKit for `compatibility.spec.ts`) and the same e2e against a local `wrangler dev`.

Still open:

- Not run in CI: `aiao-bom:deploy` / `deploy-status` and `e2e-cloudflare` against a real deployment (need
  Cloudflare credentials); `benchmarks:benchmark-bom*` (timing benchmarks, results are machine dependent);
  `aiao-bom:refresh-data` (refreshes the Windrose snapshot from the network).
- The root-level `requirements/` (US-507..US-525) has no derived views (`status-overview.md` etc.), so the
  rxdb-wide `scripts/audit/requirements-consistency.mjs` gate is not run as a whole; only its link check is
  applied to that directory through `aiao-bom:requirements-check`.
- `examples/rxdb-dev-demos/` is an archive and is not part of the workspace or CI.
