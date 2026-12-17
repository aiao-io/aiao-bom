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

## 从 rxdb 继承的通用门禁

These gates were carried over from aiao-io/rxdb (main at `bc30421`) with their unit tests; the scripts live in
`scripts/` and their tests run in `scripts:test`.

- **Commit messages** (`.github/workflows/pr-title.yml`, job `pr-title`; `scripts/commit-lint.mjs`, types and
  scopes in `scripts/commit-convention.mjs`): on `opened` / `edited` / `synchronize` / `reopened` the PR title and
  every commit in the PR must match `type(scope): subject` with exactly one ASCII space after the colon — the same
  shape `nx release` parses. Both are checked because a squash merge puts the title (or the single commit's title)
  on `main`, and a merge commit or rebase puts every branch commit there; those headers decide how `nx release`
  bumps the four packages. The only prefix exception is GitHub's `Revert "…"` (rxdb's `wip` / `Release` exceptions
  were for local husky commits and are gone). It is a separate workflow because adding `edited` to `ci.yml` would
  produce a second `gate` result for the same SHA. The type list equals the types `nx release` knows (its defaults
  plus `cleanup`) and every Nx project is a valid scope. On top of the format, commit-lint checks each header
  against the files it changes (the PR title against the whole PR diff), so that the header bumps the packages the
  way it says (see "How commits bump the packages" below).
- **How commits bump the packages** (`nx release`, fixed group, conventional commits): whatever nx itself
  computes. `scripts/release-bump-lint.mjs` (run by commit-lint after the format check) calls nx release's own
  functions instead of mimicking them: `getGitDiff` / `parseCommits` (greedy scope regex, `BREAKING CHANGE:` in the
  body), `getCommitsRelevantToProjects` with nx release's `resolveAffectedFilesPerCommitInProjectGraph` (the same
  file → project mapping as `nx affected`, so a removed root dependency, a changed nx plugin, a package dropped from
  the lockfile, `nx.json` or `tsconfig.base.json` all count against every project), and `determineSemverChange`.
  Every commit in the PR, and the squash commit GitHub would create (the PR title followed by every commit's full
  message, over the whole PR diff), is checked: a commit that changes package files and is a `feat` or breaking
  change but gets a lower bump from nx fails (use the scope of a package it really changes, or split it); a commit
  that changes no package file but would bump the packages fails (use a non-bumping type such as `chore` / `build`
  / `ci` / `docs` / `test` / `refactor`, or split it); so does a title nx parses differently from what it says
  (a second `): ` in the description swallows the scope and the `!`). nx's default `useCommitScope: true` is kept;
  `pluginsConfig["@nx/js"].projectsAffectedByDependencyUpdates: "auto"` makes nx compare the lockfile's packages
  instead of counting every lockfile change against every project. The packages are 0.x, so nx shifts bumps down by
  one (`fix` and `feat` give a patch, a breaking change a minor). The nx internals are pinned to nx 24.1.1
  (`release-bump-lint.spec.mjs` fails on another version or changed signatures), and
  `scripts/nx-release-bump.spec.mjs` runs nx's own `releaseVersion` (dry run) on real commits in a scratch
  repository for each case and asserts that commit-lint rejects exactly the commits whose bump differs from what
  their type deserves.
- **Third-party action pins** (`scripts:action-pins`): parses every workflow and composite action in `.github` with a
  YAML parser (`jobs.*.steps[*].uses`, `jobs.*.uses`, `runs.steps[*].uses`, `runs.image`, `jobs.*.container`,
  `jobs.*.services.*.image`) and fails closed on parse errors, unexpected shapes, YAML aliases (`*x`, `<<: *x`,
  whose target the walker would not see) and container images written as expressions. Every third-party `uses:`
  must be a 40-character commit SHA; `docker://` images, job containers and service containers must carry an
  `@sha256:` digest (none are used today; test-pg runs the runner's own PostgreSQL). rxdb's line-by-line regex
  missed flow-style steps and quoted keys.
- **Workspace patches** (`scripts:workspace-patches`): `patchedDependencies` must not cover a runtime dependency
  (`dependencies` / `peerDependencies` / `optionalDependencies`) of the published packages — patches are not
  shipped, so npm users would get the unpatched package. Today only the `typescript` dev patch exists.
- **Public API surface** (`scripts:api-surface`): every entry of the four packages must match
  `requirements/api-baseline/`, which records each export's name, kind (type / value / both) and type signature
  (function and constant types, all public members of interfaces and classes including inherited ones, constructor
  signatures and statics, type alias definitions; printed by the TypeScript checker with union members and member
  lines sorted). Any difference fails the check, so every public API change regenerates the baseline in the same
  PR (`node scripts/audit/api-surface.mjs --update`) and is assessed there: removed exports and changed kinds are
  breaking by definition; for a changed signature the reviewer decides (an added required parameter, a changed
  return type or a removed or retyped field usually is); breaking changes need a `!` title and a migration note.
  The baselines and the scanned packages must match one to one: a baseline without a package (deleted, made
  private, main entry not `src/index.ts`) or a package without a baseline fails. Subpath entries are resolved
  through `tsconfig.base.json` paths instead of rxdb's `@aiao/source` condition; rxdb's core-package naming rules
  were not carried over. rxdb compared names and kinds only; signatures and the one-to-one check were added here.
- **Nx project graph**: `pnpm exec nx show projects` runs first in the main job.
- **`gate` job**: needs every other job of `ci.yml`, runs `if: always()` and fails unless each is `success` or
  `skipped`. `scripts:ci-gate` parses the workflows with a YAML parser, fails closed on unexpected shapes, and
  fails CI if a job is missing from `gate.needs` or `pr-title.yml` stops checking the title and every commit.
- **Dependency review** (`.github/workflows/dependency-review.yml`) checks pull requests that touch dependencies
  and fails on newly introduced high or critical vulnerabilities. Keep the repository's dependency graph enabled
  for this check.
- **CodeQL** (`.github/workflows/codeql.yml`) analyzes `actions` and `javascript-typescript` and skips the
  `examples/rxdb-dev-demos/` archive. Both CodeQL and dependency review run separately from `gate`.
- **PR and issue templates** in `.github/`.
- **Requirement templates**: `apps/aiao-bom/requirements/` (workbench, `BOM-US-XXX`) was aligned with rxdb's
  `requirements/app-template/`; the repository-root `requirements/` (the four packages, legacy `US-507`..`US-525`
  plus new `PKG-US-XXX` / `PKG-EPIC-XXX`) got its own README, conventions and templates, and the single review
  template for the whole repository. `aiao-bom:requirements-check` requires these files, keeps the template ids as
  placeholders, accepts `PKG-US-XXX` in `capabilities`, and checks every occurrence of
  `github.com/aiao-io/rxdb` or `raw.githubusercontent.com/aiao-io/rxdb` in both requirement trees (templates,
  frontmatter and code blocks included), whatever the notation and whether or not GitHub renders it as a link. Each
  line is decoded first (HTML entities, `\` → `/`, unreserved `%XX`), then every occurrence is found by position
  (`www.`, no scheme, `//` and repeated slashes between owner and repo count; `rxdb-test` and `notgithub.com` do
  not) and judged on the path segments up to whitespace, `?`, `#` or an ASCII delimiter (empty segments folded,
  non-ASCII allowed inside a segment, each segment percent-decoded); errors name the file, line, the original text and a fix. File references (`blob` /
  `tree` / `raw` / `blame`, and raw.githubusercontent.com; `tree/<ref>` without a path included) must be pinned to a
  commit listed in `requirements/external/rxdb-pinned-commits.json` (`3e75ddd35`, `bc30421`); only templates may use
  a `<…>` / `XXX` placeholder ref. The repository root, `pull/<N>` (and its `files` / `commits` / `checks` pages),
  `issues/<N>`, `commit/<40-char SHA>` and `actions/runs/<N>` (and `job` / `attempts`) are allowed with a fixed
  number of segments; `.` / `..` anywhere in the path (including `%2e%2e`) and anything else fail. A URL followed
  directly by Chinese text, such as `…/pull/275，已合并`, fails as unrecognized with a hint to add a space (GitHub
  folds those characters into the link as well). The path inside the commit is not verified. This replaced an extraction that mimicked GitHub's
  rendering with a GFM parser: it missed unclosed `[`, bare URLs in HTML blocks, entity-encoded or backslashed
  hrefs, `srcset`, percent-encoded owners and `/../..` after a cut-off URL.

Repository settings still to do (maintainer):

- **Branch protection / ruleset on `main`**: none exists yet, so `gate` and `pr-title` are not required checks and a
  red PR can still be merged. Both should be required.

## 拆分后的已知问题（Status after the split）

Dependencies and CI were brought up to date on branch `chore/deps-0.0.29-ci`:

- The platform packages are consumed from npm at `0.0.30`: `@aiao/rx`, `@aiao/rx-adapter-pglite`,
  `@aiao/rx-adapter-sqlite-core`, `@aiao/rx-adapter-wa-sqlite`, `@aiao/rx-devtools`, `@aiao/rx-plugin-history`,
  `@aiao/rx-plugin-working-tree`, `@aiao/utils`. The platform moved from aiao-io/rxdb to
  [aiao-io/aiao](https://github.com/aiao-io/aiao) and renamed `@aiao/rxdb*` to `@aiao/rx*` in 0.0.30 (`0.0.29` was
  the last release under the old names). The four BOM packages keep their published `@aiao/rxdb-plugin-bom*`
  names; they are workspace packages of this repository and are released from here (see below).
- Every workspace importer (root, `apps/*`, `packages/*`) declares the non-optional peers of its own direct
  dependencies (and the packages' own peers) in `dependencies` / `devDependencies`. `autoInstallPeers` is `false`
  in `pnpm-workspace.yaml`; switching it off left the lockfile's resolution unchanged. `pnpm-workspace.yaml` only
  keeps settings for packages that are in the lockfile, and its `overrides` do not pin direct dependencies (except
  the patched `typescript`), so Dependabot bumps take effect.
- TypeScript resolves the BOM packages through `paths` in `tsconfig.base.json`; there is no custom export
  condition.
- Requirements: links that pointed into the old monorepo now use permanent GitHub URLs at
  aiao-io/rxdb@`3e75ddd35`. `capabilities: [rx:US-XXX]` (the platform's `rx:` prefix since 0.0.30) are checked
  against the local platform stories (`requirements/stories`, US-507..US-525) plus the frozen index
  `requirements/external/rx-platform-stories.json` (192 stories from aiao-io/aiao at `v0.0.30`, `555ccb5a6`). The
  gate fails if the index is missing, is not valid JSON or has the wrong shape. CI regenerates the index from
  aiao-io/aiao at that commit and fails on any difference
  (`node scripts/audit/rx-platform-stories.mjs --platform <aiao-io/aiao checkout> --ref <sha>`).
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
  for the root scripts), `rxdb-plugin-bom:test-pg` on the runner's PostgreSQL, the platform (aiao-io/aiao) story index check,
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
- The root-level `requirements/` (four packages: US-507..US-525 and new PKG-US-XXX) has no derived views (`status-overview.md` etc.), so the
  rxdb-wide `scripts/audit/requirements-consistency.mjs` gate is not run as a whole; its link check is applied to
  that directory (through `aiao-bom:requirements-check` and the `scripts:test` regression test). The structure of
  package stories themselves (AC numbering, statuses, dependencies) is not gated yet; only their templates, links
  and the `capabilities` references from workbench stories are.
- No branch protection or ruleset on `main` yet: `gate` and `pr-title` are not required checks, so a red PR can still
  be merged (maintainer to-do, see above).
- Scripts copied from aiao-io/rxdb no longer follow upstream; fixes there have to be ported by hand. From the split
  (rxdb `3e75ddd35`): `scripts/e2e-static-server.mjs`, `scripts/audit/requirements-consistency.mjs` (both with their
  specs; the link check there now also skips protocol-relative `//` links), `scripts/audit/link-release-peers.mjs`, `scripts/audit/bom-bundle.mjs`. From rxdb main `bc30421`:
  `scripts/commit-lint.mjs` (CI modes only, Nx-compatible subject, `Revert "…"` as the only prefix exception) with
  `scripts/commit-convention.mjs` (trimmed from `commitizen.mjs`), `scripts/audit/workflow-action-pins.mjs` (YAML
  parser, docker digests), `scripts/audit/workspace-patches.mjs`, `scripts/audit/lib/package-discovery.mjs`
  (`scanPackages` only), `scripts/audit/api-surface.mjs` and `scripts/audit/subpath-inventory.mjs` (subpaths via
  `tsconfig.base.json` paths, no SC-014 naming rules), all with their specs. `scripts/audit/ci-gate.mjs` is new here.
- API surface limits: a type that is not exported but appears in a public signature is recorded by name only, so
  a change to its shape is not caught. The Vue `.vue` components are typed by the `*.vue` shim, so their props
  show up as `any`; `useBomView` and the shared types are checked, the components' props rely on review.
- `examples/rxdb-dev-demos/` is an archive: not part of the workspace, CI or the format check.
