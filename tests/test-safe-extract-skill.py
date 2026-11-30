#!/usr/bin/env python3

import stat
import subprocess
import sys
import tempfile
import unittest
import warnings
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXTRACTOR = (
    ROOT
    / "plugins"
    / "stuffbucket"
    / "skills"
    / "skill-creator"
    / "scripts"
    / "safe_extract_skill.py"
)
WORKFLOW = ROOT / ".github" / "workflows" / "skill-submission.yml"
BUMP_WORKFLOW = ROOT / ".github" / "workflows" / "bump-version.yml"
DEPLOY_WORKFLOW = ROOT / ".github" / "workflows" / "deploy-pages.yml"
LINT_WORKFLOW = ROOT / ".github" / "workflows" / "lint.yml"
PUBLISH_WORKFLOW = ROOT / ".github" / "workflows" / "publish.yml"
MIB = 1024 * 1024


class SafeExtractSkillTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.root = Path(self.temp_dir.name)
        self.archive = self.root / "example-skill.skill"
        self.destination = self.root / "output" / "example-skill"

    def write_archive(self, members, *, compression=zipfile.ZIP_DEFLATED):
        with zipfile.ZipFile(self.archive, "w", compression=compression) as archive:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore", UserWarning)
                for member in members:
                    if len(member) == 2:
                        name, data = member
                        archive.writestr(name, data)
                        continue
                    name, data, mode = member
                    info = zipfile.ZipInfo(name)
                    info.create_system = 3
                    info.external_attr = mode << 16
                    archive.writestr(info, data, compress_type=compression)
        return self.archive

    def run_extractor(self, expected_name="example-skill"):
        return subprocess.run(
            [
                sys.executable,
                "-I",
                str(EXTRACTOR),
                str(self.archive),
                expected_name,
                str(self.destination),
            ],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=False,
        )

    def assert_rejected(self, members, *, compression=zipfile.ZIP_DEFLATED):
        self.write_archive(members, compression=compression)
        result = self.run_extractor()
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertIn("Error:", result.stderr)
        self.assertFalse(self.destination.exists())

    def valid_members(self):
        return [
            ("example-skill/SKILL.md", "---\nname: example-skill\n---\n"),
            ("example-skill/references/guide.md", "# Guide\n"),
        ]

    def test_submission_workflow_uses_the_safe_extractor(self):
        workflow = WORKFLOW.read_text(encoding="utf-8")

        self.assertIn("scripts/safe_extract_skill.py", workflow)
        self.assertNotIn("unzip -q", workflow)
        self.assertNotIn("find /tmp/skill-extract", workflow)
        self.assertNotIn("cp -r", workflow)

    def test_submission_validation_is_separate_from_write_capabilities(self):
        workflow = WORKFLOW.read_text(encoding="utf-8")
        validation_job = workflow.split("  validate-submission:", 1)[1].split(
            "  publish-result:", 1
        )[0]
        publish_job = workflow.split("  publish-result:", 1)[1]

        self.assertIn("permissions:\n      contents: read", validation_job)
        self.assertIn("persist-credentials: false", validation_job)
        self.assertIn("npm run validate:one", validation_job)
        self.assertNotIn("contents: write", validation_job)
        self.assertIn("contents: write", publish_job)
        self.assertNotIn("npm run validate:one", publish_job)

    def test_ci_workflow_runs_the_full_test_suite(self):
        workflow = LINT_WORKFLOW.read_text(encoding="utf-8")
        self.assertIn("run: npm test", workflow)

    def test_npm_publication_workflows_are_absent(self):
        for workflow_path in (BUMP_WORKFLOW, PUBLISH_WORKFLOW):
            with self.subTest(workflow=workflow_path.name):
                self.assertFalse(workflow_path.exists())

    def test_site_install_skips_unavailable_cuda_archive(self):
        for workflow_path in (DEPLOY_WORKFLOW, LINT_WORKFLOW):
            with self.subTest(workflow=workflow_path.name):
                workflow = workflow_path.read_text(encoding="utf-8")
                self.assertIn(
                    "npm install --onnxruntime-node-install-cuda=skip", workflow
                )

    def test_extracts_one_valid_skill_root(self):
        self.write_archive(self.valid_members())

        result = self.run_extractor()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(
            (self.destination / "SKILL.md").read_text(encoding="utf-8"),
            "---\nname: example-skill\n---\n",
        )
        self.assertEqual(
            (self.destination / "references" / "guide.md").read_text(
                encoding="utf-8"
            ),
            "# Guide\n",
        )
        self.assertFalse((self.destination / "example-skill").exists())

    def test_accepts_directory_entries_after_their_files(self):
        self.write_archive(
            self.valid_members()
            + [
                ("example-skill/references/", ""),
                ("example-skill/", ""),
            ]
        )

        result = self.run_extractor()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue((self.destination / "references" / "guide.md").is_file())

    def test_rejects_absolute_paths(self):
        self.assert_rejected(self.valid_members() + [("/absolute/path", "bad")])

    def test_rejects_traversal_at_any_depth(self):
        cases = ["../escape", "example-skill/references/../../escape"]
        for index, path in enumerate(cases):
            with self.subTest(path=path):
                self.archive = self.root / f"traversal-{index}.skill"
                self.destination = self.root / "output" / f"destination-{index}"
                self.assert_rejected(self.valid_members() + [(path, "bad")])

    def test_rejects_windows_drive_and_backslash_paths(self):
        cases = ["C:/example-skill/SKILL.md", "example-skill\\escape"]
        for index, path in enumerate(cases):
            with self.subTest(path=path):
                self.archive = self.root / f"windows-{index}.skill"
                self.destination = self.root / "output" / f"destination-{index}"
                self.assert_rejected(self.valid_members() + [(path, "bad")])

    def test_rejects_duplicate_zip_names(self):
        self.assert_rejected(
            self.valid_members() + [("example-skill/SKILL.md", "duplicate")]
        )

    def test_rejects_duplicate_normalized_names(self):
        self.assert_rejected(
            self.valid_members()
            + [
                ("example-skill/references/", ""),
                ("example-skill/references", "not a directory"),
            ]
        )

    def test_rejects_file_directory_conflicts(self):
        self.assert_rejected(
            self.valid_members()
            + [
                ("example-skill/assets", "file"),
                ("example-skill/assets/icon.svg", "<svg/>")
            ]
        )

    def test_rejects_symlink_members(self):
        symlink_mode = stat.S_IFLNK | 0o777
        self.assert_rejected(
            self.valid_members()
            + [("example-skill/references/link", "../../outside", symlink_mode)]
        )

    def test_rejects_unix_special_file_members(self):
        fifo_mode = stat.S_IFIFO | 0o644
        self.assert_rejected(
            self.valid_members()
            + [("example-skill/references/pipe", "", fifo_mode)]
        )

    def test_rejects_markdownlint_configuration_files(self):
        dangerous_names = (
            ".markdownlint-cli2.jsonc",
            ".markdownlint-cli2.yaml",
            ".markdownlint-cli2.cjs",
            ".markdownlint-cli2.mjs",
            ".markdownlint.jsonc",
            ".markdownlint.json",
            ".markdownlint.yaml",
            ".markdownlint.yml",
            ".markdownlint.cjs",
            ".markdownlint.mjs",
        )
        for index, name in enumerate(dangerous_names):
            with self.subTest(name=name):
                self.archive = self.root / f"config-{index}.skill"
                self.destination = self.root / "output" / f"destination-{index}"
                self.assert_rejected(
                    self.valid_members()
                    + [(f"example-skill/references/{name}", "module.exports = {}")]
                )

    def test_rejects_more_than_1000_entries(self):
        members = self.valid_members()[:1]
        members.extend(
            (f"example-skill/references/{index}.txt", "")
            for index in range(1000)
        )
        self.assert_rejected(members)

    def test_rejects_files_over_10_mib(self):
        self.assert_rejected(
            self.valid_members() + [("example-skill/assets/large.bin", b"x" * (10 * MIB + 1))]
        )

    def test_rejects_total_expansion_over_100_mib(self):
        payload = b"x" * (10 * MIB)
        members = self.valid_members()[:1]
        members.extend(
            (f"example-skill/assets/{index}.bin", payload) for index in range(10)
        )
        self.assert_rejected(members)

    def test_rejects_archives_over_20_mib(self):
        members = self.valid_members() + [
            ("example-skill/assets/archive-padding.bin", b"x" * (20 * MIB))
        ]
        self.assert_rejected(members, compression=zipfile.ZIP_STORED)

    def test_rejects_missing_skill_md(self):
        self.assert_rejected([("example-skill/references/guide.md", "# Guide\n")])

    def test_rejects_multiple_skill_md_files(self):
        self.assert_rejected(
            self.valid_members()
            + [("example-skill/references/SKILL.md", "not the root manifest")]
        )

    def test_rejects_wrong_root_name(self):
        self.assert_rejected(
            [("different-skill/SKILL.md", "---\nname: different-skill\n---\n")]
        )

    def test_rejects_files_outside_the_single_root(self):
        self.assert_rejected(self.valid_members() + [("other-root/file.txt", "bad")])

    def test_rejects_an_existing_destination(self):
        self.write_archive(self.valid_members())
        self.destination.mkdir(parents=True)
        marker = self.destination / "keep.txt"
        marker.write_text("keep", encoding="utf-8")

        result = self.run_extractor()

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Error:", result.stderr)
        self.assertEqual(marker.read_text(encoding="utf-8"), "keep")

    def test_reports_unsupported_compression_without_a_traceback(self):
        self.write_archive(self.valid_members())
        archive_data = bytearray(self.archive.read_bytes())
        for signature, method_offset in ((b"PK\x03\x04", 8), (b"PK\x01\x02", 10)):
            position = 0
            while True:
                position = archive_data.find(signature, position)
                if position == -1:
                    break
                archive_data[position + method_offset:position + method_offset + 2] = (
                    99
                ).to_bytes(2, "little")
                position += len(signature)
        self.archive.write_bytes(archive_data)

        result = self.run_extractor()

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Error:", result.stderr)
        self.assertNotIn("Traceback", result.stderr)
        self.assertFalse(self.destination.exists())

    def test_reports_an_unusable_destination_parent_without_a_traceback(self):
        self.write_archive(self.valid_members())
        blocked_parent = self.root / "blocked"
        blocked_parent.write_text("not a directory", encoding="utf-8")
        self.destination = blocked_parent / "example-skill"

        result = self.run_extractor()

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Error:", result.stderr)
        self.assertNotIn("Traceback", result.stderr)
        self.assertFalse(self.destination.exists())


if __name__ == "__main__":
    unittest.main()
