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
  dependencies (and the packages' own peers) in `dependencies` / `devDependencies`. `autoInstallPeers` is `false`
  in `pnpm-workspace.yaml`; switching it off left the lockfile's resolution unchanged. `pnpm-workspace.yaml` only
  keeps settings for packages that are in the lockfile, and its `overrides` do not pin direct dependencies (except
  the patched `typescript`), so Dependabot bumps take effect.
- TypeScript resolves the BOM packages through `paths` in `tsconfig.base.json`; there is no custom export
  condition.
- Requirements: links that pointed into the old monorepo now use permanent GitHub URLs at
  aiao-io/rxdb@`3e75ddd35`. `capabilities: [rxdb:US-XXX]` are checked against the local platform stories
  (`requirements/stories`, US-507..US-525) plus the frozen index
  `requirements/external/rxdb-platform-stories.json` (201 stories). The gate fails if the index is missing,
  is not valid JSON or has the wrong shape. CI regenerates the index from aiao-io/rxdb at that commit and fails on
  any difference (`node scripts/audit/rxdb-platform-stories.mjs --rxdb <rxdb checkout> --ref <sha>`).
- Release: `nx release` versions the four packages as one fixed group from conventional commits. The current
  version comes from the latest `v{version}` git tag; the baseline tag `v0.0.29` marks the split (0.0.29 was
  published from aiao-io/rxdb), and `CHANGELOG.md` starts there. Commands:

  ```bash
  pnpm nx release --dry-run --skip-publish   # preview the next version and the CHANGELOG.md entry
  pnpm nx release --skip-publish             # bump, update CHANGELOG.md, commit and tag v<version>
  git push --follow-tags
  pnpm nx release publish                    # publish the four packages (built by the version step's preVersionCommand)
  ```

  `pnpm nx release <patch|minor|x.y.z>` forces a version when the commits would not bump one. The `@aiao/*`
  peers of the packages are `^<version>` of the `devDependencies` they are built and tested with (rxdb's
  `workspace:^` convention; under 0.0.x that matches exactly one version). Dependabot does not touch
  `peerDependencies`, so an `@aiao/*` bump must update them in the same PR — `scripts:release-peers` fails CI
  until it does. CI runs `nx release patch --dry-run --skip-publish` (version and changelog),
  `nx release publish --dry-run`, and checks the packed tarballs for leftover `workspace:` ranges and test files.

- Publishing to npm: there is no publish workflow yet. The plan is npm trusted publishing (GitHub OIDC, no npm
  token): on npmjs.com, add `aiao-io/aiao-bom` and the future workflow file as a trusted publisher for each of
  `@aiao/rxdb-plugin-bom`, `@aiao/rxdb-plugin-bom-angular`, `@aiao/rxdb-plugin-bom-react` and
  `@aiao/rxdb-plugin-bom-vue`; the workflow needs `permissions: id-token: write` (plus `contents: write` to push
  the release commit and tag) and publishes from a GitHub-hosted runner.
- CI (`.github/workflows/ci.yml`): format (`--all`), requirements gate, lint with zero warnings
  (`--max-warnings=0` for every lint target via `nx.json` targetDefaults), typecheck (including
  `benchmarks:typecheck`) and build, BOM bundle budget (`benchmarks:audit-bom-bundle`, 50000 gzip bytes), Windrose
  snapshot drift check (`aiao-bom:refresh-data` from the checked-in fixtures, then `git diff --exit-code`),
  benchmark smoke runs (`benchmarks:benchmark-bom*-smoke`: one iteration, results verified, timings not judged),
  `wrangler deploy --dry-run`, release dry run, unit tests (Vitest browser mode on Chromium, plus `scripts:test`
  for the root scripts), `rxdb-plugin-bom:test-pg` on the runner's PostgreSQL, the rxdb story index check,
  Playwright e2e (Chromium, plus Firefox / WebKit for `compatibility.spec.ts`) and the 6 deployment smoke tests in
  `apps/aiao-bom-e2e/cloudflare/` against a local `wrangler dev`. Each Playwright report is uploaded by its own
  step whenever its e2e step ran, and a missing report fails the job.
- Dependabot (`.github/dependabot.yml`) updates the SHA-pinned GitHub Actions and the npm dependencies weekly.

Still open:

- Not run in CI: `aiao-bom:deploy` / `deploy-status` and `e2e-cloudflare` against a real deployment (need
  Cloudflare credentials); the timed `benchmarks:benchmark-bom*` gates (absolute p95 budgets only make sense on a
  dedicated machine, see `benchmarks/README.md`).
- `apps/aiao-bom-e2e/src/scale-model.spec.ts` asserts absolute interaction budgets in CI (from
  `apps/aiao-bom/requirements/plans/aiao-bom-improvement-plan-2026-11-13.md` §9: tree / flat switch p95 ≤ 150ms,
  search ≤ 300ms, table → model ≤ 150ms, ≥ 50 FPS, frame p95 ≤ 32ms). The timing boundary includes the automated
  click and a two-frame paint wait, as in the original evidence. It used to take 20 samples without warm-up, so the
  P95 was the second-largest value and one scheduling spike could fail it (run 49440624151 attempt 1:
  switch p95 178.8ms on an AMD EPYC 7763 runner; the job passed only after a re-run). It now warms up 10 rounds,
  takes 100 samples per interaction and uses the nearest-rank P95, still judged at 150ms; the result is printed to
  the log and uploaded as the `e2e-performance` artifact. Eight parallel runner samples on 2026-12-15: switch p95
  102–113ms on Intel Xeon 6975P-C / AMD EPYC 9V45 and 139.7–140.0ms on AMD EPYC 7763; the app's own switch time
  (`bom:interaction` mark → table `after_render`) is p95 22–26ms, the rest is automation and paint wait. The 7763
  runners have only about 10ms of headroom, so an unusually slow host can still exceed the budget; that would be a
  real failure to investigate, not something to re-run away.
- The root-level `requirements/` (US-507..US-525) has no derived views (`status-overview.md` etc.), so the
  rxdb-wide `scripts/audit/requirements-consistency.mjs` gate is not run as a whole; its link check is applied to
  that directory (through `aiao-bom:requirements-check` and the `scripts:test` regression test).
- `examples/rxdb-dev-demos/` is an archive: not part of the workspace, CI or the format check.
