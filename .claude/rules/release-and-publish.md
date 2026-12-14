---
paths: ["package.json", "CHANGELOG.md", ".github/workflows/**", "README.md"]
---
# Release and publish

npm provenance through GitHub Actions is required for n8n verification (since 2026-05-01).

- Never run `npm publish`, `npm version` or `n8n-node release --publish` locally. A local publish has no provenance, and `prepublishOnly` blocks it anyway.
- Flow (2026-12-05, Chowderr runs no commands): a release is a PR that sets the new `version` in package.json and adds its CHANGELOG.md entry. When Chowderr approves and it merges, `.github/workflows/publish.yml` sees the version is not on npm, builds, lints, tests and runs `npm stage publish` (Trusted Publishing, stage-only, as chosen for FluentCommunity on 2026-12-05), then pushes the git tag. The version goes live when Chowderr approves it with 2FA on npmjs.com (account settings, Staged Packages); Claude opens that page for him in Chrome. Pushes to main that keep a published version do nothing. Nobody pushes to main directly.
- `publish.yml` keeps `permissions: { id-token: write, contents: read }` and runs `npm test` before publishing. `ci.yml` runs lint, build and test.
- Package: `n8n-nodes-fluentcrm` on npm in the `otaku-solutions` org (maintainer account `chowderr`). npm auth uses Trusted Publishing for GitHub repo `otaku-solutions/n8n-nodes-fluentcrm`, workflow `publish.yml`. The first publish (0.1.1, 2026-12-05) used a one-time NPM_TOKEN secret; a new package also needs `publishConfig.access: public`.
- Release in batches, not one per fix. CHANGELOG.md is edited in the release PR only.
- Before the n8n Creator Portal submission (https://creators.n8n.io/nodes): the repo is public and its URL matches npm `repository`; npm author matches; MIT; README covers operations, credential setup, minimum n8n version and examples; English only; no runtime dependencies; lint and `scan-community-package` are clean.
