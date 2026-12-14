# n8n Community Node Standards: Research for the `n8n-nodes-fluentcrm` and `n8n-nodes-clio` CLAUDE.md and rules

Researched 2026-10-08. Sources: the n8n docs (fetched live), the installed toolchain source in `n8n-nodes-fluentcrm/node_modules`, the npm registry, and Chowderr's existing node repos. Neither target repo was edited. The only command run in them was `n8n-node lint` without `--fix`, which is read-only.

---

## 0. Key findings

1. **Toolchain versions.** `@n8n/node-cli` **0.51.3** is installed and is also the latest on npm (published 2026-10-06). It bundles `@n8n/eslint-plugin-community-nodes` **0.35.0** and `eslint-plugin-n8n-nodes-base` **^1.16.7** (1.16.7 is installed). The latest n8n is 2.42.5. Both scaffolds lint clean today.
2. **`"n8n": { "strict": true }` locks `eslint.config.mjs`.** `n8n-node lint` compares the file to the template, ignoring whitespace. Any edit fails lint with "Strict mode violation", and that includes the `ignores: ["test/**"]` trick used in sophon-n8n. Never edit `eslint.config.mjs`.
3. **The `"overrides"` field in package.json is now a lint error** (`@n8n/community-nodes/no-overrides-field`). The old ESLint 10 fix (`"overrides": { "eslint": "9.39.1" }`) is no longer allowed. The ESLint 10 crash itself still applies, so the fix is to pin the `eslint` devDependency to 9.x.
4. **Test files no longer need excluding.** `no-restricted-imports` in 0.35.0 allows any module listed in `devDependencies`, so `import { vi } from 'vitest'` passes. Tests are still linted by the full rule set, so `any` and restricted globals such as `setTimeout` and `process` still fail in tests.
5. **Publishing.** Since 2026-05-01, verified nodes must be published from GitHub Actions with npm provenance. Run locally, `n8n-node release` bumps the version, writes the changelog, commits, tags, pushes and creates the GitHub release, but **does not publish**. The tag triggers `publish.yml`, which runs `npm run release` again. In CI, the CLI detects `GITHUB_ACTIONS` and runs lint, build, and `npm publish` with `NPM_CONFIG_PROVENANCE=true`.
6. **`n8n-node release` runs release-it with `--git.requireBranch=main` and pushes a commit to main.** This conflicts with the global rule "never push to main". The rules below need an explicit exception for it (decision D1).
7. **`IHttpRequestOptions` has no `redirect` field.** Confirmed in n8n-workflow 2.42.2. Use `disableFollowRedirect` or `maxRedirects`, plus `returnFullResponse` and `ignoreHttpStatusErrors` to read a 3xx `Location` header.
8. **`@types/node` is still not a direct dependency.** It reaches the tree only as v18.19.130, through a deep chain: `@n8n/node-cli` → `@n8n/ai-node-sdk` → langchain → browserbase. Add it explicitly if any code needs Node types.

---

## 1. n8n official docs: current standards

The docs moved from `/integrations/creating-nodes/...` to `/connect/create-nodes/...`. The old URLs redirect. Each page has a `.md` twin, for example `https://docs.n8n.io/connect/create-nodes/build-your-node/using-the-n8n-node-tool.md`, and the full index is at https://docs.n8n.io/llms.txt.

### 1.1 Build style: declarative vs programmatic
Source: https://docs.n8n.io/connect/create-nodes/plan-your-node/choose-a-node-building-style
- **Declarative is the default.** Use it for any REST API. Requests are described in `routing` (with `routing.send.preSend` and `routing.output.postReceive`), and there is no `execute()`.
- **Use programmatic only for:** trigger nodes, non-REST APIs (GraphQL, external dependencies), transforms of incoming items beyond what routing can do, or nodes that need feature-based versioning (`this.isNodeFeatureEnabled()`).
- **Triggers must be programmatic.** One package can mix a declarative action node with a programmatic trigger node, and a verified package can do the same.
- **Item linking.** Programmatic nodes, including triggers, must set `pairedItem` on every item they return (lint rule `missing-paired-item`). Declarative nodes get it automatically. Source: https://docs.n8n.io/connect/create-nodes/build-your-node/reference/paired-items

### 1.2 File structure
Source: https://docs.n8n.io/connect/create-nodes/build-your-node/reference/node-file-structure
- `nodes/<Name>/<Name>.node.ts` is the base file. Next to it goes the codex file `<Name>.node.json`. Its `categories` must come from this fixed list (lint rule `valid-node-categories`): Data & Storage, Finance & Accounting, Marketing & Content, Productivity, Miscellaneous, Sales, Development, Analytics, Communication, Utility.
- Credentials go in `credentials/<Name>.credentials.ts`.
- Split complex nodes into modules. The scaffold uses `resources/<resource>/index.ts` plus one file per operation. n8n's own large nodes use `actions/<resource>/<op>.operation.ts`, `methods/` and `transport/`.
- Register every node and credential in `package.json` under `n8n.nodes` and `n8n.credentials`, using `dist/` paths (lint rules `node-registration-complete` and `n8n-object-validation`).

### 1.3 Versioning
Source: https://docs.n8n.io/connect/create-nodes/build-your-node/reference/versioning
- **Light versioning** (`version: [1, 1.1]` plus `@version` in `displayOptions`) works for every node style.
- **Feature-based versioning** (a `features` map, `@feature` in `displayOptions`, and `this.isNodeFeatureEnabled()` in code) is new.
- **Full versioning** (`VersionedNodeType`) works for programmatic nodes only.
- Saved workflows keep the node version they were built with. New workflows get the latest version.

### 1.4 Credentials
Source: https://docs.n8n.io/connect/create-nodes/build-your-node/reference/credentials-files and the UX guidelines
- Use `authenticate` of type `generic`, which can inject `headers`, `qs`, `body` or `auth`, or write a custom `authenticate` function. Define a `test` request.
- Lint rules now enforce:
  - `credential-test-required` (error). Gamma's "no test endpoint" approach would fail today.
  - `credential-password-field`: sensitive-sounding field names must set `password: true`.
  - `cred-class-field-icon-missing`: credentials need an `icon`.
  - `cred-class-oauth2-naming`: an OAuth2 class needs `OAuth2` in its class name, `name` and `displayName`. The Clio scaffold already follows this with `ClioOAuth2Api`.
  - `credential-documentation-url`: must be a valid URL or a slug.
  - `no-credential-reuse`: a node may only use credentials from its own package.
- UX guideline: "Always include the OAuth credential if available." API keys are always password fields.

### 1.5 AI tool support (`usableAsTool`)
- `node-usable-as-tool` is an **error**. Action nodes must declare `usableAsTool`; the autofix sets it to `true`. Trigger nodes must **not** set it. AI-only nodes (no inputs, a non-main output) must not set it either. Source: the rule file at `node_modules/@n8n/node-cli/node_modules/@n8n/eslint-plugin-community-nodes/dist/rules/node-usable-as-tool.js`.
- `.agents/nodes.md` adds: set it to false, or omit it, when the node works mostly with binary data.
- UX guideline for AI tool nodes: when an endpoint returns more than 10 fields, offer an **Output** option with three modes: Simplified, Raw, and Selected fields (Selected fields always includes the ID). https://docs.n8n.io/connect/create-nodes/build-your-node/reference/ux-guidelines

### 1.6 Trigger and webhook nodes
- There are three kinds: webhook, polling, and other. Source: https://docs.n8n.io/connect/create-nodes/plan-your-node/choose-a-node-type
- Lint rules:
  - `webhook-lifecycle-complete` (error): webhook triggers must implement `webhookMethods.default.checkExists`, `create` and `delete`.
  - `no-silent-error-swallowing` (error): those lifecycle methods must not swallow errors in a `catch`.
  - `trigger-node-conventions` (error): a class named `*Trigger` must label itself consistently as a trigger.
  - `no-restricted-globals`: `setTimeout`, `setInterval`, `process` and similar globals are banned. Use `sleep` or `sleepWithAbort` from `n8n-workflow`.
- Verification allows one trigger node for the same service alongside the main node. https://docs.n8n.io/connect/create-nodes/build-your-node/reference/verification-guidelines

### 1.7 UX guidelines (must-pass for verification)
Source: https://docs.n8n.io/connect/create-nodes/build-your-node/reference/ux-guidelines
- **Operations.** Aim for full CRUD per resource: Create, Create or Update, Delete, Get, Get Many, Update.
- **Resource Locator.** Use it wherever the user picks one item, and default it to `From list`.
- **Delete output.** Return `{ "deleted": true }`.
- **Simplify.** Add a "Simplify" boolean when a response has more than 10 fields. The description must read exactly "Whether to return a simplified version of the response instead of the raw data". Keep at most 10 fields, most used first, flattened.
- **Get Many** has "Return All" plus "Limit" (`.agents/nodes.md`). Put sorting in its own collection below "Options".
- **Case.**
  - Title Case: node name, parameter display names, dropdown titles.
  - Sentence case: action names, descriptions, hints.
- **Operation naming.**
  - `name` omits the resource (e.g. "Delete").
  - `action` is sentence case, names the resource and has no articles (e.g. "Delete contact").
  - `description` uses different words from `name`.
- **Copy.**
  - Use the service's UI terms, not its API terms. Avoid jargon ("field", not "key").
  - Placeholders start with `e.g.`.
  - Boolean descriptions start with "Whether".
  - Refer to parameter names in single quotes.
- **Errors.** The message says what happened and names the parameter's displayName, adding `[item X]`. The description says how to fix it. Avoid the words "error", "problem", "failure" and "mistake".

### 1.8 Code standards
Source: https://docs.n8n.io/connect/create-nodes/build-your-node/reference/code-standards
- Use TypeScript, and prefer declarative.
- Reuse internal parameter names across operations (for example, one `contactId` shown by `displayOptions`) so values survive when the user switches operation.
- Never mutate `getInputData()`.
- Make HTTP calls only through `this.helpers.httpRequest` or `httpRequestWithAuthentication`. No vendor SDKs.
- Lint rule `no-http-request-with-manual-auth` forbids `httpRequest` inside any function that calls `getCredentials()`.
- Wrap caught errors in `NodeApiError` or `NodeOperationError` (`require-node-api-error`).
- HTTP helper options: https://docs.n8n.io/connect/create-nodes/build-your-node/reference/http-request-helpers

### 1.9 Verification and Cloud availability
Sources: https://docs.n8n.io/connect/create-nodes/build-your-node/reference/verification-guidelines and https://docs.n8n.io/connect/create-nodes/deploy-your-node/submit-community-nodes
- **What can be verified:** one third-party service per package. No logic or flow-control nodes, and nothing that duplicates an existing node.
- **Package rules:**
  - **No runtime dependencies** (`no-runtime-dependencies`). `peerDependencies` may hold only `n8n-workflow: "*"`, plus `@n8n/ai-node-sdk` if needed.
  - No lifecycle scripts such as `prepare` or `postinstall`.
  - No `overrides`.
- **Code rules:** no environment variable or filesystem access, and no `eval`, `Function` or `child_process`.
- **Language:** English only, including the UI, errors and README.
- **Licence:** MIT.
- **Repository:** public, and its URL must match the npm `repository`. The npm author must match the repo owner.
- **README:** must include usage examples and auth details.
- **Checks:** must pass `npx @n8n/scan-community-package <pkg>`.
- **Provenance:** publish from GitHub Actions with provenance. Local publishes are rejected for verification from 2026-05-01.
- **Submission** is through the Creator Portal: https://creators.n8n.io/nodes. n8n may reject nodes that compete with its paid or enterprise features.
- **Who can install what:** unverified packages install on self-hosted n8n only. Verified packages appear in the nodes panel on every deployment, including Cloud.

### 1.10 `n8n-node` CLI (0.51.3, read from the installed source)
Source: https://docs.n8n.io/connect/create-nodes/build-your-node/using-the-n8n-node-tool

| Command | What it actually does |
|---|---|
| `new` | Scaffolds a project. Templates: `declarative/github-issues`, `declarative/custom`, `programmatic/example`, plus AI templates (`programmatic/ai/model-ai-custom` and memory). `npm create @n8n/node@latest` does the same. |
| `build` | Runs `tsc` and copies static assets (SVG/PNG) into `dist/`. |
| `dev` | Symlinks the package into `~/.n8n-node-cli/.n8n/custom`, runs `tsc --watch`, and starts **`npx n8n@latest`** with `N8N_DEV_RELOAD=true` and `N8N_USER_FOLDER=~/.n8n-node-cli`. `--external-n8n` skips starting n8n; your own instance then needs `N8N_DEV_RELOAD=true`. `--custom-user-folder <dir>` changes the data folder. The docs say that from n8n 3.0, `dev` runs n8n in a container (Docker or Podman required). Today n8n latest is 2.42.5 and `dev` still uses `npx`. **Restart `dev` after changing a node's `description`**, because a hot reload does not pick it up. |
| `lint [--fix]` | Runs ESLint with the CLI config. In strict mode it first checks that `eslint.config.mjs` matches the template exactly. If cloud-only rules fail (`no-restricted-imports` or `no-restricted-globals`), it suggests `cloud-support disable`. Do not take that suggestion. |
| `cloud-support [enable\|disable]` | Toggles strict mode and switches between `config` and `configWithoutCloudSupport`. **Keep it enabled.** |
| `release [--publish] [--init-workflow]` | **Locally:** runs release-it with `--git.requireBranch=main`, a clean tree, an upstream, and new commits. It runs lint and build, bumps the version, writes the changelog with auto-changelog, then commits, tags (`x.y.z`, no `v` prefix), pushes and creates the GitHub release. It **does not publish** unless `--publish` is passed, which gives no provenance, so never pass it. **In CI (`GITHUB_ACTIONS` set):** runs lint, build, then `npm publish` with `NPM_CONFIG_PROVENANCE=true`. `--init-workflow` adds `publish.yml` to an older repo. |
| `prerelease` (hidden) | Bound to `prepublishOnly`. Exits 1 unless `RELEASE_MODE` is set, so a bare `npm publish` always fails. This is why sophon-n8n's `npm publish --provenance` pattern cannot be copied into these repos. |

### 1.11 The scaffold's `.github/workflows/publish.yml`
- **Trigger:** a push of any tag matching `*.*.*`.
- **Permissions:** `id-token: write`, `contents: read`.
- **Steps:** Node `lts/*`, then `npm ci`, then `npm run release`.
- **Auth, option A (recommended):** npm Trusted Publishing through OIDC, with no secret. Configure it at npmjs.com under package settings, Trusted Publishers, GitHub Actions. Set the owner to `otaku-solutions`, the repo, and the workflow file name `publish.yml` (the filename, not the workflow's `name:`).
- **Auth, option B:** an `NPM_TOKEN` secret holding a granular token, written to `.npmrc` by the workflow.
- **Gaps to note:**
  - (a) Neither workflow runs tests. Add an `npm test` step before `npm run release` in publish.yml, and after build in ci.yml, once vitest is added.
  - (b) Trusted Publishing needs npm CLI 11.5.1 or later. Node `lts/*`, currently 24, ships with npm 11, so this is fine.
  - (c) Trusted Publishing is set per package on npmjs.com, and a package that has never been published has no settings page yet. The first version has to go out through option B with a token, or the npm `trust` CLI if it is available. **Verify this with the npm docs before the first release.**
  - (d) Clio is scoped (`@chowderr/n8n-nodes-clio`). A first publish of a scoped package needs `--access public`, or `"publishConfig": {"access": "public"}` in package.json. Without it, npm treats the package as private and fails. Check that `publishConfig` does not trip a strict lint rule (no rule in 0.35.0 bans it).

---

## 2. Guidance n8n generated in the repos (do not duplicate)

`CLAUDE.md` is one line: `@AGENTS.md`. `AGENTS.md` and `.agents/*` are **byte-identical across fluentcrm and clio** (checked with `diff`).

| File | What it covers |
|---|---|
| `AGENTS.md` | What a community node is. "Examples are illustrative; replace Wordpress/Example names." The `nodes/` and `credentials/` layout and the `package.json` `n8n` block. Use the CLI, fix every lint and type warning, use proper types, update CHANGELOG.md when bumping. A table of which `.agents/*` file to read for which area. Links to the n8n docs. |
| `.agents/workflow.md` | A six-step loop: clarify, choose style, **plan before coding**, implement, quality checks (build, lint, UX guidelines, password fields and no logged or hardcoded secrets, user runs it manually), iterate. A summary of the CLI commands (dev, build, lint, cloud-support, release). |
| `.agents/nodes.md` | Node description anatomy, `usableAsTool` (true unless binary-heavy), the Resource then Operation pattern with `name`, `value`, `description` and `action`, Additional Fields collection, icon paths and light/dark variants, unwrapping list responses into items, Simplify toggle, Return All plus Limit, `required`, camelCase names. |
| `.agents/nodes-declarative.md` | `requestDefaults`, `routing.request` and `send`, `postReceive` (`setKeyValue`, `sort`, custom functions), `preSend`. Prefer the built-in declarative transforms. Light versioning only. |
| `.agents/nodes-programmatic.md` | The standard `execute` loop with `continueOnFail`, `pairedItem`, and `NodeApiError` vs `NodeOperationError`. Explain why declarative won't work before choosing programmatic. |
| `.agents/properties.md` | Expressions (`$value`, `$parameter`, `$credentials`), `displayOptions` show/hide, `_cnd`, `@version`, `loadOptionsMethod`, `resourceLocator` with `listSearch`, `resourceMapper` (only when needed). |
| `.agents/credentials.md` | Credential anatomy, `authenticate` (generic or a custom function), `test`, OAuth2 through `extends = ['oAuth2Api']` with a hidden `scope`. |
| `.agents/versioning.md` | Light vs full versioning. Never use full versioning for v1 or for declarative nodes. |

**What the generated guidance does not cover**, and so belongs in our files:
- vendor-docs-first ground truth;
- testing (it only says "build, lint, user runs it");
- strict-mode, `overrides` and ESLint pinning traps;
- the CI provenance release mechanics and the main-branch conflict;
- branching and beads;
- secrets via Infisical for live tests;
- Windows `dev` specifics;
- placeholders left by the scaffold;
- triggers and webhooks;
- the extra UX rules (Output modes, `deleted:true`, error copy).

**Scaffold placeholders still present** (worth a rule or a bead):
- `documentationUrl = 'https://github.com/org/-fluentcrm?...'` and the same in clio.
- The README is the template.
- The example `company` and `user` resources are still in place.
- The FluentCRM credential test still points at `https://example.com/...`.
- The Clio OAuth URLs are `api.example.com`.
- The `no-template-placeholders` rule only scans package.json, so these pass lint.

---

## 3. Chowderr's existing node repos

| Repo | State | Carry over | Outdated |
|---|---|---|---|
| **n8n-nodes-gamma** (`CLAUDE.md` ~10 KB, `.claude/settings.local.json` only) | node-cli ^0.17.0, programmatic, no tests, no CI publish | "API compliance is critical": parameter names, enums, defaults and error codes match the vendor docs exactly. An error-code-per-operation table. Pitfalls list. Descriptions include "Example:" when the vendor docs give one. | `N8N_CUSTOM_EXTENSIONS=... n8n start` workflow and a wrong path (`code\gamma\n8n-nodes-gamma`); `n8n-node dev` replaces it. "Enter npm OTP" and a local publish; CI provenance replaces both. "No credential test", now a lint error. Hand-written lint rules from the old `n8n-nodes-base` plugin era; the CLI enforces them now. Explaining build internals. At 10 KB it is too long. |
| **n8n-nodes-ncat** (`CLAUDE.md` 4.9 KB, a generic starter description) | node-cli `*`, CI on Node 22, `release-it.git.requireBranch: master` | Little: it is the starter's own walkthrough. | Says `npm publish` after build. Describes the starter's GitHub example nodes. Branch `master`. |
| **sophon-n8n** (`CLAUDE.md` 8.4 KB, plus `BUILD-SPEC.md`) | node-cli ^0.17.0, vitest 4, `@types/node`, `overrides.eslint=9.39.1`, ignores test files in eslint.config, CI build/lint/test, publish on a GitHub Release via `npm publish --provenance` with `NPM_TOKEN` | **The best model.** A "read BUILD-SPEC.md first" contract. An "API facts (ground truth)" section with verified quirks such as the `/readyz` 403 and idempotency keys scoped per route. Pointers to the reference SDK and a local docs snapshot. Vitest `makeExecuteCtx` helper that mocks `httpRequestWithAuthentication` (`test/helpers.ts`). CI runs build, lint and test. Notes that verified nodes require provenance. | The `overrides` field (now a lint error). Ignores in `eslint.config.mjs` (breaks strict mode). `npm publish --provenance` (blocked by `prerelease` in new scaffolds). Node 20.15 pin. `N8N_CUSTOM_EXTENSIONS` local run. No `strict: true`, so not eligible for Cloud as set up. |

`.claude/settings.local.json` in all three is an ad-hoc pile of permission allow-lists, including `npm link`, `rm:*`, `taskkill`, `tar` and `cmd //c`. Don't carry it over. If anything, put a small committed `.claude/settings.json` in the new repos (see 6.3).

Vault context:
- `Inbox/Build an n8n node for FluentCRM.md` says to give the repo its own Samskara factory, and points to `[[FluentCRM Developer Reference]]` at `2. Areas/Infrastructure/VPS/FluentCRM/FluentCRM Developer Reference.md`.
- `Inbox/Build an n8n node for Clio.md` says "Clio API, auth, rate limits not yet researched; check vendor docs before writing code".
- The MEMORY index has `reference_fluentcrm_custom_fields_not_numeric` and `reference_fluentcrm_mcp_coverage`. Both are relevant FluentCRM API traps to cite from the fluentcrm CLAUDE.md.

---

## 4. Gotcha verification against `@n8n/node-cli` 0.51.3

| Gotcha | Still applies? | Evidence | Current rule |
|---|---|---|---|
| ESLint 10 crashes `eslint-plugin-n8n-nodes-base` (`context.getFilename`) | **Yes** | The installed plugin 1.16.7 calls `context.getFilename()` in 40 files, and ESLint 10 removed that method. node-cli 0.51.3 still depends on `^1.16.7`. Plugin 2.0.0 (2026-08-09) uses `context.filename` and declares a peer of `eslint >=8.40`, but node-cli does not use it yet. eslint latest is 10.12.0. | Keep the `eslint` devDependency pinned to an exact 9.x (the scaffold has `9.32.0`; the upstream starter has `9.39.4`). Never `npm i -D eslint@latest`. Revisit when node-cli moves to plugin 2.x. |
| Fix with `"overrides": {"eslint": "9.39.1"}` | **Replaced: now a lint error** | `@n8n/community-nodes/no-overrides-field: 'error'` in both recommended configs. | Don't use `overrides`. Pin the devDependency directly. |
| `@types/node` is not transitive | **Mostly yes** | Present only as v18.19.130 through `@n8n/ai-node-sdk`'s langchain/browserbase chain, which is an accident. | Add `@types/node` as an explicit devDependency (^22, matching n8n's Node runtime) if any source or test uses `Buffer` or `node:` types. Restricted globals (`process`, timers, `__dirname`) stay banned in nodes either way. |
| Exclude test files from the n8n Cloud lint rule | **No longer needed, and the old fix now breaks strict mode** | `no-restricted-imports` allows `devDependencies` (comment in the 0.35.0 source). Editing `eslint.config.mjs` fails the strict-mode check. | Keep tests in top-level `test/`. Write them lint-clean: no `any` (use `unknown`, typed `Partial<IExecuteFunctions>` casts, or `vi.fn<...>()`), and no `setTimeout` or `process`. `no-dead-files` only flags files named exactly `test.ts` or `test.js` in `nodes/` or `credentials/`. |
| `IHttpRequestOptions` has no `redirect` field | **Yes** | The n8n-workflow 2.42.2 `interfaces.d.ts` has `disableFollowRedirect?`, `maxRedirects?`, `sendCredentialsOnCrossOriginRedirect?` and `allowedDomains?`, but no `redirect`. | To capture a 302 `Location`, use `disableFollowRedirect: true, returnFullResponse: true, ignoreHttpStatusErrors: true` and read `headers.location`. |
| (new) Tests under `nodes/` ship in the package | Yes | `tsconfig.include` is `credentials/**`, `nodes/**` and `package.json`, so `nodes/**/*.test.ts` would compile into `dist/`. | Never put tests in `nodes/`. Use `test/`. |
| (new) `prepublishOnly: n8n-node prerelease` blocks raw `npm publish` | Yes | `prerelease.js` exits 1 unless `RELEASE_MODE` is set. | Publish only through the CI path that runs `npm run release`. |
| (new) Windows `n8n-node dev` | Note | Runs `npx -y --prefer-online n8n@latest`; the first run is slow. Links into `~/.n8n-node-cli`. | Run it in its own terminal (per the dev-servers memory). Use `--external-n8n` when testing against an existing instance. |

---

## 5. Testing approach

The n8n docs only cover manual testing (`npm run dev`) and lint: https://docs.n8n.io/connect/create-nodes/test-your-node. Automated testing is our own layer. Recommended stack: **vitest 5** (latest 5.0.3; node-cli itself uses 5.0.1), with test files in `test/` and `vitest.config.ts` at the root.

1. **Description and routing tests.** These are the main tests for declarative nodes. Import the node class and walk `description.properties`. For each operation, assert:
   - `routing.request.method` and `url` match the vendor docs;
   - each field's `routing.send` (`type: body|query`, `property`) uses the vendor's exact field name;
   - required fields carry `required: true`;
   - a Get Many operation has Return All plus Limit and pagination (`routing.operations.pagination`);
   - Delete returns `{deleted:true}` (through a `postReceive` `set`).

   A table-driven test against a spec map (operation to method, path and fields) taken from the vendor docs catches drift cheaply.
2. **Custom function tests.** Call `preSend`, `postReceive`, `listSearch` and `loadOptions` functions directly with a hand-built `this` (a partial `IExecuteSingleFunctions` or `ILoadOptionsFunctions`) whose `helpers.httpRequestWithAuthentication` is a `vi.fn`. Assert the request options it builds and the items it returns. Sophon's `test/helpers.ts` (`makeExecuteCtx`) is the pattern; port it without `any`.
3. **Programmatic and trigger nodes.** Same mocked-context approach for `execute()`, `webhook()` and `webhookMethods.*`. Cover `continueOnFail`, `pairedItem`, `NodeApiError` wrapping, and signature verification over the raw body.
4. **nock and msw: generally skip them.** Node code never calls `fetch` or axios directly. It calls `this.helpers.*`, which we mock, so an HTTP interceptor adds nothing unless real n8n-core helpers are wired in. Running declarative routing through n8n-core's `RoutingNode` as a devDependency (`n8n-core` 2.16.1 is on npm) is possible but heavy and fragile; don't do it. If a wire-level contract test is ever needed, use **nock 15** around a small harness. Keep it optional.
5. **Live check.** `npm run dev`, then build a workflow in the local n8n against a real sandbox account, running each operation once. Credentials come from Infisical (`infisical run --path=/<project> --silent -- ...`) and are pasted into the n8n credential UI, never into code. A sophon-style `test/live-verify.mjs` that calls the vendor API directly (Node script, run under `infisical run`) is optional for checking response shapes. It must not run in CI and must use capped or sandbox keys.
6. **Package check before submission:** `npx @n8n/scan-community-package <name>` (the verification-guidelines requirement).

`package.json` additions: `"test": "vitest run"`, `"test:watch": "vitest"`, and devDependencies `vitest` and `@types/node`. **Do not add any `dependencies`.**

---

## 6. Deliverable A: recommended CLAUDE.md outline (target under 4.5 KB)

The generated `CLAUDE.md` is just `@AGENTS.md`. **Keep that import as the first line** so the n8n guidance still loads, then add our sections below it. Don't edit `AGENTS.md` or `.agents/`; regenerating the scaffold would overwrite them, and they are n8n's to maintain.

```markdown
@AGENTS.md

# n8n-nodes-<service> — project rules

## What this is
- n8n community node for <Service> (<one line>). Package `<npm name>`, repo otaku-solutions/<repo>, MIT.
- Target: **verified community node** (installable on n8n Cloud). Every choice must keep `n8n.strict: true` passing.
- Style: declarative action node (`nodes/<Name>`); any trigger is a separate programmatic node in the same package.

## Read first
- `AGENTS.md` + `.agents/*.md` — n8n's own node/credential/property/versioning guidance (table in AGENTS.md says which file for which area). Not duplicated here.
- `.claude/rules/*.md` — our rules: vendor docs, node UX, credentials and secrets, testing, release, branching.
- `BUILD-SPEC.md` (once written) — the contract: every resource/operation → method, path, fields, enums, errors.

## Vendor ground truth
- API docs: <url> (auth: <scheme>; base URL: <url>; rate limits: <x>; pagination: <scheme>).
- Verified quirks (add as discovered, with date + how verified):
  - …
- Vault: <link to vendor reference note> (fluentcrm: `2. Areas/Infrastructure/VPS/FluentCRM/FluentCRM Developer Reference.md`, custom-fields-never-numeric, MCP coverage memories).

## Commands
npm run dev | build | lint | lint:fix | test | release   (all via n8n-node; never call tsc/eslint/npm publish directly)

## Status
- Done / in progress / next — or "see `bd ready`".
```

Per-repo notes:
- **fluentcrm.** Auth is WordPress Application Password through Basic auth against `<site>/wp-json/fluent-crm/v2`. The credential needs a site URL field, so `requestDefaults.baseURL` and the credential test use `={{$credentials.url}}`. The scaffold test URL `example.com` must be replaced.
- **clio.** OAuth2 only. Clio has regional hosts (US `app.clio.com`, EU, CA, AU). Model that as a credential option driving the auth URL, token URL and base URL. **Verify the hosts against the Clio developer docs; this research did not check them.** The scope is not a hidden default the user can't change, so check what Clio expects.

---

## 7. Deliverable B: recommended `.claude/rules/*.md` files

Project rules in `.claude/rules/` load with the project. Use `paths:` frontmatter so each file loads only when relevant. The contents below are ready to paste. `<service>` and `<docs url>` are per-repo.

### 7.1 `.claude/rules/vendor-docs-first.md`
```markdown
---
paths: ["nodes/**", "credentials/**", "test/**", "BUILD-SPEC.md"]
---
# Vendor docs are the source of truth
- Before adding or changing an operation, open the vendor's API reference for that exact endpoint (<docs url>). Record method, path, required/optional fields, enum values, pagination, and documented error codes in BUILD-SPEC.md first; code follows the spec.
- Parameter `name`s are camelCase in n8n, but `routing.send.property` / body keys use the vendor's exact field names. Enum option `value`s are the vendor's exact strings. Defaults match the vendor default.
- Never infer an endpoint or field from another product, an SDK's naming, or memory. If the docs are ambiguous, check the live API with a sandbox key (via Infisical) and write the verified behaviour into CLAUDE.md "Verified quirks" with the date.
- Never add a vendor SDK; the package must have zero runtime `dependencies`. Use `this.helpers.httpRequestWithAuthentication` or declarative routing.
- UX copy uses the vendor's **UI** terms, not API terms (e.g. "Tag", not "taxonomy term").
```

### 7.2 `.claude/rules/node-ux.md`
```markdown
---
paths: ["nodes/**"]
---
# Node UX (n8n verification bar — https://docs.n8n.io/connect/create-nodes/build-your-node/reference/ux-guidelines)
Complements .agents/nodes.md; only additions here.
- Per resource aim for CRUD: Create, Create or Update, Delete, Get, Get Many, Update.
- Operation `name` Title Case without the resource ("Delete"); `action` sentence case with the resource, no articles ("Delete contact"); `description` sentence case, reworded ("Permanently remove a contact").
- Display names/dropdown titles Title Case; descriptions/hints/tooltips sentence case ending with a period. Booleans start "Whether". Placeholders start "e.g.". Refer to parameters in 'single quotes'. No emoji in options.
- Single-item pickers use `resourceLocator`, default mode `list` (+ `listSearch` method), with an `id` mode (and `url` when the service has item URLs).
- Get Many: `returnAll` + `limit` (shown when returnAll=false), pagination handled; return one item per record (unwrap `data` arrays).
- Responses with >10 fields: `simplify` boolean ("Whether to return a simplified version of the response instead of the raw data"), ≤10 most-used fields, flattened.
- Delete returns `{ "deleted": true }`.
- `usableAsTool: true` on action nodes; never on triggers.
- Errors: message = what happened + parameter displayName + `[item N]`; description = how to fix. No "error/problem/failure/mistake" wording. Use NodeApiError (API) / NodeOperationError (validation).
- Reuse one internal name per concept (e.g. `contactId`) across operations, shown via displayOptions.
- Icons: SVG preferred, light+dark variants, square canvas, referenced as `file:`; codex `<Name>.node.json` categories from n8n's fixed list.
- After changing `description`, restart `npm run dev` (hot reload doesn't pick it up).
```

### 7.3 `.claude/rules/credentials-and-secrets.md`
```markdown
---
paths: ["credentials/**", "nodes/**", "test/**", ".github/**"]
---
# Credentials & secrets
- Credential classes: `test` request required (hit a cheap authenticated endpoint, never a health probe); `documentationUrl` = the README credentials anchor (replace the scaffold's `github.com/org/-…` placeholder); `icon` set; sensitive fields `typeOptions.password: true`, non-sensitive fields not.
- OAuth2 classes contain `OAuth2` in class name, `name`, and `displayName`, `extends = ['oAuth2Api']`. If the service offers OAuth, ship it.
- Auth is injected only by the credential (`authenticate`) — never build auth headers in node code, never `httpRequest` in a function that calls `getCredentials()`.
- Node code must not read env vars or the filesystem (`process`, `fs`, `__dirname` are banned) — everything comes from parameters/credentials.
- No secrets in code, tests, fixtures, README, or commits. Fixtures use obviously fake values (`test-key-000`).
- Live testing: keys live in Infisical at `/<project>` in the team's Infisical project; run scripts with `infisical run --path=/<project> --silent -- <cmd>` and paste credentials only into the local n8n credential UI. Use sandbox/capped keys. Never print secret values.
- npm publishing auth = npm Trusted Publishing (OIDC) on the package; `NPM_TOKEN` repo secret only as fallback/bootstrap.
```

### 7.4 `.claude/rules/testing-and-lint-gate.md`
```markdown
---
paths: ["**/*.ts", "package.json", "eslint.config.mjs", "vitest.config.ts", ".github/**"]
---
# Gate: build + lint + test must pass before any commit is called done
Run: `npm run build && npm run lint && npm test`. Fix every warning; disabling a rule needs a written reason on that line.

## Toolchain traps (verified 2026-10-08, @n8n/node-cli 0.51.3)
- `package.json` has `"n8n": { "strict": true }`: **never edit `eslint.config.mjs`** (lint fails "Strict mode violation"). Never run `n8n-node cloud-support disable`, even if lint suggests it.
- **Never add an `"overrides"` field** (lint error `no-overrides-field`), any `dependencies`, or lifecycle scripts (`prepare`, `postinstall`, …).
- **Keep `eslint` pinned to an exact 9.x devDependency.** ESLint 10 crashes `eslint-plugin-n8n-nodes-base` 1.x (`context.getFilename` removed). Revisit only when @n8n/node-cli depends on eslint-plugin-n8n-nodes-base ≥2.
- `@types/node` is a direct devDependency; don't rely on the transitive copy.
- `IHttpRequestOptions` has no `redirect`; use `disableFollowRedirect` / `maxRedirects` (+ `returnFullResponse`, `ignoreHttpStatusErrors` to read a 3xx Location).
- Banned in node code: `setTimeout`/`setInterval`/`process`/`globalThis` (use `sleep` from n8n-workflow), `eval`, `child_process`.

## Tests
- vitest, tests only in top-level `test/` (anything under `nodes/` compiles into `dist/` and ships). No file named `test.ts` anywhere under nodes/ or credentials/.
- Tests are linted with the full rule set: no `any` (type mocks as `Partial<IExecuteFunctions>` etc.), no restricted globals.
- Declarative nodes: table-driven tests asserting each operation's `routing` (method, url, send.type/property, required) against the BUILD-SPEC map; unit-test every custom preSend/postReceive/listSearch/loadOptions function with a mocked `this` whose `helpers.httpRequestWithAuthentication` is `vi.fn`.
- Programmatic/trigger nodes: same mocked context; cover continueOnFail, pairedItem, NodeApiError wrapping, webhook lifecycle (checkExists/create/delete must not swallow errors), signature checks.
- No live network in `npm test`. Live checks = `npm run dev` + a sandbox account (see credentials-and-secrets.md).
- Before submission: `npx @n8n/scan-community-package <package-name>` passes.
- "Done" means verified behaviour in a running n8n (`npm run dev`, own terminal), not only green tests.
```

### 7.5 `.claude/rules/release-and-publish.md`
```markdown
---
paths: ["package.json", "CHANGELOG.md", ".github/workflows/**", "README.md"]
---
# Release & publish (npm provenance via GitHub Actions — required for verification since 2026-05-01)
- Never run `npm publish`, `npm version`, or `n8n-node release --publish` locally (no provenance → cannot be verified; `prepublishOnly` blocks raw publish anyway).
- Flow: PRs merged to main → on main, clean tree: `npm run release` (release-it: lint, build, bump, auto-changelog, commit, tag `x.y.z`, push, GitHub release; does NOT publish) → tag push triggers `.github/workflows/publish.yml` → CI runs `npm run release` → `npm publish` with `NPM_CONFIG_PROVENANCE=true`.
- `npm run release` commits and pushes to `main`. This is the only permitted direct push to main, and only when Chowderr explicitly says to release (see branching.md).
- publish.yml must keep `permissions: { id-token: write, contents: read }` and run `npm test` before `npm run release`. ci.yml runs lint, build, and test.
- npm auth: Trusted Publishing (owner `otaku-solutions`, repo, workflow file `publish.yml`). Fallback is an `NPM_TOKEN` granular token secret. Confirm how the first publish of a new package is authorised before the first release.
- Scoped package (clio, `@chowderr/...`): must publish public. Confirm the `@chowderr` npm scope exists and is owned by the publishing account.
- Release in batches, not one per fix. Never edit CHANGELOG.md by hand around a release; auto-changelog writes it.
- Verification checklist before Creator Portal submission (https://creators.n8n.io/nodes): public repo whose URL matches npm `repository`; npm author matches; MIT; README has operations, credentials setup, compatibility (min n8n version), usage examples; English only; no runtime deps; lint and scan-community-package clean; one service per package.
```

### 7.6 `.claude/rules/branching.md`
```markdown
# Branching & git
- Never commit directly to `main`. Branch per beads issue: `feat/<bd-id>-<slug>`, `fix/…`, `chore/…`. Open a PR only when Chowderr asks; Chowderr merges.
- Before merging: `gh pr checks` green (CI = lint + build + test). After a merge: `git pull` on main.
- The only exception is `npm run release` on main, on an explicit release instruction (release-and-publish.md).
- Never `--no-verify`. Never force-push to main.
- Work from beads: `bd list --status in_progress` → `bd ready`; no beads issue, no code.
- Never commit `dist/`, `node_modules/`, `.n8n-node-cli` data, `.env*`, or any credential export.
```

Optional: a small committed `.claude/settings.json` that allows `npm run *`, `npx n8n-node *`, `npx vitest *` and `gh pr checks *`. Don't copy the old `settings.local.json` files.

---

## 8. Decisions for Chowderr (recommendation in **bold**)

- **D1. Release pushes to main.** n8n's release command requires `main` and pushes the version-bump commit there. **Allow it as the one exception, triggered only by an explicit "release".** The alternative is to bump the version in a PR, then tag by hand on main. That avoids pushing to main but gives up release-it's changelog and GitHub release.
- **D2. Strict mode stays on.** Both packages target n8n Cloud verification. **Yes.** It is what makes the eslint-config and `overrides` rules binding.
- **D3. npm auth.** **Trusted Publishing**, with `NPM_TOKEN` only to bootstrap the first publish if npm requires the package to exist first.

---

## Sources
- https://docs.n8n.io/connect/create-nodes/build-your-node/using-the-n8n-node-tool
- https://docs.n8n.io/connect/create-nodes/deploy-your-node/submit-community-nodes
- https://docs.n8n.io/connect/create-nodes/build-your-node/reference/verification-guidelines
- https://docs.n8n.io/connect/create-nodes/build-your-node/reference/ux-guidelines
- https://docs.n8n.io/connect/create-nodes/build-your-node/reference/code-standards
- https://docs.n8n.io/connect/create-nodes/plan-your-node/choose-a-node-building-style
- https://docs.n8n.io/connect/create-nodes/plan-your-node/choose-a-node-type
- https://docs.n8n.io/connect/create-nodes/build-your-node/reference/node-file-structure (now "choose-node-file-structure")
- https://docs.n8n.io/connect/create-nodes/build-your-node/reference/versioning
- https://docs.n8n.io/connect/create-nodes/build-your-node/reference/credentials-files
- https://docs.n8n.io/connect/create-nodes/build-your-node/reference/http-request-helpers
- https://docs.n8n.io/connect/create-nodes/build-your-node/reference/paired-items
- https://docs.n8n.io/connect/create-nodes/build-your-node/reference/codex-files
- https://docs.n8n.io/connect/create-nodes/test-your-node (+ /run-your-node-locally, /node-linter, /troubleshooting)
- https://github.com/n8n-io/n8n-nodes-starter (publish.yml and package.json, fetched raw)
- https://github.com/n8n-io/n8n/tree/master/packages/%40n8n/eslint-plugin-community-nodes
- https://docs.npmjs.com/generating-provenance-statements
- Local source: `n8n-nodes-fluentcrm/node_modules/@n8n/node-cli/dist/commands/{release,prerelease,lint,dev/index}.js`, `dist/configs/eslint.js`, `node_modules/@n8n/node-cli/node_modules/@n8n/eslint-plugin-community-nodes/dist/{plugin.js,rules/*.js}`, `node_modules/n8n-workflow/dist/esm/interfaces.d.ts`
- npm registry (2026-10-08): @n8n/node-cli 0.51.3, n8n 2.42.5, eslint 10.12.0, eslint-plugin-n8n-nodes-base 2.0.0, vitest 5.0.3, nock 15.0.1, msw 3.0.2, @types/node 26.6.4, n8n-core 2.16.1
