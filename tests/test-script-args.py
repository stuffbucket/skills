#!/usr/bin/env python3
"""Positional-argument contract for the repository's `pnpm run` scripts.

pnpm 12 forwards a literal `--` to the script, so `pnpm run new -- my-skill`
runs `init_skill.py -- my-skill`. npm stripped that separator; pnpm does not.

Invariants:
  - init_skill.py, package_skill.py, quick_validate.py, and build-index.js
    accept one optional leading literal `--` and otherwise behave as if it
    were absent
  - no skill directory named `--` (or any non-kebab-case name) is created
  - build-index.js never treats a flag as the catalog root, never rewrites the
    index with zero skills, and fails closed on unknown flags, missing roots,
    and extra positionals without touching the index
  - the real pnpm binary forwards `--`, and the scripts tolerate it end to end
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CREATOR = ROOT / "plugins" / "stuffbucket" / "catalog" / "skill-creator" / "scripts"
INIT = CREATOR / "init_skill.py"
PACKAGE = CREATOR / "package_skill.py"
VALIDATE = CREATOR / "quick_validate.py"
BUILD_INDEX = ROOT / "plugins" / "stuffbucket" / "router" / "scripts" / "build-index.js"
SAMPLE_SKILL = ROOT / "plugins" / "stuffbucket" / "catalog" / "file-management-skill"
SAMPLE_SKILL_NAME = SAMPLE_SKILL.name


def python(script, *args, cwd=None):
    return subprocess.run(
        [sys.executable, "-I", str(script), *args],
        cwd=cwd,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )


def node(script, *args, cwd=None):
    return subprocess.run(
        ["node", str(script), *args],
        cwd=cwd,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )


class TempDirTestCase(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.tmp = Path(scratch.name).resolve()


def sandbox_init(base):
    """Copy init_skill.py into a sandbox whose default skills root is inside it.

    init_skill.py falls back to the nearest ancestor holding package.json and
    plugins/stuffbucket/catalog, so a misparsed name lands in the sandbox, never
    in this checkout.
    """
    base.mkdir(parents=True)
    (base / "package.json").write_text("{}\n")
    default = base / "plugins" / "stuffbucket" / "catalog"
    default.mkdir(parents=True)
    script = base / "scripts" / "init_skill.py"
    script.parent.mkdir()
    shutil.copy2(INIT, script)
    return script, default


class InitSkillArgsTests(TempDirTestCase):
    def setUp(self):
        super().setUp()
        self.script, self.default = sandbox_init(self.tmp / "sandbox")
        self.target = self.tmp / "target"
        self.target.mkdir()

    def created(self):
        return sorted(p.name for p in self.default.iterdir()) + sorted(
            p.name for p in self.target.iterdir()
        )

    def test_leading_separator_is_ignored(self):
        result = python(self.script, "--", "zz-probe", "--path", str(self.target))
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue((self.target / "zz-probe" / "SKILL.md").is_file())
        self.assertEqual(self.created(), ["zz-probe"])

    def test_leading_separator_uses_the_default_root(self):
        result = python(self.script, "--", "zz-probe")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue((self.default / "zz-probe" / "SKILL.md").is_file())
        self.assertEqual(self.created(), ["zz-probe"])

    def test_separator_is_never_a_skill_name(self):
        for argv in (["--", "--path", str(self.target)], ["--", "--", "zz-probe"], ["--"]):
            with self.subTest(argv=argv):
                result = python(self.script, *argv)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(self.created(), [])

    def test_unknown_flags_and_bad_names_fail_closed(self):
        for argv in (
            ["--bogus", "--path", str(self.target)],
            ["Not_Kebab", "--path", str(self.target)],
            ["zz-probe", "--path", str(self.target), "extra"],
            ["zz-probe", "--path"],
            ["zz-probe", "--bogus"],
        ):
            with self.subTest(argv=argv):
                result = python(self.script, *argv)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(self.created(), [])

    def test_next_steps_use_the_pnpm_12_form(self):
        result = python(self.script, "zz-probe", "--path", str(self.target))
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertIn(f"pnpm run package {self.target / 'zz-probe'}", result.stdout)
        self.assertNotIn(" -- ", result.stdout)


class QuickValidateArgsTests(TempDirTestCase):
    def test_leading_separator_validates_the_named_skill(self):
        result = python(VALIDATE, "--", str(SAMPLE_SKILL))
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("Skill is valid!", result.stdout)

    def test_unknown_flags_fail_closed(self):
        for argv in (["--bogus"], ["--", "--bogus"], ["--", "--", str(SAMPLE_SKILL)]):
            with self.subTest(argv=argv):
                result = python(VALIDATE, *argv)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Usage", result.stdout)


class PackageSkillArgsTests(TempDirTestCase):
    def test_leading_separator_packages_the_named_skill(self):
        result = python(PACKAGE, "--", str(SAMPLE_SKILL), str(self.tmp))
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        archive = self.tmp / f"{SAMPLE_SKILL_NAME}.skill"
        self.assertTrue(archive.is_file())
        with zipfile.ZipFile(archive) as bundle:
            self.assertIn(f"{SAMPLE_SKILL_NAME}/SKILL.md", bundle.namelist())

    def test_unknown_flags_fail_closed(self):
        for argv in (["--bogus"], ["--", "--bogus"], ["--", "--", str(SAMPLE_SKILL)], ["--"]):
            with self.subTest(argv=argv):
                result = python(PACKAGE, *argv, cwd=self.tmp)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(list(self.tmp.glob("*.skill")), [])


class BuildIndexArgsTests(TempDirTestCase):
    """build-index.js run from a sandboxed copy of the repository layout."""

    def setUp(self):
        super().setUp()
        router = self.tmp / "plugins" / "stuffbucket" / "router"
        (router / "scripts").mkdir(parents=True)
        self.script = router / "scripts" / "build-index.js"
        shutil.copy2(BUILD_INDEX, self.script)
        catalog = self.tmp / "plugins" / "stuffbucket" / "catalog"
        catalog.mkdir()
        demo = catalog / "demo"
        demo.mkdir()
        (demo / "SKILL.md").write_text("---\nname: demo\ndescription: Demo skill\n---\n\nBody\n")
        self.index = router / "index.json"
        built = node(self.script, cwd=self.tmp)
        self.assertEqual(built.returncode, 0, built.stdout + built.stderr)
        self.before = self.index.read_bytes()
        self.assertEqual(json.loads(self.before)["count"], 1)

    def assertIndexUntouched(self):
        self.assertEqual(self.index.read_bytes(), self.before)

    def test_leading_separator_before_check_is_tolerated(self):
        result = node(self.script, "--", "--check", cwd=self.tmp)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("up to date: 1 skills", result.stdout)
        self.assertIndexUntouched()

    def test_bare_separator_never_writes_a_zero_skill_index(self):
        result = node(self.script, "--", cwd=self.tmp)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIndexUntouched()

    def test_leading_separator_before_root_is_tolerated(self):
        result = node(self.script, "--", str(self.tmp), "--check", cwd=ROOT)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIndexUntouched()

    def test_unknown_flags_fail_closed(self):
        for argv in (
            ["--bogus"],
            ["--", "--bogus"],
            ["--", "--"],
            ["--check", "--"],
            ["-c"],
        ):
            with self.subTest(argv=argv):
                result = node(self.script, *argv, cwd=self.tmp)
                self.assertNotEqual(result.returncode, 0, result.stdout)
                self.assertIn("Usage", result.stderr)
                self.assertIndexUntouched()

    def test_bad_roots_fail_closed(self):
        empty = self.tmp / "not-a-catalog"
        empty.mkdir()
        for argv in (
            [str(self.tmp / "missing")],
            [str(empty)],
            [str(self.tmp), str(self.tmp)],
        ):
            with self.subTest(argv=argv):
                result = node(self.script, *argv, cwd=self.tmp)
                self.assertNotEqual(result.returncode, 0, result.stdout)
                self.assertIndexUntouched()

    def test_build_refuses_to_write_an_empty_catalog(self):
        shutil.rmtree(self.tmp / "plugins" / "stuffbucket" / "catalog" / "demo")
        result = node(self.script, cwd=self.tmp)
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertIn("no skills", result.stderr)
        self.assertIndexUntouched()


@unittest.skipUnless(shutil.which("pnpm"), "pnpm is not installed")
class RealPnpmForwardingTests(TempDirTestCase):
    """Drive the scripts through the real pnpm binary to reproduce its argv."""

    def setUp(self):
        super().setUp()
        self.project = self.tmp / "project"
        self.project.mkdir()
        init, self.default = sandbox_init(self.tmp / "sandbox")
        self.skills = self.tmp / "skills"
        self.skills.mkdir()
        scripts = {
            "argv": f"{sys.executable} -I -c \"import json,sys; print(json.dumps(sys.argv[1:]))\"",
            "new": f"{sys.executable} -I {init}",
            "validate:one": f"{sys.executable} -I {VALIDATE}",
            "package": f"{sys.executable} -I {PACKAGE}",
        }
        (self.project / "package.json").write_text(
            json.dumps({"name": "argv-probe", "private": True, "scripts": scripts})
        )

    def pnpm(self, *args):
        env = {k: v for k, v in os.environ.items() if not k.startswith(("npm_", "PNPM_"))}
        return subprocess.run(
            ["pnpm", "--silent", "run", *args],
            cwd=self.project,
            env=env,
            capture_output=True,
            text=True,
            timeout=120,
            check=False,
        )

    def test_pnpm_forwards_a_literal_separator(self):
        result = self.pnpm("argv", "--", "my-skill")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout.strip().splitlines()[-1]), ["--", "my-skill"])

    def test_documented_and_legacy_forms_scaffold_the_same_skill(self):
        for args, name in (
            (("new", "zz-plain", "--path", str(self.skills)), "zz-plain"),
            (("new", "--", "zz-legacy", "--path", str(self.skills)), "zz-legacy"),
        ):
            with self.subTest(args=args):
                result = self.pnpm(*args)
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                self.assertTrue((self.skills / name / "SKILL.md").is_file())
        self.assertEqual(sorted(p.name for p in self.skills.iterdir()), ["zz-legacy", "zz-plain"])
        self.assertEqual(list(self.default.iterdir()), [])

    def test_documented_and_legacy_forms_validate_and_package(self):
        for prefix in ((), ("--",)):
            with self.subTest(prefix=prefix):
                result = self.pnpm("validate:one", *prefix, str(SAMPLE_SKILL))
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                out = self.tmp / ("legacy" if prefix else "plain")
                result = self.pnpm("package", *prefix, str(SAMPLE_SKILL), str(out))
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                self.assertTrue((out / f"{SAMPLE_SKILL_NAME}.skill").is_file())


if __name__ == "__main__":
    unittest.main()
