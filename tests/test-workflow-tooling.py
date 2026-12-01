#!/usr/bin/env python3
"""Contract tests for the mise + pnpm GitHub workflows.

Invariants:
  - every active workflow activates Node/pnpm through the pinned mise action
  - no setup-node, npm/npx, nested site installs, or CUDA install flags
  - dependency installs are always `pnpm install --frozen-lockfile`
  - skill-submission keeps read-only validation separate from write access
  - skill-pr-autogen runs only trusted main-branch scripts and installs nothing
"""

import re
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

BUILD_INDEX = "plugins/stuffbucket/skills/skill-router/scripts/build-index.js"
BUILD_LLMS = "plugins/stuffbucket/skills/skill-creator/scripts/generate_llms_txt.py"
BUILD_README = "scripts/build-readme.js"
EXTRACTOR = "plugins/stuffbucket/skills/skill-creator/scripts/safe_extract_skill.py"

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
            'run: pnpm run validate:one "plugins/stuffbucket/skills/'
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
        self.assertIn(f"python3 {BUILD_LLMS}\n", self.publish)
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
        self.assertIn("pnpm run package plugins/stuffbucket/skills/${skillName}", self.text)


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

    def test_trusted_files_are_restored_from_main_before_mise_activation(self):
        trusted = first(self.job, "Checkout trusted tooling from main")
        mise = first(self.job, MISE_ACTION)
        self.assertLess(trusted, mise)

        step = self.job[trusted:mise]
        self.assertIn("origin/main", step)
        for path in ("mise.toml", BUILD_INDEX, BUILD_LLMS, BUILD_README):
            self.assertIn(path, step)

    def test_untrusted_mise_configuration_is_removed_before_activation(self):
        step = self.job[
            first(self.job, "Checkout trusted tooling from main") : first(
                self.job, MISE_ACTION
            )
        ]
        for alternate in (".mise.toml", "mise.local.toml", ".tool-versions"):
            self.assertIn(alternate, step)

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
        self.assertIn(f"python3 {BUILD_LLMS}\n", self.job)
        self.assertIn(f"node {BUILD_README}\n", self.job)

    def test_pr_branch_versions_are_restored_before_staging(self):
        generate = first(self.job, f"node {BUILD_README}\n")
        restore = first(self.job, "Restore PR branch tooling")
        stage = first(self.job, "git add plugins/stuffbucket/skills/skill-router/index.json")
        self.assertLess(generate, restore)
        self.assertLess(restore, stage)

        step = self.job[restore:stage]
        self.assertIn("HEAD", step)
        for path in ("mise.toml", BUILD_INDEX, BUILD_LLMS, BUILD_README):
            self.assertIn(path, step)
        self.assertNotIn("|| true", step)

    def test_only_generated_outputs_are_committed(self):
        self.assertIn(
            "git add plugins/stuffbucket/skills/skill-router/index.json llms.txt README.md\n",
            self.job,
        )
        self.assertIn(
            "git diff --cached --name-only", self.job
        )


if __name__ == "__main__":
    unittest.main()
