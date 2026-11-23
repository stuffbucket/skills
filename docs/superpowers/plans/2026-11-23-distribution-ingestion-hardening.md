# Distribution and Ingestion Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use
> checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ensure published skill packages are complete, skill metadata is contract-valid, and
submitted `.skill` archives cannot escape or exhaust the extraction boundary.

**Architecture:** Keep canonical skill content and the existing npm/MCP layout. Add an npm package
compatibility test, strengthen the Python validator through focused unit tests, and replace shell
`unzip` ingestion with a fail-closed Python extractor that validates an archive before writing any
member.

**Tech Stack:** Node.js 18+, npm pack, Python 3 standard library (`zipfile`, `pathlib`, `stat`, `tempfile`, `unittest`), GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-11-23-skills-audit-remediation-design.md`

> **Execution ruling:** Preserve the existing npm publication path, verify it still works, and fix
> the confirmed template omission. Do not expand npm-specific publication infrastructure. Prioritize
> validator enforcement and safe archive ingestion.

## Global Constraints

- Preserve the existing `list_skills` and `get_skill` MCP tools in this phase.
- Add no runtime model, embedding, archive, or YAML dependency.
- Treat archive metadata and contents as attacker-controlled.
- Never extract an archive member before the entire archive has passed structural and size validation.
- Production packages must include `SKILL.md`, `scripts/`, `references/`, `assets/`, `templates/`, and licenses when those paths exist.
- Preserve the existing prepublication behavior; broader generated-artifact lifecycle work remains
  in Phase 4.
- Keep every task independently testable and releasable.

## Review Focus

- A resource referenced from `SKILL.md` exists in the repository but is omitted by npm packaging: Task 1 tests the packed file list against referenced and present resource paths.
- YAML parses to valid types but violates the skill contract through empty values, directory mismatch, nested/non-string metadata, or duplicate names: Task 2 exercises each case.
- A valid resource reference appears in a Markdown link or inline code while illustrative fenced code contains a non-existent path: Task 2 distinguishes enforceable references from fenced examples.
- A ZIP uses alternate spellings (`..`, absolute paths, backslashes, or duplicate normalized names) to escape structural checks: Task 3 rejects each spelling before extraction.
- A ZIP is small when compressed but excessive by entry count, per-file size, or aggregate expanded size: Task 3 enforces all three limits before extraction.

---

### Task 1: Close the npm package over skill resources

**Files:**

- Create: `tests/test-package-contents.js`
- Modify: `package.json:10-49`

**Interfaces:**

- Consumes: npm's `pack --dry-run --json --ignore-scripts` output.
- Produces: `npm run test:package`; the package manifest includes
  `plugins/stuffbucket/skills/*/templates/**`.

- [ ] **Step 1: Write a failing package-contents test**

Create `tests/test-package-contents.js` that runs
`npm pack --dry-run --json --ignore-scripts`, parses the first result's `files[].path`, and asserts:

1. every regular file under each skill's `templates/` directory is packed, except `__pycache__`
   and `*.pyc`;
2. all declared `bin` targets appear in the packed file set.

The test must print missing repository-relative paths and exit nonzero when any assertion fails.

- [ ] **Step 2: Run the package test and verify the template omission**

Run: `node tests/test-package-contents.js`
Expected: FAIL because template files are absent from the npm dry-run manifest.

- [ ] **Step 3: Add templates to the package manifest**

Add `plugins/stuffbucket/skills/*/templates/**` beside the existing resource globs in `package.json#files`.

- [ ] **Step 4: Wire the package compatibility test**

Add `test:package` for `node tests/test-package-contents.js`, and include it in `npm test` after
`build:index` and before MCP smoke tests. Leave `prepublishOnly` unchanged.

- [ ] **Step 5: Verify package closure**

Run: `npm run test:package`
Expected: PASS with zero missing resources and all bin targets present.

Run: `npm pack --dry-run --json --ignore-scripts`
Expected: the JSON file list contains template files used by template-dependent skills.

- [ ] **Step 6: Commit the package closure**

```bash
git add package.json tests/test-package-contents.js
git commit -m "fix(package): include skill templates"
```

### Task 2: Enforce the documented skill contract

**Files:**

- Create: `tests/test-quick-validate.py`
- Modify: `plugins/stuffbucket/skills/skill-creator/scripts/quick_validate.py:16-176`
- Modify: `package.json:42-48`

**Interfaces:**

- Consumes: a skill directory or root containing skill directories.
- Produces: `validate_skill(skill_path) -> tuple[bool, str]`; `validate_all_skills(skills_root) -> bool`; `npm run test:validator`.

- [ ] **Step 1: Write validator contract tests**

Create standard-library `unittest` cases using temporary directories and patch `lint_markdown_files` to return no warnings. Cover:

- empty `name` is rejected;
- empty `description` is rejected;
- frontmatter name unequal to directory name is rejected;
- name over 64 characters is rejected;
- description over 1024 characters is rejected;
- `metadata` must be a mapping whose keys and values are strings;
- `allowed-tools`, when present, must be a whitespace-delimited string;
- two skill directories with the same frontmatter name make `validate_all_skills` fail;
- an existing link or inline-code reference under each supported resource directory passes;
- a missing referenced resource fails with its relative path;
- a missing path shown only inside a fenced example does not fail.

- [ ] **Step 2: Run the validator tests and verify the contract gaps**

Run: `python3 -m unittest -v tests/test-quick-validate.py`
Expected: FAIL on empty values, directory mismatch, metadata shape, duplicate names, and non-script resource integrity.

- [ ] **Step 3: Add strict frontmatter validation**

In `validate_skill`, require non-empty trimmed `name` and `description`, require
`name == skill_path.name`, require `metadata` to be a dictionary of string keys to string values,
and require `allowed-tools` to be a string when present. Preserve the existing length and
kebab-case limits.

- [ ] **Step 4: Generalize resource-reference validation**

Add a helper with the signature:

```python
def find_resource_references(body: str) -> list[str]:
```

It returns normalized relative references rooted at `scripts/`, `references/`, `assets/`, or
`templates/` found in Markdown link targets and inline-code spans outside fenced code blocks.
Reject absolute paths, `..` components, and missing regular files. Do not follow a resolved path
outside `skill_path`.

- [ ] **Step 5: Enforce unique names across all-skill validation**

Have `validate_all_skills` parse each successfully validated skill's frontmatter name, report every duplicate with all participating directory names, and return false if duplicates exist.

- [ ] **Step 6: Wire and verify validator tests**

Add `test:validator` to `package.json` and include it in `npm test` before the index build.

Run: `npm run test:validator`
Expected: all validator contract tests pass.

Run: `npm run validate`
Expected: all canonical skills pass, or the command reports pre-existing skills that violate the
newly enforced contract without weakening the checks. Fix canonical metadata/resource references
in the same task only when they are unambiguously invalid.

- [ ] **Step 7: Commit validator enforcement**

```bash
git add package.json tests/test-quick-validate.py plugins/stuffbucket/skills/skill-creator/scripts/quick_validate.py
git add plugins/stuffbucket/skills/*/SKILL.md
git commit -m "fix(validation): enforce the skill authoring contract"
```

Omit the wildcard add when no canonical skills required correction; inspect the staged diff before committing.

### Task 3: Replace unsafe submission extraction

**Files:**

- Create: `plugins/stuffbucket/skills/skill-creator/scripts/safe_extract_skill.py`
- Create: `tests/test-safe-extract-skill.py`
- Modify: `.github/workflows/skill-submission.yml:85-123`
- Modify: `package.json:42-48`

**Interfaces:**

- Consumes: `safe_extract_skill.py ARCHIVE SKILL_NAME DESTINATION`.
- Produces: destination containing exactly one validated `<skill-name>/` archive root's contents; exit code 0 on success and nonzero with a single actionable error on rejection; `npm run test:extractor`.

- [ ] **Step 1: Write malicious and valid archive tests**

Create standard-library `unittest` tests that build ZIPs in temporary directories and invoke the
extractor as a subprocess. Assert that it accepts one valid `<skill-name>/SKILL.md` archive and
rejects, without creating the destination:

- `/absolute/path`;
- `../escape` at any depth;
- Windows drive or backslash path spellings;
- duplicate normalized member names;
- duplicate ZIP names;
- a symlink member;
- Unix special-file member types;
- more than 1,000 entries;
- any regular file over 10 MiB uncompressed;
- aggregate uncompressed data over 100 MiB;
- an archive over 20 MiB compressed;
- no `SKILL.md`;
- more than one `SKILL.md`;
- a root directory not exactly equal to the requested skill name;
- files outside the single root.

- [ ] **Step 2: Run tests and verify the extractor is absent**

Run: `python3 -m unittest -v tests/test-safe-extract-skill.py`
Expected: FAIL because `safe_extract_skill.py` does not exist.

- [ ] **Step 3: Implement whole-archive validation**

Create these interfaces:

```python
@dataclass(frozen=True)
class ArchiveLimits:
    max_archive_bytes: int = 20 * 1024 * 1024
    max_entries: int = 1000
    max_file_bytes: int = 10 * 1024 * 1024
    max_total_bytes: int = 100 * 1024 * 1024

def inspect_archive(archive: Path, expected_name: str, limits: ArchiveLimits) -> list[zipfile.ZipInfo]:

def extract_skill(archive: Path, expected_name: str, destination: Path, limits: ArchiveLimits = ArchiveLimits()) -> None:
```

`inspect_archive` validates every member and all limits without extracting. Treat ZIP external
attributes as untrusted; allow only directories and regular files. Normalize with POSIX semantics
after rejecting backslashes, drive prefixes, absolute paths, empty components, `.` and `..`.
Require exactly one top-level directory equal to `expected_name` and exactly one root `SKILL.md`.

- [ ] **Step 4: Implement fail-closed extraction**

After inspection succeeds, stream each regular member into a new temporary directory beneath the
destination's parent, enforce the declared and actual byte count while copying, and atomically rename
the extracted skill directory to the absent destination. On any failure, remove only the temporary
directory created by this invocation.

- [ ] **Step 5: Replace workflow extraction**

In `.github/workflows/skill-submission.yml`, download the attachment into a unique temporary directory and invoke:

```text
python3 -I plugins/stuffbucket/skills/skill-creator/scripts/safe_extract_skill.py \
  "$ARCHIVE" "$SKILL_NAME" "$DEST"
```

Remove `unzip`, `find | head`, and `cp -r`. Keep the existing destination-exists rejection. Do not
print an extracted directory listing containing submission-controlled filenames unless safely
escaped; a success message with the skill name is sufficient.

- [ ] **Step 6: Wire and verify extractor tests**

Add `test:extractor` to `package.json` and include it in `npm test` before plugin/MCP tests.

Run: `npm run test:extractor`
Expected: all valid and malicious archive tests pass.

Run: `npm run lint`
Expected: workflow YAML and source lint pass.

- [ ] **Step 7: Commit safe ingestion**

```bash
git add package.json .github/workflows/skill-submission.yml \
  plugins/stuffbucket/skills/skill-creator/scripts/safe_extract_skill.py \
  tests/test-safe-extract-skill.py
git commit -m "fix(submissions): extract skill archives safely"
```

### Task 4: Verify the complete hardening slice

**Files:**

- Modify only files needed to correct failures caused by Tasks 1–3.

**Interfaces:**

- Consumes: Task 1–3 commands.
- Produces: one publishable, independently releasable hardening slice.

- [ ] **Step 1: Run focused tests together**

Run:

```text
npm run test:package
npm run test:validator
npm run test:extractor
```

Expected: all focused tests pass.

- [ ] **Step 2: Run repository CI**

Run: `npm run ci`
Expected: exit 0 with lint, validation, version checks, tests, and generated-file checks passing.

- [ ] **Step 3: Inspect the publish artifact**

Run: `npm pack --dry-run --json --ignore-scripts`
Expected: no file outside `package.json#files` except npm's standard package metadata; all existing skill resource directories represented; zero missing referenced resources.

- [ ] **Step 4: Inspect branch scope**

Run: `git status --short` and `git diff --stat origin/main...HEAD`
Expected: only Phase 1 hardening files and any necessary canonical-skill corrections are present; the original `feat/design-conform-skill` checkout remains untouched.

- [ ] **Step 5: Request code and security review**

Review package closure, path normalization, ZIP external attributes, extraction cleanup, workflow permissions, and validator false positives. Resolve verified findings and rerun `npm run ci`.

- [ ] **Step 6: Record final verification**

Update this plan's checkboxes only after each corresponding command has produced fresh successful output. Do not begin the Phase 2 registry rewrite on this branch.
