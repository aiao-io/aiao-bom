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

- `@aiao/*` packages that stayed in aiao-io/rxdb are consumed from npm at `0.0.29`: `@aiao/rxdb`,
  `@aiao/rxdb-adapter-pglite`, `@aiao/rxdb-adapter-sqlite-core`, `@aiao/rxdb-adapter-wa-sqlite`,
  `@aiao/rxdb-devtools`, `@aiao/rxdb-plugin-history`, `@aiao/rxdb-plugin-working-tree`, `@aiao/utils`. The four
  BOM packages are workspace packages of this repository and are released from here (see below).
- Every workspace importer (root, `apps/*`, `packages/*`) declares the non-optional peers of its own direct
  dependencies in `dependencies` / `devDependencies`, so nothing relies on `autoInstallPeers`.
  `pnpm-workspace.yaml` only keeps settings for packages that are in the lockfile, and its `overrides` do not pin
  direct dependencies (except the patched `typescript`), so Dependabot bumps take effect.
- TypeScript resolves the BOM packages through `paths` in `tsconfig.base.json`; there is no custom export
  condition.
- Requirements: links that pointed into the old monorepo now use permanent GitHub URLs at
  aiao-io/rxdb@`3e75ddd35`. `capabilities: [rxdb:US-XXX]` are checked against the local platform stories
  (`requirements/stories`, US-507..US-525) plus the frozen index
  `requirements/external/rxdb-platform-stories.json` (201 stories). The gate fails if the index is missing,
  is not valid JSON or has the wrong shape. CI regenerates the index from aiao-io/rxdb at that commit and fails on
  any difference (`node scripts/audit/rxdb-platform-stories.mjs --rxdb <rxdb checkout> --ref <sha>`).
- Release: `nx release` is configured for the four packages as one fixed group (tag `v{version}`). The current
  version is read from the package manifests (`currentVersionResolver: disk`; the repository has no `v*` tags
  yet), so the next version is given explicitly, e.g. `pnpm nx release patch`. Bumping from conventional commits
  would need the `git-tag` resolver and a baseline tag `v0.0.29`. CI only runs `nx release version patch --dry-run`
  and `nx release publish --dry-run`. There is no publish workflow yet — publishing is a manual `pnpm nx release`
  with npm credentials.
- CI (`.github/workflows/ci.yml`): format (`--all`), requirements gate, lint with zero warnings
  (`--max-warnings=0` for every lint target via `nx.json` targetDefaults), typecheck (including
  `benchmarks:typecheck`) and build, BOM bundle budget (`benchmarks:audit-bom-bundle`, 50000 gzip bytes), Windrose
  snapshot drift check (`aiao-bom:refresh-data` from the checked-in fixtures, then `git diff --exit-code`),
  benchmark smoke runs (`benchmarks:benchmark-bom*-smoke`: one iteration, results verified, timings not judged),
  `wrangler deploy --dry-run`, release dry run, unit tests (Vitest browser mode on Chromium, plus `scripts:test`
  for the root scripts), `rxdb-plugin-bom:test-pg` on the runner's PostgreSQL, the rxdb story index check,
  Playwright e2e (Chromium, plus Firefox / WebKit for `compatibility.spec.ts`) and the 6 deployment smoke tests in
  `apps/aiao-bom-e2e/cloudflare/` against a local `wrangler dev`. Each Playwright report is uploaded by its own
  step and a missing report fails the job.
- Dependabot (`.github/dependabot.yml`) updates the SHA-pinned GitHub Actions and the npm dependencies weekly.

Still open:

- Not run in CI: `aiao-bom:deploy` / `deploy-status` and `e2e-cloudflare` against a real deployment (need
  Cloudflare credentials); the timed `benchmarks:benchmark-bom*` gates (absolute p95 budgets only make sense on a
  dedicated machine, see `benchmarks/README.md`).
- The root-level `requirements/` (US-507..US-525) has no derived views (`status-overview.md` etc.), so the
  rxdb-wide `scripts/audit/requirements-consistency.mjs` gate is not run as a whole; its link check is applied to
  that directory (through `aiao-bom:requirements-check` and the `scripts:test` regression test).
- `examples/rxdb-dev-demos/` is an archive: not part of the workspace, CI or the format check.
