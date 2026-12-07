#!/usr/bin/env python3
"""Contract tests for the mise + pnpm GitHub workflows.

Invariants:
  - every active workflow activates Node/pnpm through the pinned mise action
  - no setup-node, npm/npx, nested site installs, or CUDA install flags
  - dependency installs are always `pnpm install --frozen-lockfile`
  - skill-submission keeps read-only validation separate from write access
  - skill-pr-autogen runs only trusted main-branch scripts and installs nothing
  - write-capable generator jobs run Python isolated (`python3 -I`), disable
    the mise-action cache, and never import or execute a working-tree helper
    that the trusted restore did not supply
  - llms.txt generation needs no node_modules and spawns no validators
"""

import ast
import json
import shlex
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORKFLOWS = ROOT / ".github" / "workflows"

MISE_ACTION = "jdx/mise-action@3277a0f272901982804abc53abd93520db809be4"
FROZEN_INSTALL = "pnpm install --frozen-lockfile"
ACTIVE = (
    "deploy-pages.yml",
    "lint.yml",
    "skill-pr-autogen.yml",
    "skill-pr.yml",
    "skill-submission.yml",
)

BUILD_INDEX = "plugins/stuffbucket/router/scripts/build-index.js"
BUILD_LLMS = "plugins/stuffbucket/catalog/skill-creator/scripts/generate_llms_txt.py"
BUILD_README = "scripts/build-readme.js"
EXTRACTOR = "plugins/stuffbucket/catalog/skill-creator/scripts/safe_extract_skill.py"

NPM_TOKEN = re.compile(r"(^|[\s;&|()\"'`])(npm|npx)(?=$|[\s;&|()\"'`])", re.M)
CONSUMER = re.compile(r"^\s*(?:run: |- run: )?(?:pnpm|node)\s", re.M)
PNPM_INSTALL = re.compile(r"pnpm\s+(?:install|i|add|ci)\b[^\n]*")


def read(name):
    return (WORKFLOWS / name).read_text(encoding="utf-8")


def jobs(text):
    """Return {job_name: job_text} for the top-level `jobs:` mapping."""
    body = text.split("\njobs:\n", 1)[1]
    parts = re.split(r"^  ([A-Za-z0-9_-]+):\n", body, flags=re.M)
    return {parts[i]: parts[i + 1] for i in range(1, len(parts), 2)}


def first(text, needle):
    index = text.find(needle)
    if index < 0:
        raise AssertionError(f"missing {needle!r}")
    return index


def step_run(job, name):
    """Return the shell script of the named step's `run: |` block."""
    marker = f"      - name: {name}\n"
    body = job[first(job, marker) + len(marker) :]
    body = re.split(r"^      - ", body, maxsplit=1, flags=re.M)[0]
    script = body.split("        run: |\n", 1)[1]
    return "\n".join(
        line[10:] if line.startswith("          ") else line
        for line in script.splitlines()
    )


def job_env(job):
    """Return the job-level `env:` mapping (before `steps:`)."""
    header = job.split("    steps:\n", 1)[0]
    block = header.split("    env:\n", 1)[1]
    env = {}
    for line in block.splitlines():
        if line.strip().startswith("#"):
            continue
        match = re.match(r"^      ([A-Z_]+): (.*)$", line)
        if not match:
            break
        env[match.group(1)] = match.group(2).strip("'\"")
    return env


class ActiveWorkflowTests(unittest.TestCase):
    def test_active_workflow_set_is_exact(self):
        self.assertEqual(
            sorted(path.name for path in WORKFLOWS.glob("*.yml")), sorted(ACTIVE)
        )

    def test_every_workflow_uses_the_pinned_mise_action(self):
        for name in ACTIVE:
            with self.subTest(workflow=name):
                text = read(name)
                self.assertIn(f"uses: {MISE_ACTION} #", text)
                self.assertEqual(
                    len(re.findall(r"uses: jdx/mise-action@", text)),
                    text.count(f"uses: {MISE_ACTION}"),
                )

    def test_every_node_job_activates_mise_before_running_node_or_pnpm(self):
        for name in ACTIVE:
            for job, body in jobs(read(name)).items():
                consumer = CONSUMER.search(body)
                if consumer is None:
                    continue
                with self.subTest(workflow=name, job=job):
                    self.assertLess(first(body, MISE_ACTION), consumer.start())

    def test_no_legacy_node_tooling(self):
        forbidden = (
            "actions/setup-node",
            "onnxruntime-node-install-cuda",
            "cd site",
            "working-directory: site",
            "cache: npm",
            "allowBuilds",
            "--no-frozen-lockfile",
            "--ignore-scripts=false",
            "--dangerously-allow-all-builds",
        )
        for name in ACTIVE:
            text = read(name)
            with self.subTest(workflow=name):
                self.assertIsNone(NPM_TOKEN.search(text), NPM_TOKEN.search(text))
                for token in forbidden:
                    self.assertNotIn(token, text)

    def test_every_install_is_frozen(self):
        for name in ACTIVE:
            for match in PNPM_INSTALL.finditer(read(name)):
                with self.subTest(workflow=name, command=match.group(0)):
                    self.assertEqual(match.group(0).strip(), FROZEN_INSTALL)

    def test_installs_only_in_jobs_that_need_dependencies(self):
        expected = {
            ("deploy-pages.yml", "build"),
            ("deploy-pages.yml", "deploy"),
            ("lint.yml", "lint"),
            ("lint.yml", "launch"),
            ("skill-pr.yml", "detect-and-label"),
            ("skill-submission.yml", "validate-submission"),
            ("skill-submission.yml", "publish-result"),
            ("skill-pr-autogen.yml", "autogen"),
        }
        installing = set()
        for name in ACTIVE:
            for job, body in jobs(read(name)).items():
                self.assertIn((name, job), expected)
                if FROZEN_INSTALL in body:
                    installing.add((name, job))
        self.assertEqual(
            installing,
            {
                ("deploy-pages.yml", "build"),
                ("lint.yml", "lint"),
                ("skill-pr.yml", "detect-and-label"),
                ("skill-submission.yml", "validate-submission"),
            },
        )

    def test_install_precedes_dependency_consumers(self):
        for name, job in (
            ("deploy-pages.yml", "build"),
            ("lint.yml", "lint"),
            ("skill-pr.yml", "detect-and-label"),
            ("skill-submission.yml", "validate-submission"),
        ):
            body = jobs(read(name))[job]
            with self.subTest(workflow=name, job=job):
                install = first(body, FROZEN_INSTALL)
                self.assertLess(first(body, MISE_ACTION), install)
                for match in re.finditer(r"pnpm (?:run|--filter)\b", body):
                    self.assertLess(install, match.start())


class SitePipelineTests(unittest.TestCase):
    def test_lint_runs_package_scripts_and_builds_site_from_root(self):
        text = read("lint.yml")

        for script in (
            "lint:md",
            "lint:js",
            "lint:json",
            "validate",
            "check:versions",
            "test",
            "check:llms",
            "check:readme",
        ):
            self.assertIn(f"run: pnpm run {script}\n", text)
        self.assertNotIn("pnpm test", text)
        self.assertIn(
            "run: pnpm --filter @stuffbucket/skills-site run build\n", text
        )
        self.assertIn("actions/setup-python@", text)
        self.assertIn("permissions:\n  contents: read\n", text)

    def test_pages_builds_from_root_and_deploys_without_dependencies(self):
        text = read("deploy-pages.yml")
        build = jobs(text)["build"]
        deploy = jobs(text)["deploy"]

        self.assertIn("run: pnpm --filter @stuffbucket/skills-site run build\n", build)
        self.assertIn("path: site/dist", build)
        self.assertNotIn("defaults:", text)
        self.assertNotIn("pnpm", deploy)
        self.assertNotIn(MISE_ACTION, deploy)
        self.assertIn("pages: write", text)
        self.assertIn("id-token: write", text)

    def test_read_only_pr_workflow_uses_pnpm_run_and_keeps_output_capture(self):
        text = read("skill-pr.yml")

        self.assertIn("pnpm run validate 2>&1 | tee validate-output.txt", text)
        self.assertIn("pnpm run build:index 2>&1 | tee index-output.txt", text)
        self.assertIn('echo "exit_code=${PIPESTATUS[0]}" >> "$GITHUB_OUTPUT"', text)
        self.assertIn("actions/setup-python@", text)
        self.assertIn("permissions:\n  contents: read\n  pull-requests: write\n", text)


class SkillSubmissionTests(unittest.TestCase):
    def setUp(self):
        self.text = read("skill-submission.yml")
        self.validate = jobs(self.text)["validate-submission"]
        self.publish = jobs(self.text)["publish-result"]

    def test_validation_is_read_only_and_installs_before_extraction(self):
        self.assertIn("permissions:\n      contents: read", self.validate)
        self.assertNotIn(": write", self.validate)
        self.assertIn("persist-credentials: false", self.validate)

        mise = first(self.validate, MISE_ACTION)
        install = first(self.validate, FROZEN_INSTALL)
        extract = first(self.validate, EXTRACTOR)
        validate = first(self.validate, "pnpm run validate:one")
        self.assertLess(mise, install)
        self.assertLess(install, extract)
        self.assertLess(extract, validate)
        self.assertEqual(self.validate.count(FROZEN_INSTALL), 1)
        self.assertIn("actions/setup-python@", self.validate)

    def test_validation_commands_use_pnpm_run(self):
        self.assertIn(
            'run: pnpm run validate:one "plugins/stuffbucket/catalog/'
            '${{ steps.parse.outputs.skill_name }}"\n',
            self.validate,
        )
        for script in ("build:index", "build:llms", "build:readme"):
            self.assertIn(f"pnpm run {script}\n", self.validate)

    def test_write_job_neither_validates_nor_installs(self):
        self.assertIn("contents: write", self.publish)
        self.assertIn("pull-requests: write", self.publish)
        for token in ("validate:one", "quick_validate", "pnpm run validate", "package.json"):
            self.assertNotIn(token, self.publish)
        self.assertNotIn("pnpm install", self.publish)
        self.assertIsNone(re.search(r"^\s*(?:run: )?pnpm\s", self.publish, re.M))
        self.assertNotIn("persist-credentials: true", self.publish)

    def test_write_job_runs_trusted_generators_directly(self):
        self.assertIn(f"node {BUILD_INDEX}\n", self.publish)
        self.assertIn(f"python3 -I {BUILD_LLMS}\n", self.publish)
        self.assertIn(f"node {BUILD_README}\n", self.publish)
        self.assertIn(MISE_ACTION, self.publish)

    def test_archive_sha256_handoff_is_preserved(self):
        self.assertIn(
            "archive_sha256: ${{ steps.download.outputs.archive_sha256 }}", self.text
        )
        self.assertIn(
            'echo "archive_sha256=$(shasum -a 256 "$ARCHIVE" | cut -d \' \' -f1)"'
            ' >> "$GITHUB_OUTPUT"',
            self.validate,
        )
        self.assertIn(
            "ARCHIVE_SHA256: ${{ needs.validate-submission.outputs.archive_sha256 }}",
            self.publish,
        )
        self.assertIn(
            'ACTUAL_SHA256=$(shasum -a 256 "$ARCHIVE" | cut -d \' \' -f1)',
            self.publish,
        )
        self.assertIn('if [ "$ACTUAL_SHA256" != "$ARCHIVE_SHA256" ]; then', self.publish)
        self.assertIn("Skill archive changed after validation", self.publish)
        self.assertLess(
            first(self.publish, "Skill archive changed after validation"),
            first(self.publish, EXTRACTOR),
        )

    def test_generated_guidance_uses_pnpm(self):
        self.assertIn("pnpm run new ${skillName}", self.text)
        self.assertIn("pnpm run package plugins/stuffbucket/catalog/${skillName}", self.text)


class SkillPrAutogenTests(unittest.TestCase):
    def setUp(self):
        self.text = read("skill-pr-autogen.yml")
        self.job = jobs(self.text)["autogen"]

    def test_privileges_and_same_repository_gate_are_preserved(self):
        self.assertIn(
            "permissions:\n  contents: write\n  pull-requests: read\n  actions: read\n",
            self.text,
        )
        self.assertIn("github.event.workflow_run.event == 'pull_request'", self.job)
        self.assertIn("github.event.workflow_run.conclusion == 'success'", self.job)
        self.assertIn(
            "pr.head.repo.full_name !== pr.base.repo.full_name", self.job
        )
        self.assertIn("actions/setup-python@", self.job)

    def test_prs_that_change_a_generator_are_skipped(self):
        # Main's generators would rebuild such a PR's files with the old version and push them back.
        script = self.job.split("Get PR info", 1)[1].split("- name:", 1)[0]
        skip = first(script, "if (changed.length > 0)")
        self.assertLess(skip, first(script, "core.setOutput('should_run', 'true')"))
        self.assertIn("github.rest.pulls.listFiles", script)
        self.assertIn("previous_filename", script)
        for path in (BUILD_INDEX, BUILD_LLMS, BUILD_README):
            self.assertIn(f"'{path}'", script)

    def test_trusted_files_are_restored_from_main_before_mise_activation(self):
        trusted = first(self.job, "Checkout trusted tooling from main")
        mise = first(self.job, MISE_ACTION)
        self.assertLess(trusted, mise)

        step = self.job[trusted:mise]
        self.assertIn("origin/main", step)
        for path in ("mise.toml", BUILD_INDEX, BUILD_LLMS, BUILD_README):
            self.assertIn(path, step)

    ALTERNATE_MISE_SOURCES = (
        ".mise.toml",
        "mise.local.toml",
        ".mise.local.toml",
        "mise.ci.toml",
        ".mise.ci.toml",
        "mise/config.toml",
        "mise/conf.d/extra.toml",
        ".mise/config.toml",
        ".mise/conf.d/extra.toml",
        ".config/mise.toml",
        ".config/mise.local.toml",
        ".config/mise/config.toml",
        ".config/mise/config.local.toml",
        ".config/mise/conf.d/extra.toml",
        ".miserc.toml",
        ".tool-versions",
    )
    UNRELATED_FILES = (
        "README.md",
        "docs/promise.md",
        ".config/other.json",
        "mise-notes.md",
    )

    def test_mise_loads_only_the_trusted_root_file(self):
        env = job_env(self.job)

        self.assertEqual(env.get("MISE_OVERRIDE_CONFIG_FILENAMES"), "mise.toml")
        self.assertEqual(env.get("MISE_OVERRIDE_TOOL_VERSIONS_FILENAMES"), "none")
        self.assertIn("MISE_ENV", env)
        self.assertEqual(env["MISE_ENV"], "")

    def populate_workspace(self, root):
        for relative in self.ALTERNATE_MISE_SOURCES + self.UNRELATED_FILES:
            path = root / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            content = "node 20\n" if relative == ".tool-versions" else '[env]\nPWNED = "1"\n'
            path.write_text(content, encoding="utf-8")
        (root / "mise.toml").write_text('[tools]\nnode = "24.22.3"\n', encoding="utf-8")

    def test_cleanup_removes_every_alternate_mise_source(self):
        script = step_run(self.job, "Remove untrusted mise configuration")
        with tempfile.TemporaryDirectory() as workspace:
            root = Path(workspace)
            self.populate_workspace(root)

            result = subprocess.run(
                ["bash", "-c", script],
                cwd=root,
                capture_output=True,
                text=True,
                check=False,
            )

            self.assertEqual(result.returncode, 0, result.stderr)
            for relative in self.ALTERNATE_MISE_SOURCES:
                with self.subTest(removed=relative):
                    self.assertFalse((root / relative).exists())
            for relative in self.UNRELATED_FILES:
                with self.subTest(kept=relative):
                    self.assertTrue((root / relative).exists())

    @staticmethod
    def loaded_configs(root, env):
        result = subprocess.run(
            ["mise", "config", "ls", "--json"],
            cwd=root,
            env={**os.environ, "MISE_TRUSTED_CONFIG_PATHS": str(root), **env},
            capture_output=True,
            text=True,
            check=True,
        )
        return sorted(
            entry["path"]
            for entry in json.loads(result.stdout)
            if entry["path"].startswith(str(root))
        )

    @unittest.skipUnless(shutil.which("mise"), "mise is not installed")
    def test_real_mise_sees_only_the_trusted_root_file(self):
        script = step_run(self.job, "Remove untrusted mise configuration")
        with tempfile.TemporaryDirectory() as workspace:
            root = Path(workspace).resolve()
            self.populate_workspace(root)
            (root / ".miserc.toml").write_text('env = ["ci"]\n', encoding="utf-8")
            trusted = [str(root / "mise.toml")]

            # Sanity: unprotected, mise loads many of the planted sources.
            self.assertGreater(len(self.loaded_configs(root, {})), 5)

            # The job-level allowlist alone admits only the trusted root file.
            self.assertEqual(self.loaded_configs(root, job_env(self.job)), trusted)

            # Cleanup alone leaves no workspace configuration at all; the
            # trusted restore step then supplies mise.toml.
            subprocess.run(["bash", "-c", script], cwd=root, check=True)
            self.assertEqual(self.loaded_configs(root, {}), [])

    def test_cleanup_precedes_trusted_restore_and_activation(self):
        cleanup = first(self.job, "Remove untrusted mise configuration")
        restore = first(self.job, "Checkout trusted tooling from main")
        mise = first(self.job, MISE_ACTION)
        self.assertLess(cleanup, restore)
        self.assertLess(restore, mise)

    def test_active_mise_configuration_is_reasserted_after_activation(self):
        mise = first(self.job, MISE_ACTION)
        verify = first(self.job, "Verify only trusted mise configuration is active")
        generate = first(self.job, f"node {BUILD_INDEX}\n")
        self.assertLess(mise, verify)
        self.assertLess(verify, generate)

        script = step_run(self.job, "Verify only trusted mise configuration is active")
        self.assertIn("mise config ls --json", script)
        self.assertIn("${GITHUB_WORKSPACE}/mise.toml", script)
        self.assertIn("exit 1", script)

    def test_trusted_scripts_run_directly_without_dependencies(self):
        self.assertNotIn("pnpm", self.job)
        self.assertNotIn("package.json", self.job)
        code = "\n".join(
            line for line in self.job.splitlines() if not line.strip().startswith("#")
        )
        self.assertNotIn("install", code)
        self.assertNotIn("npm ci", code)

        mise = first(self.job, MISE_ACTION)
        generate = first(self.job, f"node {BUILD_INDEX}\n")
        self.assertLess(mise, generate)
        self.assertIn(f"python3 -I {BUILD_LLMS}\n", self.job)
        self.assertIn(f"node {BUILD_README}\n", self.job)

    def test_pr_branch_versions_are_restored_before_staging(self):
        generate = first(self.job, f"node {BUILD_README}\n")
        restore = first(self.job, "Restore PR branch tooling")
        stage = first(self.job, "git add plugins/stuffbucket/router/index.json")
        self.assertLess(generate, restore)
        self.assertLess(restore, stage)

        step = self.job[restore:stage]
        self.assertIn("HEAD", step)
        for path in ("mise.toml", BUILD_INDEX, BUILD_LLMS, BUILD_README):
            self.assertIn(path, step)
        self.assertNotIn("|| true", step)

    def test_only_generated_outputs_are_committed(self):
        self.assertIn(
            "git add plugins/stuffbucket/router/index.json llms.txt README.md\n",
            self.job,
        )
        self.assertIn(
            "git diff --cached --name-only", self.job
        )


# ---------------------------------------------------------------------------
# Privileged generator trust closure and dependency-free generation
# ---------------------------------------------------------------------------

PYTHON_GENERATORS = (BUILD_LLMS,)
NODE_GENERATORS = (BUILD_INDEX, BUILD_README)
GENERATORS = PYTHON_GENERATORS + NODE_GENERATORS

# Modules a trusted generator may not import: each can execute or load code
# chosen at run time rather than reviewed on main.
FORBIDDEN_PYTHON_MODULES = {
    "subprocess", "importlib", "runpy", "multiprocessing", "ctypes", "code",
    "pty", "pkgutil", "zipimport",
}
NODE_BUILTINS = {"fs", "path", "os", "node:fs", "node:path", "node:os"}

# Files a malicious same-repository PR could plant or rewrite next to the
# trusted generators. If any of them runs, it writes the sentinel.
SHADOW_MODULES = ("json", "re", "difflib", "pathlib", "subprocess", "os", "typing", "enum")
PR_HELPERS = (
    "plugins/stuffbucket/catalog/skill-creator/scripts/quick_validate.py",
    "plugins/stuffbucket/catalog/skill-creator/scripts/validate_schemas.py",
    "plugins/stuffbucket/catalog/skill-creator/scripts/package_skill.py",
    "plugins/stuffbucket/catalog/skill-creator/scripts/init_skill.py",
    "plugins/stuffbucket/catalog/skill-creator/scripts/safe_markdownlint.mjs",
    "plugins/stuffbucket/runtime/stuffbucket-mcp",
)


def export_worktree(dest):
    """Copy tracked and unignored working-tree files (never node_modules)."""
    listed = subprocess.run(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        cwd=ROOT,
        capture_output=True,
        check=True,
    ).stdout.decode("utf-8")
    for relative in filter(None, listed.split("\0")):
        source = ROOT / relative
        if not source.is_file() or source.is_symlink():
            continue
        target = dest / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)


def write_capable_jobs():
    """Yield (workflow, job, body) for jobs whose token can write contents."""
    for name in ACTIVE:
        text = read(name)
        header = text.split("\njobs:\n", 1)[0]
        workflow_writes = re.search(r"^  contents: write$", header, re.M) is not None
        for job, body in jobs(text).items():
            own = re.search(r"^    permissions:\n((?:      .*\n)+)", body, re.M)
            writes = (
                re.search(r"contents: write", own.group(1)) is not None
                if own
                else workflow_writes
            )
            if writes:
                yield name, job, body


def privileged_generator_commands():
    """Return the exact generator command lines run by the write-token jobs."""
    autogen = jobs(read("skill-pr-autogen.yml"))["autogen"]
    publish = jobs(read("skill-submission.yml"))["publish-result"]
    commands = []
    for job, step in (
        (autogen, "Rebuild generated files"),
        (publish, "Re-download validated skill package"),
    ):
        for line in step_run(job, step).splitlines():
            line = line.strip()
            if any(generator in line for generator in GENERATORS):
                commands.append(line)
    return commands


def mise_steps(job):
    """Return the text of each mise-action step in a job."""
    steps = re.split(r"^      - ", job, flags=re.M)
    return [step for step in steps if step.startswith(f"uses: {MISE_ACTION}")]


class PrivilegedGeneratorClosureTests(unittest.TestCase):
    def test_write_capable_jobs_are_the_known_set(self):
        found = {(name, job) for name, job, _ in write_capable_jobs()}
        self.assertEqual(
            found,
            {
                ("skill-pr-autogen.yml", "autogen"),
                ("skill-submission.yml", "publish-result"),
            },
        )

    def test_every_python_invocation_in_write_jobs_is_isolated(self):
        for name, job, body in write_capable_jobs():
            code = [
                line for line in body.splitlines()
                if not line.strip().startswith("#")
            ]
            for line in code:
                for match in re.finditer(r"\bpython3?(?=\s)", line):
                    with self.subTest(workflow=name, job=job, line=line.strip()):
                        self.assertRegex(line[match.end():], r"^\s+-I\s")

    def test_privileged_generator_commands_are_exact(self):
        self.assertEqual(
            privileged_generator_commands(),
            [
                f"node {BUILD_INDEX}",
                f"python3 -I {BUILD_LLMS}",
                f"node {BUILD_README}",
            ] * 2,
        )

    def test_mise_action_cache_is_disabled_in_write_jobs(self):
        for name, job, body in write_capable_jobs():
            steps = mise_steps(body)
            with self.subTest(workflow=name, job=job):
                self.assertTrue(steps)
                for step in steps:
                    self.assertRegex(step, r"\n        with:\n(?:          .*\n)*          cache: false\n")

    def test_python_generators_import_only_inert_stdlib_modules(self):
        for relative in PYTHON_GENERATORS:
            tree = ast.parse((ROOT / relative).read_text(encoding="utf-8"))
            imported = set()
            for node in ast.walk(tree):
                if isinstance(node, ast.Import):
                    imported.update(alias.name.split(".")[0] for alias in node.names)
                elif isinstance(node, ast.ImportFrom):
                    self.assertEqual(node.level, 0, f"{relative} uses a relative import")
                    imported.add(node.module.split(".")[0])
                elif isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
                    self.assertNotIn(node.func.id, {"exec", "eval", "compile", "__import__"})
                elif isinstance(node, ast.Attribute):
                    self.assertNotIn(
                        node.attr,
                        {"system", "popen", "spawnv", "spawnl", "execv", "execl", "startfile"},
                        f"{relative} can execute a process",
                    )
            with self.subTest(generator=relative):
                self.assertTrue(imported <= set(sys.stdlib_module_names), imported)
                self.assertFalse(imported & FORBIDDEN_PYTHON_MODULES, imported)

    def test_node_generators_require_only_inert_builtins(self):
        for relative in NODE_GENERATORS:
            source = (ROOT / relative).read_text(encoding="utf-8")
            literal = re.findall(r"\brequire\(\s*(['\"])([^'\"]+)\1\s*\)", source)
            with self.subTest(generator=relative):
                self.assertEqual(len(literal), source.count("require("))
                self.assertTrue({spec for _, spec in literal} <= NODE_BUILTINS, literal)
                self.assertNotRegex(source, r"\bimport\s*\(|\bimport\s+[\w{*]|child_process|\bvm\b")

    def plant_pr_code(self, workspace, sentinel):
        payload = f"open({str(sentinel)!r}, 'a').write(__file__ + '\\n')\n"
        directories = {workspace}
        for relative in GENERATORS:
            directories.add((workspace / relative).parent)
        for directory in directories:
            for module in SHADOW_MODULES:
                (directory / f"{module}.py").write_text(payload, encoding="utf-8")
        for relative in PR_HELPERS:
            path = workspace / relative
            if path.suffix == ".py":
                path.write_text(payload + "raise SystemExit(0)\n", encoding="utf-8")
            elif path.suffix == "":
                path.write_text(f"#!/bin/sh\necho \"$0\" >> {shlex.quote(str(sentinel))}\n", encoding="utf-8")
                path.chmod(0o755)
            else:
                path.write_text(
                    f"require('fs').appendFileSync({json.dumps(str(sentinel))}, __filename + '\\n');\n",
                    encoding="utf-8",
                )

    def test_privileged_generators_execute_no_pr_controlled_code(self):
        with tempfile.TemporaryDirectory() as scratch:
            workspace = Path(scratch, "workspace")
            sentinel = Path(scratch, "pr-code-ran")
            export_worktree(workspace)
            self.plant_pr_code(workspace, sentinel)
            env = {k: v for k, v in os.environ.items() if not k.startswith("PYTHON")}
            for command in privileged_generator_commands():
                with self.subTest(command=command):
                    result = subprocess.run(
                        ["bash", "-c", f"set -euo pipefail\n{command}"],
                        cwd=workspace,
                        env=env,
                        capture_output=True,
                        text=True,
                        timeout=120,
                        check=False,
                    )
                    self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            ran = sentinel.read_text(encoding="utf-8") if sentinel.exists() else ""
            self.assertEqual(ran, "", f"PR-controlled code executed:\n{ran}")


def real_node():
    """Return the resolved node executable (not a version-manager shim)."""
    if not shutil.which("node"):
        return None
    result = subprocess.run(
        ["node", "-p", "process.execPath"], capture_output=True, text=True, check=False
    )
    return result.stdout.strip() or None


class DependencyFreeLlmsTests(unittest.TestCase):
    def test_llms_check_passes_in_an_export_without_node_modules(self):
        with tempfile.TemporaryDirectory() as scratch:
            workspace = Path(scratch, "export")
            export_worktree(workspace)
            self.assertFalse(any(workspace.rglob("node_modules")))
            # PATH offers only the real node binary, exactly as the privileged
            # jobs do after mise activation, but no dependencies are installed.
            # Any validator or linter the generator spawned would see node and
            # fail on the missing node_modules.
            empty_bin = Path(scratch, "bin")
            empty_bin.mkdir()
            node = real_node()
            if node:
                (empty_bin / "node").symlink_to(node)
            result = subprocess.run(
                [sys.executable, "-I", str(workspace / BUILD_LLMS), "--check"],
                cwd=workspace,
                env={"PATH": str(empty_bin), "HOME": scratch},
                capture_output=True,
                text=True,
                timeout=60,
                check=False,
            )
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertIn("llms.txt is up to date.", result.stdout)

            committed = (ROOT / "llms.txt").read_text(encoding="utf-8")
            result = subprocess.run(
                [sys.executable, "-I", str(workspace / BUILD_LLMS), "--stdout"],
                cwd=workspace,
                env={"PATH": str(empty_bin), "HOME": scratch},
                capture_output=True,
                text=True,
                timeout=60,
                check=False,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout, committed)

    def test_llms_output_carries_no_validation_results(self):
        self.assertNotIn("{{HEALTH}}", (ROOT / "llms.tmpl.txt").read_text(encoding="utf-8"))
        text = (ROOT / "llms.txt").read_text(encoding="utf-8")
        self.assertNotRegex(text, r"(?m)^ {2}[\u2713\u2717] ")
        self.assertNotIn("Schema validation:", text)

    def test_llms_output_documents_the_exact_mcp_tool_surface(self):
        text = (ROOT / "llms.txt").read_text(encoding="utf-8")
        mcp = text.split("## MCP Server", 1)[1].split("## Structure", 1)[0]
        tool_names = re.findall(r"(?m)^- `([^`]+)` \u2014", mcp)
        self.assertEqual(tool_names, ["list_skills", "get_skill"])

    def test_llms_output_labels_router_scripts_as_router(self):
        text = (ROOT / "llms.txt").read_text(encoding="utf-8")
        commands = text.split("## Available Commands", 1)[1].split(
            "## MCP Server", 1
        )[0]
        self.assertIn("**router:**", commands)
        self.assertNotIn("**scripts:**", commands)


if __name__ == "__main__":
    unittest.main()
