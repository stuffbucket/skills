# Skills Audit Remediation Design

**Date:** 2026-11-23
**Status:** Phase 1 implemented; later phases proposed

> **Superseded in part (2026-12-01):** this record's npm distribution goals and exit criteria were later superseded by the
> [mise and pnpm migration design](2026-11-30-mise-pnpm-migration-design.md), which distributes the skill catalog through
> its Claude and Copilot plugin marketplaces with a bundled MCP server and removes the registry package. The rest of this
> record is retained unchanged as history.

## Intent

Repair the evidence-backed correctness, security, retrieval, and protocol problems in
`@stuffbucket/skills` without replacing the useful portable skill catalog or coupling the registry
to an optional model service.

The work proceeds as independently shippable slices. Each slice must leave the package usable, preserve deterministic operation, and add tests for the defect it closes.

## Goals

1. Make the published npm package contain every resource its skills reference.
2. Make the authoring validator enforce the repository's documented skill contract.
3. Replace unsafe archive extraction in the submission workflow with a fail-closed extractor.
4. Make registry discovery bounded and resource delivery complete while preserving the existing two-tool compatibility surface.
5. Measure retrieval behavior before changing ranking or adding models.
6. Correct documentation and generated-artifact lifecycle claims.
7. Add optional direct Maximal operations only when an evaluation demonstrates a benefit.

## Non-goals

- Execute skill scripts or model-generated code.
- Integrate Cage into registry lookup or routing.
- Depend on MCP Sampling or client-specific subagent behavior.
- Add embeddings, GLiNER, or System One before a deterministic retrieval benchmark exists.
- Perform a big-bang rewrite that combines packaging, ingestion, protocol, retrieval, and provider work in one release.

## Approaches considered

### Big-bang registry rewrite

Replace the package, validator, MCP server, retrieval, and distribution model together. This gives
a clean conceptual result but makes regressions difficult to localize and delays urgent package and
archive-ingestion fixes.

### Evidence-ordered incremental remediation — selected

Close observed failures in dependency order: distribution integrity, authoring integrity, ingestion
security, registry protocol, retrieval measurement, documentation, then optional model enhancement.
Compatibility adapters remain while new behavior is introduced. Every phase is independently
releasable and reversible.

### Model-first routing upgrade

Add embeddings and decision models to the existing router first. This could improve some rankings,
but would automate around unmeasured retrieval behavior while package, resource, validation, and
ingestion defects remain. It is explicitly deferred.

## Workstreams and exit criteria

### Phase 1 — Distribution and ingestion hardening

- [x] Preserve the existing npm shipping path and include `templates/**`.
- [x] Add an npm dry-run regression test for templates and executable targets.
- [x] Reject empty names and descriptions.
- [x] Require frontmatter `name` to equal the skill directory.
- [x] Require flat string metadata and valid `allowed-tools`.
- [x] Detect duplicate names during all-skill validation.
- [x] Validate referenced `scripts/`, `references/`, `assets/`, and `templates/` files.
- [x] Replace workflow `unzip` extraction with a bounded, traversal-safe extractor.
- [x] Test absolute paths, traversal, backslashes, duplicate normalized paths, symlinks,
  special files, archive expansion limits, and multiple roots.

Exit: `npm pack --dry-run` contains all referenced package resources; malicious archive fixtures are rejected without writing outside the destination; full CI passes.

### Phase 2 — Bounded registry and complete resources

- [ ] Source server identity/version from package metadata.
- [ ] Replace array-identity cache invalidation with file identity or an immutable startup load.
- [ ] Add bounded `limit` and opaque `cursor` discovery while preserving compatibility defaults for existing callers.
- [ ] Stop returning the entire catalog in error messages.
- [ ] Add safe resource listing and reading for skill-owned files.
- [ ] Enforce canonical path containment and reject symlink escapes.
- [ ] Return structured metadata alongside compatibility text responses.
- [ ] Negotiate supported MCP protocol behavior rather than hard-coding stale metadata.

Exit: no normal response scales linearly with the entire catalog unless explicitly paged through; every shipped referenced resource can be retrieved safely; compatibility smoke tests pass.

### Phase 3 — Retrieval benchmark and routing quality

- [ ] Create a versioned query corpus with positives, negatives, sibling-confusion cases, and expected abstentions.
- [ ] Record top-1, top-3, MRR, abstention, and confusion metrics.
- [ ] Add a deterministic benchmark command and CI regression thresholds.
- [ ] Evaluate lexical changes against the corpus before changing ranking.
- [ ] Remove or quarantine generic low-information skills that measurably damage routing.

Exit: ranking changes require measured improvement or an explicitly reviewed trade-off.

### Phase 4 — Lifecycle and documentation integrity

- [ ] Align integration documentation with actual response shapes and resource behavior.
- [ ] Add generated-file freshness checks to publication, not only CI.
- [ ] Decide whether indexes are source artifacts or build artifacts and enforce one lifecycle consistently.
- [ ] Regenerate README, `llms.txt`, indexes, and site content from canonical inputs.
- [ ] Document compatibility surfaces and deprecation policy.

Exit: a clean checkout can produce the same publishable artifact, and user-facing claims match executable tests.

### Phase 5 — Optional direct Maximal enhancement

- [ ] Add a provider-neutral inference interface only after Phase 3.
- [ ] Probe operation availability rather than infer it from model listing.
- [ ] Evaluate embeddings through rank fusion against the deterministic baseline.
- [ ] Evaluate System One or GLiNER reranking on sibling-confusion cases.
- [ ] Calibrate model-specific thresholds and abstention.
- [ ] Preserve lexical-only behavior when Maximal is absent or unhealthy.
- [ ] Record actual operation, model, provider, and fallback provenance.

Exit: optional inference improves held-out routing metrics enough to justify latency and operational cost, and disabling it produces fully functional deterministic behavior.

## Boundaries

- Canonical skill content remains under `plugins/stuffbucket/skills/<name>/`.
- Derived indexes and documentation must never become competing authoring sources.
- The MCP server may read only packaged skill roots and their declared resources.
- Archive ingestion treats every name, path, attribute, and byte count as attacker-controlled.
- Provider output is a judgment, never authorization or execution permission.
- No model call may be required for catalog listing, exact lookup, validation, packaging, or resource retrieval.

## Delivery strategy

Phase 1 is implemented on an isolated branch first because it closes active distribution and ingestion
defects without committing the project to the later registry design. Phases 2–5 receive separate plans
and review gates after the preceding phase supplies their required interfaces and measurements.
