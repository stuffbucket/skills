#!/usr/bin/env python3

import importlib.util
import json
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
    / "catalog"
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


class AgentPluginsManifestTests(unittest.TestCase):
    """The Agent Plugins 1.0 root plugin.json and mcp.json are schema-validated."""

    PLUGIN = {
        "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
        "name": "demo",
        "description": "Demo plugin",
        "version": "1.2.3",
        "author": {"name": "Demo", "email": "demo@example.com"},
        "license": "MIT",
        "homepage": "https://example.com",
        "repository": "https://example.com/demo.git",
        "keywords": ["demo"],
    }
    MCP = {
        "$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
        "mcpServers": {
            "demo": {"type": "stdio", "command": "node", "args": ["${PLUGIN_ROOT}/x.cjs"]}
        },
    }

    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.root = Path(self.temp_dir.name).resolve()
        (self.root / ".git").mkdir()
        self.plugin_dir = self.root / "plugins" / "demo"
        self.plugin_dir.mkdir(parents=True)

    def write(self, name, data):
        (self.plugin_dir / name).write_text(json.dumps(data), encoding="utf-8")

    def run_validator(self):
        return subprocess.run(
            [sys.executable, "-I", str(SCRIPT), str(self.root)],
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )

    def test_repository_manifests_are_discovered(self):
        rels = {
            str(path.relative_to(ROOT))
            for _, path, _ in validate_schemas.discover_files(ROOT)
        }
        self.assertIn("plugins/stuffbucket/plugin.json", rels)
        self.assertIn("plugins/stuffbucket/mcp.json", rels)
        self.assertIn("plugins/stuffbucket/.mcp.json", rels)

    def test_valid_agent_plugins_manifests_pass(self):
        self.write("plugin.json", self.PLUGIN)
        self.write("mcp.json", self.MCP)
        result = self.run_validator()
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertIn("PASS  plugins/demo/plugin.json", result.stdout)
        self.assertIn("PASS  plugins/demo/mcp.json", result.stdout)

    def test_invalid_agent_plugins_manifests_fail(self):
        cases = (
            ("plugin.json", {k: v for k, v in self.PLUGIN.items() if k != "name"}),
            ("plugin.json", {**self.PLUGIN, "$schema": "https://example.com/other.json"}),
            ("plugin.json", {**self.PLUGIN, "version": "one"}),
            ("plugin.json", {**self.PLUGIN, "repository": {"url": "x"}}),
            ("plugin.json", {**self.PLUGIN, "unexpected": True}),
            ("mcp.json", {k: v for k, v in self.MCP.items() if k != "$schema"}),
            ("mcp.json", {**self.MCP, "mcpServers": {}}),
            ("mcp.json", {**self.MCP, "mcpServers": {"demo": {"type": "stdio"}}}),
        )
        for name, data in cases:
            with self.subTest(name=name, data=data):
                for other in ("plugin.json", "mcp.json"):
                    self.write(other, self.PLUGIN if other == "plugin.json" else self.MCP)
                self.write(name, data)
                result = self.run_validator()
                self.assertNotEqual(result.returncode, 0, result.stdout)
                self.assertIn(f"FAIL  plugins/demo/{name}", result.stdout)


if __name__ == "__main__":
    unittest.main()
