<!-- Thanks for contributing to Aiao BOM. Fill in the sections below so reviewers can understand the change quickly. -->

## Summary

<!-- What changed and which problem does it solve? -->

## Related stories or issues

<!-- Link GitHub issues and requirement stories: package stories in requirements/ (US-5XX, PKG-US-XXX),
     workbench stories in apps/aiao-bom/requirements/ (BOM-US-XXX). Use `Refs: <ID>`, not `Closes`. -->

## Change type

- [ ] 🐛 Bug fix
- [ ] ✨ New feature
- [ ] 💥 Breaking change
- [ ] 📖 Documentation
- [ ] 🧹 Refactor / build / CI

## Checklist

- [ ] The PR title and every commit follow `type(scope): subject` with exactly one space after the colon (types and scopes in `scripts/commit-convention.mjs`, checked by the `pr-title` workflow); they decide how `nx release` bumps the four packages, and the `pr-title` workflow checks every commit and the squash commit against nx's own computation (a `feat` / breaking change on package files needs the scope of a package it changes; a commit without package files must not bump them).
- [ ] I followed TDD and added a failing test before the implementation.
- [ ] TypeScript strict checks pass and ESLint reports zero warnings (`pnpm nx run-many -t lint typecheck`).
- [ ] New or changed behavior has tests (`pnpm nx run-many -t test`); package changes keep `benchmarks:audit-bom-bundle` within budget.
- [ ] New public exports of `@aiao/rxdb-plugin-bom*` have TSDoc; `pnpm nx run scripts:api-surface` passes (any public API change — export added, removed, kind or signature changed — regenerates `requirements/api-baseline/` with `node scripts/audit/api-surface.mjs --update` and is assessed for breakage; breaking changes need a `!` title and a migration note).
- [ ] Binding changes are symmetric across `rxdb-plugin-bom-angular`, `-react` and `-vue`.
- [ ] Requirement changes pass `pnpm nx run aiao-bom:requirements-check`; workbench changes pass the relevant `aiao-bom-e2e` specs.

## Breaking change details

<!-- If this is a breaking change, describe the impact on package consumers and the migration path. -->
