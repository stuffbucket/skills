#!/usr/bin/env python3

import importlib.util
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = (
    ROOT
    / "plugins"
    / "stuffbucket"
    / "skills"
    / "skill-creator"
    / "scripts"
    / "validate_schemas.py"
)
SPEC = importlib.util.spec_from_file_location("validate_schemas", SCRIPT)
validate_schemas = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(validate_schemas)


class FindRepoRootTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.base = Path(self.temp_dir.name).resolve()

    def test_stops_at_a_repository_with_a_git_directory(self):
        repo = self.base / "repo"
        (repo / ".git").mkdir(parents=True)
        nested = repo / "a" / "b"
        nested.mkdir(parents=True)

        self.assertEqual(validate_schemas.find_repo_root(nested), repo)

    def test_stops_at_a_worktree_whose_git_marker_is_a_file(self):
        outer = self.base / "outer"
        (outer / ".git").mkdir(parents=True)
        worktree = outer / ".claude" / "worktrees" / "feature"
        worktree.mkdir(parents=True)
        (worktree / ".git").write_text("gitdir: ../../../.git/worktrees/feature\n")
        nested = worktree / "a" / "b"
        nested.mkdir(parents=True)

        self.assertEqual(validate_schemas.find_repo_root(nested), worktree)

    def test_returns_none_without_a_git_marker(self):
        bare = self.base / "no-repo" / "child"
        bare.mkdir(parents=True)

        self.assertIsNone(validate_schemas.find_repo_root(bare))


class NoRootInvocationTests(unittest.TestCase):
    def test_reports_the_checkout_containing_the_script(self):
        result = subprocess.run(
            [sys.executable, "-I", str(SCRIPT)],
            cwd=self.enclosing_tmp(),
            capture_output=True,
            text=True,
            timeout=30,
        )

        self.assertIn(f"Validating JSON schemas in {ROOT}\n", result.stdout)

    def enclosing_tmp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        return directory.name


if __name__ == "__main__":
    unittest.main()
