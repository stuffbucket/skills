# Contributing

Thank you for your interest in contributing to this project.

## Development Setup

Node, pnpm, and Go come from [mise](https://mise.jdx.dev); the pins live in `mise.toml`. Installation runs no dependency lifecycle scripts.

```bash
mise install
pnpm install --frozen-lockfile
pnpm run setup
```

Use `pnpm run <script>` for repository scripts. `pnpm test` runs the full local test graph.

## Adding a New Skill

The fastest way to create a new skill:

```bash
pnpm run new my-new-skill
```

This scaffolds a directory under `plugins/stuffbucket/catalog/` with a SKILL.md template and example resource directories.

Then:

1. Edit the generated SKILL.md — update the frontmatter `name` and `description`, and replace the TODO sections
2. Customize or remove the example files in `scripts/`, `references/`, and `assets/`
3. Validate with `pnpm run validate`
4. Package with `pnpm run package plugins/stuffbucket/catalog/my-new-skill`
5. Open a **New skill** issue and attach the `.skill` file — a workflow validates and opens a PR automatically

Skills are auto-discovered by the index builder — no manual registration needed.

## Skill Guidelines

- Keep SKILL.md under 500 lines and 5000 tokens
- Use separate `references/`, `scripts/`, or `assets/` directories for supplementary content
- Follow the [Agent Skills Specification](https://agentskills.io/specification)

## Adding a New Plugin

1. Create a new directory under `plugins/`
2. Add an `.mcp.json` file if the plugin provides MCP server tools
3. Create a `skills/` subdirectory and add skills
4. Register the plugin in both marketplace.json manifests
