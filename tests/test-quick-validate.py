#!/usr/bin/env python3

import contextlib
import importlib.util
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
VALIDATOR_PATH = (
    ROOT
    / "plugins"
    / "stuffbucket"
    / "catalog"
    / "skill-creator"
    / "scripts"
    / "quick_validate.py"
)
SPEC = importlib.util.spec_from_file_location("quick_validate", VALIDATOR_PATH)
quick_validate = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(quick_validate)


class QuickValidateContractTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.root = Path(self.temp_dir.name)
        self.lint_patch = mock.patch.object(
            quick_validate, "lint_markdown_files", return_value=[]
        )
        self.lint_patch.start()
        self.addCleanup(self.lint_patch.stop)

    def write_skill(
        self,
        directory_name="example-skill",
        *,
        name=None,
        description="Does useful work when an example skill is requested.",
        extra_frontmatter="",
        body="# Example skill\n",
        parent=None,
    ):
        skill_dir = (parent or self.root) / directory_name
        skill_dir.mkdir(parents=True)
        if name is None:
            name = directory_name
        skill_dir.joinpath("SKILL.md").write_text(
            "---\n"
            f"name: {name}\n"
            f"description: {description}\n"
            f"{extra_frontmatter}"
            "---\n\n"
            f"{body}",
            encoding="utf-8",
        )
        return skill_dir

    def assert_invalid(self, skill_dir, message_fragment):
        valid, message = quick_validate.validate_skill(skill_dir)
        self.assertFalse(valid)
        self.assertIn(message_fragment, message)

    def test_rejects_empty_name(self):
        skill = self.write_skill(name="")
        self.assert_invalid(skill, "Name cannot be empty")

    def test_rejects_empty_description(self):
        skill = self.write_skill(description="")
        self.assert_invalid(skill, "Description cannot be empty")

    def test_validation_does_not_depend_on_optional_pyyaml(self):
        skill = self.write_skill()

        class UnexpectedYaml:
            @staticmethod
            def safe_load(_text):
                raise AssertionError("optional PyYAML parser was used")

        with mock.patch.object(quick_validate, "yaml", UnexpectedYaml):
            valid, message = quick_validate.validate_skill(skill)

        self.assertTrue(valid, message)

    def test_rejects_unquoted_colon_space_in_plain_scalar(self):
        skill = self.write_skill(
            description="Routes requests. USE FOR: matching examples."
        )
        self.assert_invalid(skill, "Invalid YAML in frontmatter")

    def test_decodes_escaped_double_quotes_in_quoted_scalar(self):
        skill = self.write_skill(description='"Uses \\"quoted\\" text."')
        frontmatter = quick_validate.parse_frontmatter(
            skill.joinpath("SKILL.md").read_text(encoding="utf-8")
        )

        self.assertEqual(frontmatter["description"], 'Uses "quoted" text.')

    def test_rejects_name_that_differs_from_directory(self):
        skill = self.write_skill(name="different-name")
        self.assert_invalid(skill, "must match directory name")

    def test_rejects_name_longer_than_64_characters(self):
        name = "a" * 65
        skill = self.write_skill(directory_name=name)
        self.assert_invalid(skill, "Maximum is 64")

    def test_rejects_description_longer_than_1024_characters(self):
        skill = self.write_skill(description="d" * 1025)
        self.assert_invalid(skill, "Maximum is 1024")

    def test_accepts_flat_string_metadata_without_pyyaml(self):
        skill = self.write_skill(
            extra_frontmatter="metadata:\n  author: stuffbucket\n  version: 1.0.0\n"
        )
        valid, message = quick_validate.validate_skill(skill)
        self.assertTrue(valid, message)

    def test_rejects_non_mapping_or_non_string_metadata(self):
        cases = {
            "list": "metadata:\n  - item\n",
            "nested value": "metadata:\n  owner:\n    name: team\n",
            "numeric value": "metadata:\n  version: 1\n",
            "decimal value": "metadata:\n  score: 1.5\n",
        }
        for label, metadata in cases.items():
            with self.subTest(label=label):
                case_root = self.root / label.replace(" ", "-")
                case_root.mkdir()
                skill = self.write_skill(
                    extra_frontmatter=metadata,
                    parent=case_root,
                )
                self.assert_invalid(skill, "Metadata must be a flat string map")

    def test_rejects_allowed_tools_that_is_not_a_string(self):
        skill = self.write_skill(extra_frontmatter="allowed-tools:\n  - Read\n")
        self.assert_invalid(skill, "Allowed-tools must be a whitespace-delimited string")

    def test_detects_duplicate_names_across_nested_skill_roots(self):
        self.write_skill(parent=self.root / "plugin-a" / "skills")
        self.write_skill(parent=self.root / "plugin-b" / "skills")

        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            valid = quick_validate.validate_all_skills(self.root)

        self.assertFalse(valid)
        self.assertIn("Duplicate skill name 'example-skill'", output.getvalue())

    def test_accepts_existing_resource_links_and_inline_code(self):
        body = """# Resources

- Run `scripts/run.py`.
- Read [the guide](references/guide.md).
- Copy `assets/icon.svg`.
- Start from [the template](templates/config.json).
"""
        skill = self.write_skill(body=body)
        resources = {
            "scripts/run.py": "print('ok')\n",
            "references/guide.md": "# Guide\n",
            "assets/icon.svg": "<svg/>\n",
            "templates/config.json": "{}\n",
        }
        for relative_path, content in resources.items():
            target = skill / relative_path
            target.parent.mkdir(exist_ok=True)
            target.write_text(content, encoding="utf-8")

        valid, message = quick_validate.validate_skill(skill)
        self.assertTrue(valid, message)

    def test_rejects_missing_referenced_resource(self):
        skill = self.write_skill(body="Read [the guide](references/missing.md).\n")
        self.assert_invalid(skill, "references/missing.md")

    def test_rejects_absolute_or_backslash_resource_paths(self):
        cases = {
            "absolute": "Read [the guide](/references/secret.md).\n",
            "backslash": "Read `references\\secret.md`.\n",
        }
        for label, body in cases.items():
            with self.subTest(label=label):
                case_root = self.root / label
                case_root.mkdir()
                skill = self.write_skill(body=body, parent=case_root)
                self.assert_invalid(skill, "Invalid resource reference")

    def test_ignores_resource_placeholders_and_url_paths(self):
        body = """# Conventions

Use `assets/deploy.<pm>.yml` for package-manager variants.
Built applications may request `/assets/*` URLs.
"""
        skill = self.write_skill(body=body)
        valid, message = quick_validate.validate_skill(skill)
        self.assertTrue(valid, message)

    def test_ignores_resource_paths_inside_fenced_examples(self):
        body = """# Example

```sh
python scripts/not-shipped.py
```
"""
        skill = self.write_skill(body=body)
        valid, message = quick_validate.validate_skill(skill)
        self.assertTrue(valid, message)


class QuickValidateMarkdownSafetyTests(unittest.TestCase):
    def test_markdown_lint_does_not_import_skill_configuration(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            skill = Path(temp_dir) / "example-skill"
            skill.mkdir()
            skill.joinpath("SKILL.md").write_text("# Example\n", encoding="utf-8")
            sentinel = Path(temp_dir) / "executed.txt"
            skill.joinpath(".markdownlint-cli2.cjs").write_text(
                "require('node:fs').writeFileSync("
                f"{json.dumps(str(sentinel))}, 'executed');\nmodule.exports = {{}};\n",
                encoding="utf-8",
            )
            executable_path = str(ROOT / "node_modules" / ".bin")
            path = os.pathsep.join((executable_path, os.environ.get("PATH", "")))

            with mock.patch.dict(os.environ, {"PATH": path}):
                quick_validate.lint_markdown_files(skill)

            self.assertFalse(sentinel.exists())


if __name__ == "__main__":
    unittest.main()
