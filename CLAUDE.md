@AGENTS.md

# n8n-nodes-fluentcrm — project rules

## What this is

- n8n community node for FluentCRM, the WordPress CRM and email marketing plugin. It covers the whole REST API: 272 free-plugin operations and 128 Pro operations (0.5.0). Package `n8n-nodes-fluentcrm`, repo `otaku-solutions/n8n-nodes-fluentcrm`, MIT.
- Target: verified community node, installable on n8n Cloud.
- Shape: one action node (`nodes/Fluentcrm`, declarative with programmatic hooks where the research marks P), one trigger node (polling on Free, webhook on Pro), one credential (`credentials/FluentcrmApi.credentials.ts`).
- PRD: `2. Areas/Product Manager/PRDs/FluentCRM n8n Node.md` in the Obsidian vault.

## Read first

- `AGENTS.md` and `.agents/*.md`: n8n's own guidance on nodes, credentials, properties and versioning. Not repeated here; do not edit them.
- `.claude/rules/*.md`: FluentCRM API facts, vendor docs first, node UX, credentials and secrets, the build/lint/test gate, release and publish, branching.
- `docs/research/fluentcrm-api.md`: the build contract. §3 is the full endpoint inventory, §5 the gotchas, §6 the resource → operation map, §9 the items still to verify. `docs/research/fluentcrm-operations.json` has every operation's parameters and response keys.
- `docs/research/n8n-node-standards.md`: toolchain and verification research.

## Commands

`npm run dev` | `build` | `lint` | `lint:fix` | `test` | `release` (rules for each are in `.claude/rules/`).

## Work tracking

Beads (`bd`, prefix `fluentcrm`). Start with `bd list --status in_progress`, then `bd ready`. Milestones: Foundation → MVP → Pro → Release.
