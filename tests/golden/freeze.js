#!/usr/bin/env node
"use strict";

// Freeze the JavaScript router's observable behaviour into the golden corpus.
//
//   mise exec -- node tests/golden/freeze.js            # fixture + cases + expected
//   mise exec -- node tests/golden/freeze.js --expected # re-record expected only
//
// Steps:
//   1. fixture  Rebuild tests/golden/root/ (plugin layout) from the repository:
//               plugin.json and both router indexes verbatim, real skill
//               directories for REAL_SKILLS, a short deterministic stub SKILL.md
//               for every other indexed skill, and golden-only scripts/assets in
//               noodle-meditate.
//   2. cases    Regenerate tests/golden/cases.jsonl deterministically from the
//               frozen fixture index plus the hand-written lists below.
//   3. expected Replay every case against the server named by
//               STUFFBUCKET_MCP_CMD (default: the committed plugin launcher)
//               and write tests/golden/expected.jsonl.
//
// cases.jsonl + expected.jsonl are the regression spec; re-freezing is a
// deliberate spec change, reviewed as a diff of expected.jsonl.

const { Buffer } = require("buffer");
const fs = require("fs");
const path = require("path");
const h = require("./harness");

const REAL_SKILLS = [
  "colima-docker-setup", // assets/*.yaml, references/, scripts/setup.sh (retrieval only)
  "noodle-meditate", // real scripts/snapshot.sh + golden-only extras
  "noodle-unslop", // references/patterns.md, LICENSE.txt outside resource roots
  "poteto-bug-fix", // explicit-routing skill with its real body
  "react", // family root
  "skill-creator", // real .py/.mjs scripts and JSON references
  "tauri-commands", // templates/
];

// ---------------------------------------------------------------------------
// 1. Fixture
// ---------------------------------------------------------------------------

const SOURCE_PLUGIN = path.join(h.REPO_ROOT, "plugins", "stuffbucket");
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

const GOLDEN_FILES = {
  "assets/golden-pixel.png": PNG_1X1,
  "assets/golden-upper.PNG": PNG_1X1,
  "assets/golden-blob.dat": Buffer.from(Array.from({ length: 256 }, (_, i) => i)),
  "assets/golden-text.dat": "plain text behind an unknown extension\n",
  "assets/golden-utf8.txt": "Ünïcödé — em dash, emoji 🚀, CJK 漢字\n",
  "assets/golden-empty.txt": "",
  "assets/golden-invalid-utf8.log": Buffer.from([0x61, 0x62, 0x63, 0xff, 0xfe, 0x0a]),
  "assets/golden-bom.txt": Buffer.concat([
    Buffer.from([0xef, 0xbb, 0xbf]),
    Buffer.from("BOM-prefixed text\n"),
  ]),
  "assets/golden.svg":
    '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1"/></svg>\n',
  "assets/golden.wasm": Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
  "assets/golden-ascii.pdf": "%PDF-1.4 ascii-only content with a known binary MIME type\n",
  "assets/golden-nul.txt": "before\u0000after\n",
  "assets/golden (1)!&'+,;=@$~.bin": Buffer.from([0x01, 0x02, 0x03, 0x80]),
  "assets/nested/deeper/golden-deep.json": '{ "deep": true }\n',
  "references/golden-reference.md": "# Golden reference\n\nA golden-only reference file.\n",
  "scripts/golden-echo.sh": [
    "#!/bin/sh",
    "# Golden-corpus helper: echo arguments and the working directory name.",
    "printf 'argc=%s\\n' \"$#\"",
    "for arg in \"$@\"; do printf '[%s]\\n' \"$arg\"; done",
    "printf 'cwd=%s\\n' \"$(basename \"$(pwd -P)\")\"",
    "if [ -f SKILL.md ]; then printf 'SKILL.md present\\n'; fi",
    "printf 'stderr line\\n' >&2",
    "",
  ].join("\n"),
  "scripts/golden-echo.bash": [
    "#!/bin/sh",
    "# Golden-corpus helper: .bash resources run through sh as well.",
    "printf 'bash-ext argc=%s first=[%s]\\n' \"$#\" \"${1:-}\"",
    "",
  ].join("\n"),
  "scripts/golden-fail.sh": [
    "#!/bin/sh",
    "# Golden-corpus helper: partial output, stderr detail, exit 3.",
    "printf 'partial output\\n'",
    "printf 'failure detail\\n' >&2",
    "exit 3",
    "",
  ].join("\n"),
  "scripts/golden-signal.sh": [
    "#!/bin/sh",
    "# Golden-corpus helper: terminate by SIGTERM.",
    "printf 'before signal\\n'",
    "kill -TERM $$",
    "",
  ].join("\n"),
  "scripts/golden-bytes.sh": [
    "#!/bin/sh",
    "# Golden-corpus helper: emit invalid UTF-8 on stdout and stderr.",
    "printf 'ok \\377\\376 end\\n'",
    "printf 'err \\303\\n' >&2",
    "",
  ].join("\n"),
  "scripts/golden_echo.py": [
    "#!/usr/bin/env python3",
    '"""Golden-corpus helper: echo arguments as ASCII-escaped JSON."""',
    "import json",
    "import os",
    "import sys",
    "",
    "sys.stdout.write(json.dumps({\"argv\": sys.argv[1:], \"cwd\": os.path.basename(os.getcwd())}, sort_keys=True) + \"\\n\")",
    "sys.stderr.write(\"python stderr\\n\")",
    "sys.exit(5 if \"--exit-5\" in sys.argv[1:] else 0)",
    "",
  ].join("\n"),
  "scripts/golden-echo.mjs": [
    "#!/usr/bin/env node",
    "// Golden-corpus helper: echo arguments from an ES module.",
    'import path from "node:path";',
    'import process from "node:process";',
    "",
    "process.stdout.write(",
    "  JSON.stringify({ argv: process.argv.slice(2), cwd: path.basename(process.cwd()), esm: true }) + \"\\n\",",
    ");",
    'process.exitCode = process.argv.includes("--exit-7") ? 7 : 0;',
    "",
  ].join("\n"),
  "scripts/golden-echo.js": [
    "#!/usr/bin/env node",
    '"use strict";',
    "// Golden-corpus helper: echo arguments from a CommonJS script.",
    'const path = require("path");',
    "",
    "process.stdout.write(",
    "  JSON.stringify({ argv: process.argv.slice(2), cwd: path.basename(process.cwd()), cjs: true }) + \"\\n\",",
    ");",
    "",
  ].join("\n"),
  "scripts/golden-echo.cjs": [
    "#!/usr/bin/env node",
    "/* global process */",
    '"use strict";',
    "// Golden-corpus helper: .cjs resources run with node.",
    'const path = require("path");',
    "",
    'process.stdout.write(`cjs-ext ${process.argv.length - 2} ${path.basename(process.cwd())}\\n`);',
    "",
  ].join("\n"),
  "scripts/golden-unsupported.rb": "# Golden-corpus helper: unsupported interpreter.\nputs 'never runs'\n",
};

function stubSkill(skill) {
  return [
    "---",
    `name: ${skill.name}`,
    `description: ${JSON.stringify(skill.description)}`,
    "---",
    "",
    `# ${skill.name}`,
    "",
    `Golden-corpus stub for \`${skill.id}\`. The real instructions are not needed to freeze router behaviour.`,
    "",
  ].join("\n");
}

function buildFixture() {
  const out = h.FIXTURE_DIR;
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, "router"), { recursive: true });
  fs.copyFileSync(path.join(SOURCE_PLUGIN, "plugin.json"), path.join(out, "plugin.json"));
  for (const file of ["index.json", "semantic-index.json"]) {
    fs.copyFileSync(path.join(SOURCE_PLUGIN, "router", file), path.join(out, "router", file));
  }

  const index = JSON.parse(fs.readFileSync(path.join(out, "router", "index.json"), "utf8"));
  for (const skill of index.skills) {
    const name = skill.path.split("/").pop();
    const dest = path.join(out, "catalog", name);
    if (REAL_SKILLS.includes(name)) {
      fs.cpSync(path.join(SOURCE_PLUGIN, "catalog", name), dest, {
        recursive: true,
        filter: (src) => !/(^|[\\/])(__pycache__|\.DS_Store|node_modules)$/.test(src),
      });
    } else {
      fs.mkdirSync(dest, { recursive: true });
      fs.writeFileSync(path.join(dest, "SKILL.md"), stubSkill(skill));
    }
  }

  const resourceSkill = path.join(out, "catalog", h.RESOURCE_SKILL);
  for (const [rel, content] of Object.entries(GOLDEN_FILES)) {
    const file = path.join(resourceSkill, ...rel.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  return index;
}

// ---------------------------------------------------------------------------
// 2. Cases
// ---------------------------------------------------------------------------

const STEM_QUERIES = [
  "signing", "signed", "sign", "signs", "signature", "signatures",
  "refactoring", "refactored", "refactor", "refactors",
  "publishing", "published", "publish", "publisher",
  "testing", "tested", "tests", "test",
  "debugging", "debugged", "debug",
  "bundling", "bundled", "bundles", "bundle",
  "notifications", "notifying", "notification",
  "animations", "animating", "animated",
  "optimization", "optimizing", "optimized", "optimizes",
  "commits", "committing", "committed",
  "reviewing", "reviewed", "reviews",
  "capabilities", "permissions", "permissioned",
  "scheduling", "scheduled",
  "streams", "streaming", "streamed",
  "updates", "updating", "updater",
  "installation", "installing", "installed",
  "configuration", "configuring", "configured",
  "relational", "conditional", "readiness", "dependencies",
  "typesetting", "colorizing", "harmonizing", "visualization",
];

const TYPO_QUERIES = [
  "taurii", "tuari", "tarui windows", "splashscren", "splsh screen", "refactr",
  "colima doker", "docekr", "gti workflow", "comit message", "notarise", "notarize",
  "typografy", "colourize", "colorise", "accesibility", "perfomance", "javscript",
  "sidcar", "updatr", "webdriverio", "playwrite", "sqlite3", "postgress",
  "trey menu", "vibrancey", "transparancy", "deeplink", "dep link", "ghosty",
];

const NATURAL_QUERIES = [
  "how do I sign and notarize my macOS desktop app for distribution",
  "Fix a failing unit test in a small JavaScript function",
  "add a splash screen while my tauri app loads its backend",
  "publish a vite site to github pages with a custom domain",
  "my react components re-render too often and feel slow",
  "set up docker on an apple silicon mac without docker desktop",
  "write a conventional commit message for these staged changes",
  "review this pull request for correctness bugs and style issues",
  "make the interface feel calmer and less visually noisy please",
  "choose a font pairing and type scale for a documentation site",
  "stream progress events from rust to the frontend in real time",
  "handle errors from tauri commands as typed discriminated unions",
  "bundle a node.js sidecar binary with my desktop application",
  "configure content security policy for a tauri webview window",
  "detect drift between the generated code and the source of truth",
  "create a new agent skill with frontmatter and validate it",
  "evaluate whether my skill triggers on the right prompts",
  "install the azure cli and log in to my subscription",
  "remove formulaic AI writing from this pull request description",
  "clean up stale git worktrees after merging the branch",
  "investigate a performance regression in production traces",
  "add a system tray icon with a context menu that updates",
  "store user settings persistently across application restarts",
  "query a sqlite database from the tauri frontend with migrations",
  "open external links and register a custom url scheme handler",
  "run end to end tests with webdriver against the built app",
  "check built HTML for accessibility and color token drift",
  "plan a multi phase refactor with verification gates between steps",
  "convert a figma make export into a vite react project",
  "what is the difference between tauri v1 and v2 configuration",
  "I want to make my app window transparent with macOS vibrancy",
  "Generate a GitHub Actions workflow that builds installers for every platform and uploads release artifacts",
  "The quick brown fox jumps over the lazy dog while the tauri updater checks github releases for signed manifests",
  "please help me ship this feature end to end including tests, docs, a pull request, and babysitting CI until it merges",
  "colors", "color palette contrast", "dark mode theme tokens", "onboarding first run empty states",
  "keyboard shortcuts", "window menu bar app", "local llm", "kubernetes helm chart deployment",
];

// Substrings at Bitap chunk boundaries: Fuse splits patterns longer than 32
// UTF-16 code units into 32-unit chunks.
const BOUNDARY_SOURCES = [
  "configure the tauri updater with github releases and signing keys for every platform",
  "design typography rules for readable long form documentation pages",
  "react composition patterns for compound components and render props",
  "colima docker buildx compose setup on apple silicon macs",
  "boundary drift detection between generated artifacts and their seeds",
];
const BOUNDARY_LENGTHS = [31, 32, 33, 34, 63, 64, 65];

const UNICODE_QUERIES = [
  "Tauri—Windows splashscreen", "tauri – windows", "TAURI WINDOWS", "TaUrI SeCuRiTy",
  "café design", "naïve colour", "ＴＡＵＲＩ", "🚀 deploy pages",
  "deploy 🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀 pages to github",
  "🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀 tauri",
  "İnstall azure", "STRASSE straße", "日本語 typography", "Ωmega design",
  "\u00a0tauri\u00a0windows\u00a0", "tauri\u2003windows", "tauri\u200bwindows",
  "design\u3000polish", "ﬁle management", "tauri\r\nwindows", "de\u0301sign", "DESIGN—TYPESET",
  "Ⅻ", "ǅesign",
];

const WHITESPACE_QUERIES = ["", " ", "   ", "\t", "\n", " git ", "\tgit\t", "git  workflow"];

const SPECIAL_QUERIES = [
  "c++", "a.b", "(tauri)", "[", "]", "*", "\\", "tauri|react", "^design$", "!git", "=git",
  "'git", "\"git\"", "git$", "#", "@tauri-apps/api", "tauri.conf.json", "$1", "?", "%", "{}",
  "x86_64", "v1v2", "v1 v2", "2", "42", "0", "-", "--", "_", ",", "tauri,react", "tauri-", "-tauri",
  "a", "ab", "abc", "abcd", "tauri/tauri-updater", "general/git-workflow-skill", "design/",
  "plugin:my-plugin/cmd_name", "`invoke`", "<script>", "a&b",
];

const EXPLICIT_QUERIES = [
  "poteto", "Poteto", "use poteto mode", "Use Poteto mode to ship a change", "poteto bug fix",
  "bug fix", "poteto-bug-fix", "poteto shipping", "shipping", "poteto autopilot full",
  "autopilot", "poteto mode autopilot", "poteto worktree cleanup", "mode", "poteto-mode",
  "POTETO MODE", "pot", "poteto123", "poteto trace forensics and runtime forensics",
];

const FRAGMENT_QUERIES = [
  "splash", "titleb", "vibran", "noti", "sidec", "colo", "typo", "unsl", "rumin",
  "worktr", "hillcl", "babys", "isol", "capab", "csp", "ipc", "e2e", "mock", "sql",
];

const LIST_NAMESPACE_CASES = [
  { namespaces: ["react"] },
  { namespaces: ["tauri"] },
  { namespaces: ["design", "react"] },
  { namespaces: ["general"] },
  { namespaces: ["skills", "pages", "boundary"] },
  { namespaces: "react, design" },
  { namespaces: " React " },
  { namespaces: ["REACT"] },
  { namespaces: ["react", "react"] },
  { namespaces: [] },
  { namespaces: [""] },
  { namespaces: ["  "] },
  { namespaces: ["unknown"] },
  { namespaces: ["react", "nope", "zzz"] },
  { namespaces: [1] },
  { namespaces: {} },
  { namespaces: null },
  { namespaces: "" },
  { namespaces: "   " },
  { namespaces: 7 },
  { query: "performance", namespaces: ["react", "design"] },
  { query: "signing", namespaces: ["tauri"] },
  { query: "signing", namespaces: ["general"] },
  { query: "git", namespaces: ["design"] },
  { query: "poteto mode", namespaces: ["general"] },
  { query: "bug fix", namespaces: ["general"] },
  { query: "windows", namespaces: "tauri" },
  { query: "xyzzy", namespaces: ["react"] },
  { query: "react", namespaces: ["unknown"] },
  { query: "", namespaces: ["pages"] },
];

const LIST_ARGUMENT_CASES = [
  { query: 123 },
  { query: null },
  { query: true },
  { query: ["git"] },
  { query: {} },
  { query: "git", extra: true },
  { unexpected: "value" },
];

const GET_FUZZY_NAMES = [
  "file-management", "tauri-windows-splash", "noodle", "design-type", "tauri-bundling-macos",
  "pages-", "boundary-d", "react-", "skill", "poteto", "poteto-auto", "tauri-", "design",
  "git-workflow-skill-extra", "react-composition-patterns", "design-colorize-v2",
  "splashscreen", "macos signing", "git workflow", "colima", "docker", "azure", "unslop",
  "meditate", "ruminate", "refactoring", "e2e tests webdriver", "custom titlebar", "deep link",
  "sql database", "updater", "tray", "sidecar", "isolation", "capabilities", "csp",
  "typography", "color", "animations", "onboarding", "noise model", "drift", "trusted publishing",
  "ghostty", "code review", "testing", "taurii", "git-workflw-skill", "noodel-unslop",
  "desgin-polish", "reakt", "colmia", "splashscren",
  "how to add a splash screen to my tauri window",
  "tauri-windows-transparency-vibrancy-extra-long-name",
  "tauri—commands", "İnstall", "xyzzy", "qqqqqqqqqqqq", "😀",
];

const GET_ARGUMENT_CASES = [
  {},
  { name: "" },
  { name: "   " },
  { name: 5 },
  { name: null },
  { name: "  GIT-WORKFLOW-SKILL  " },
  { name: "Tauri-Commands" },
  { name: "Tauri/Tauri-Commands" },
  { name: " general/git-workflow-skill " },
  { name: "react/git-workflow-skill" },
  { name: "unknown/git-workflow-skill" },
  { name: "a/b/c" },
  { name: "/x" },
  { name: "x/" },
  { name: "git-workflow-skill", namespace: "general" },
  { name: "git-workflow-skill", namespace: "react" },
  { name: "git-workflow-skill", namespace: "unknown" },
  { name: "git-workflow-skill", namespace: "" },
  { name: "git-workflow-skill", namespace: "  " },
  { name: "git-workflow-skill", namespace: 5 },
  { name: "git-workflow-skill", namespace: " GENERAL " },
  { name: "general/git-workflow-skill", namespace: "general" },
  { name: "general/git-workflow-skill", namespace: "tauri" },
  { name: "commands", namespace: "tauri" },
  { name: "poteto-mode" },
  { name: "poteto-bug-fix" },
  { name: "general/poteto-shipping" },
  { name: "poteto/poteto-mode" },
  { name: "react-composition" },
  { name: "ghostty-config" },
  { name: "npm-trusted-publishing" },
  { name: "general/ghostty-config" },
  { name: "git-workflow-skill", extra: 1 },
];

const RS = h.RESOURCE_SKILL;
const RESOURCE_CASES = [
  { name: "noodle-unslop", resource: "references/patterns.md" },
  { name: "colima-docker-setup", resource: "assets/colima-template.yaml" },
  { name: "colima-docker-setup", resource: "references/troubleshooting.md" },
  { name: "colima-docker-setup", resource: "scripts/setup.sh" },
  { name: "skill-creator", resource: "references/marketplace.schema.json" },
  { name: "skill-creator", resource: "scripts/package_skill.py" },
  { name: "skill-creator", resource: "scripts/safe_markdownlint.mjs" },
  { name: "tauri-commands", resource: "templates/command.rs" },
  { name: "tauri-commands", resource: "templates/invoke.ts" },
  { name: RS, resource: "scripts/snapshot.sh" },
  ...Object.keys(GOLDEN_FILES).map((resource) => ({ name: RS, resource })),
  { name: RS, resource: "assets/golden-crlf.txt" }, // written at run time (harness.js)
  { name: "unslop", resource: "references/patterns.md" },
  { name: "meditate", resource: "assets/golden-pixel.png" },
  { name: "meditate", resource: "assets/golden-blob.dat" },
  { name: `general/${RS}`, resource: "assets/golden-pixel.png" },
  { name: RS, resource: "  assets/golden-utf8.txt  " },
  { name: RS, resource: "" },
  { name: RS, resource: "   " },
  { name: RS, resource: 5 },
  { name: RS, resource: null },
  { name: RS, resource: "SKILL.md" },
  { name: RS, resource: "LICENSE.txt" },
  { name: "noodle-unslop", resource: "references" },
  { name: "noodle-unslop", resource: "references/" },
  { name: "noodle-unslop", resource: "references//patterns.md" },
  { name: "noodle-unslop", resource: "references/./patterns.md" },
  { name: "noodle-unslop", resource: "references/../SKILL.md" },
  { name: "noodle-unslop", resource: "../noodle-unslop/SKILL.md" },
  { name: "noodle-unslop", resource: "references/../../noodle-meditate/SKILL.md" },
  { name: "noodle-unslop", resource: "/etc/passwd" },
  { name: "noodle-unslop", resource: "references\\patterns.md" },
  { name: "noodle-unslop", resource: "references/patterns.md\u0000" },
  { name: "noodle-unslop", resource: "References/patterns.md" },
  { name: "noodle-unslop", resource: "assets" },
  { name: RS, resource: "assets/missing.png" },
  { name: RS, resource: "scripts/nope.sh" },
  { name: RS, resource: "assets/golden-pixel.png/child" },
  { name: RS, resource: "assets/nested" },
  { name: RS, resource: "assets/golden-too-large.bin" },
  { name: RS, resource: "assets/golden-link.txt" },
  { name: RS, resource: "references/golden-escape.md" },
  { name: RS, resource: "templates/golden-utf8.txt" },
  { name: "xyzzy", resource: "references/a.md" },
  { name: "react-composition", resource: "references/anything.md" },
  { name: "npm-trusted-publishing", resource: "references/anything.md" },
  { name: RS, resource: "assets/golden-utf8.txt", execute: false },
];

const EXEC_ARGS = ["hello world", "$(whoami)", "; rm -rf /", "*", "ünïcødé", "", "--flag", "a\nb", "'quoted'"];
const EXECUTE_CASES = [
  { name: RS, resource: "scripts/golden-echo.sh", execute: true, scriptArgs: EXEC_ARGS },
  { name: RS, resource: "scripts/golden-echo.sh", execute: true },
  { name: RS, resource: "scripts/golden-echo.sh", execute: true, scriptArgs: [] },
  {
    name: RS,
    resource: "scripts/golden-echo.sh",
    execute: true,
    scriptArgs: Array.from({ length: 32 }, (_, i) => `arg${i}`),
  },
  { name: RS, resource: "scripts/golden-echo.sh", execute: true, scriptArgs: ["x".repeat(4096)] },
  { name: RS, resource: "scripts/golden-echo.bash", execute: true, scriptArgs: ["first", "second"] },
  { name: RS, resource: "scripts/golden_echo.py", execute: true, scriptArgs: EXEC_ARGS },
  { name: RS, resource: "scripts/golden_echo.py", execute: true, scriptArgs: ["--exit-5"] },
  { name: RS, resource: "scripts/golden-echo.mjs", execute: true, scriptArgs: EXEC_ARGS },
  { name: RS, resource: "scripts/golden-echo.mjs", execute: true, scriptArgs: ["--exit-7"] },
  { name: RS, resource: "scripts/golden-echo.js", execute: true, scriptArgs: ["one", "two"] },
  { name: RS, resource: "scripts/golden-echo.cjs", execute: true, scriptArgs: ["one"] },
  { name: RS, resource: "scripts/golden-fail.sh", execute: true },
  { name: RS, resource: "scripts/golden-signal.sh", execute: true },
  { name: RS, resource: "scripts/golden-bytes.sh", execute: true },
  { name: RS, resource: "scripts/golden-unsupported.rb", execute: true },
  { name: RS, resource: "scripts/snapshot.sh", execute: true, scriptArgs: ["does-not-exist", "out.md"] },
  { name: RS, resource: "scripts/snapshot.sh", execute: true, scriptArgs: [".", "/dev/null"] },
  { name: "skill-creator", resource: "scripts/package_skill.py", execute: true },
  { name: "meditate", resource: "scripts/golden-echo.sh", execute: true, scriptArgs: ["fuzzy"] },
  { name: `general/${RS}`, resource: "  scripts/golden-echo.sh  ", execute: true },
  { name: "noodle-unslop", resource: "references/patterns.md", execute: true },
  { name: RS, resource: "assets/golden-pixel.png", execute: true },
  { name: RS, resource: "scripts/../SKILL.md", execute: true },
  { name: RS, resource: "scripts/missing.sh", execute: true },
  { name: RS, resource: "scripts", execute: true },
  { name: RS, execute: true },
  { name: RS, execute: true, scriptArgs: ["x"] },
  { name: RS, resource: "scripts/golden-echo.sh", execute: "true" },
  { name: RS, resource: "scripts/golden-echo.sh", execute: 1 },
  { name: RS, resource: "scripts/golden-echo.sh", scriptArgs: ["x"] },
  { name: RS, resource: "scripts/golden-echo.sh", execute: false, scriptArgs: ["x"] },
  {
    name: RS,
    resource: "scripts/golden-echo.sh",
    execute: true,
    scriptArgs: Array.from({ length: 33 }, (_, i) => `arg${i}`),
  },
  { name: RS, resource: "scripts/golden-echo.sh", execute: true, scriptArgs: [1] },
  { name: RS, resource: "scripts/golden-echo.sh", execute: true, scriptArgs: "x" },
  { name: RS, resource: "scripts/golden-echo.sh", execute: true, scriptArgs: ["x".repeat(4097)] },
  { name: RS, resource: "scripts/golden-echo.sh", execute: true, scriptArgs: ["a\u0000b"] },
  { name: RS, resource: "scripts/golden-echo.sh", execute: true, scriptArgs: null },
  { name: "xyzzy", resource: "scripts/golden-echo.sh", execute: true },
  { name: "react-composition", resource: "scripts/x.sh", execute: true },
];

function swapAt(s, i) {
  return s.slice(0, i) + s[i + 1] + s[i] + s.slice(i + 2);
}

function buildCases(index) {
  const cases = [];
  const counters = new Map();
  const add = (category, method, params, env = {}) => {
    const n = (counters.get(category) || 0) + 1;
    counters.set(category, n);
    const c = { id: `${category}.${String(n).padStart(3, "0")}`, env, method };
    if (params !== undefined) c.params = params;
    cases.push(c);
  };
  const call = (name, args) => ({ name, arguments: args });
  const list = (category, args, env) => add(category, "tools/call", call("list_skills", args), env);
  const get = (category, args, env) => add(category, "tools/call", call("get_skill", args), env);

  const skills = index.skills;
  const names = skills.map((s) => s.name);

  // --- Default environment (STUFFBUCKET_NAMESPACES unset) ---
  add("protocol.initialize", "initialize", h.DEFAULT_INITIALIZE_PARAMS);
  add("protocol.tools-list", "tools/list", {});
  add("protocol.ping", "ping", {});
  add("protocol.unknown-method", "foo/bar", {});
  add("protocol.unknown-method", "resources/list", {});
  add("protocol.unknown-method", "prompts/list", {});
  add("protocol.unknown-tool", "tools/call", call("nope", {}));
  add("protocol.unknown-tool", "tools/call", call("LIST_SKILLS", { query: "git" }));
  add("protocol.unknown-tool", "tools/call", { arguments: {} });
  add("protocol.tool-arguments", "tools/call", { name: "list_skills" });
  add("protocol.tool-arguments", "tools/call", { name: "list_skills", arguments: null });

  list("list.browse", {});
  for (const name of names) list("list.exact", { query: name });
  for (const skill of skills.filter((_, i) => i % 16 === 0)) list("list.exact", { query: skill.id });
  for (const name of names.filter((_, i) => i % 12 === 0)) list("list.case", { query: name.toUpperCase() });

  for (const name of names.filter((n, i) => i % 4 === 0 && n.includes("-"))) {
    list("list.fragment", { query: name.split("-").slice(1).join("-") });
  }
  for (const q of FRAGMENT_QUERIES) list("list.fragment", { query: q });

  const tags = [...new Set(skills.flatMap((s) => s.tags || []))].sort();
  for (const tag of tags.filter((_, i) => i % 6 === 0)) list("list.tag", { query: tag });

  for (const skill of skills.filter((_, i) => i % 8 === 0)) {
    const words = skill.description.split(/\s+/);
    list("list.phrase", { query: words.slice(2, 8).join(" ") });
    list("list.phrase", { query: skill.description.slice(20, 20 + 40) });
  }

  for (const q of STEM_QUERIES) list("list.stem", { query: q });
  for (const q of TYPO_QUERIES) list("list.typo", { query: q });
  for (const name of names.filter((n, i) => i % 10 === 5 && n.length > 6)) {
    const mid = Math.floor(name.length / 2);
    list("list.typo", { query: swapAt(name, mid) });
    list("list.typo", { query: name.slice(0, mid) + name.slice(mid + 1) });
  }

  for (const q of NATURAL_QUERIES) list("list.natural", { query: q });
  for (const source of BOUNDARY_SOURCES) {
    for (const length of BOUNDARY_LENGTHS) list("list.bitap", { query: source.slice(0, length) });
  }
  list("list.bitap", { query: BOUNDARY_SOURCES.join(" ") });
  list("list.bitap", { query: `${BOUNDARY_SOURCES.join(" ")} `.repeat(4).trim() });
  list("list.bitap", { query: "tauri".repeat(13) });
  list("list.bitap", { query: "a".repeat(33) });

  for (const q of UNICODE_QUERIES) list("list.unicode", { query: q });
  for (const q of WHITESPACE_QUERIES) list("list.whitespace", { query: q });
  for (const q of SPECIAL_QUERIES) list("list.special", { query: q });
  for (const q of EXPLICIT_QUERIES) list("list.explicit", { query: q });
  for (const args of LIST_NAMESPACE_CASES) list("list.namespace", args);
  for (const args of LIST_ARGUMENT_CASES) list("list.arguments", args);

  // get_skill: exact names (every skill loads and renders its Related footer
  // through a different candidate pool), then fuzzy and argument handling.
  for (const name of names.filter((n, i) => i % 5 === 0 || REAL_SKILLS.includes(n))) {
    get("get.exact", { name });
  }
  for (const skill of skills.filter((_, i) => i % 11 === 3)) get("get.qualified", { name: skill.id });
  for (const name of GET_FUZZY_NAMES) get("get.fuzzy", { name });
  for (const args of GET_ARGUMENT_CASES) get("get.arguments", args);

  for (const args of RESOURCE_CASES) get("resource", args);
  for (const args of EXECUTE_CASES) get("execute", args);

  // --- Namespace configurations ---
  const envCases = [
    ["*", [{}, { query: "react" }]],
    ["ALL", [{}]],
    ["none", [{}, { query: "git" }, { namespaces: ["react"] }, { namespaces: ["unknown"] }]],
    ["react", [{}, { query: "git" }, { query: "performance" }, { namespaces: ["tauri"] }, { namespaces: ["react"] }, { namespaces: ["unknown"] }]],
    ["react, design", [{}, { query: "performance" }, { namespaces: ["tauri"] }, { namespaces: ["design"] }]],
    [" Tauri ,general ", [{}, { query: "sign" }, { namespaces: ["react"] }]],
    ["boundary pages", [{}, { query: "drift" }]],
    ["", [{}]],
  ];
  const envGets = {
    none: [{ name: "react" }, { name: "react/react" }, { name: "" }],
    react: [
      { name: "git-workflow-skill" },
      { name: "react/react" },
      { name: "react" },
      { name: "react-best" },
      { name: "general/git-workflow-skill" },
      { name: "react", namespace: "tauri" },
      { name: "xyzzy" },
      { name: "colima" },
    ],
    "react, design": [{ name: "design-polish" }, { name: "tauri-commands" }, { name: "polish" }],
    " Tauri ,general ": [{ name: "tauri-commands" }, { name: "react" }],
  };
  for (const [value, lists] of envCases) {
    const env = { [h.NAMESPACE_ENV]: value };
    add("env.initialize", "initialize", h.DEFAULT_INITIALIZE_PARAMS, env);
    add("env.tools-list", "tools/list", {}, env);
    for (const args of lists) list("env.list", args, env);
    for (const args of envGets[value] || []) get("env.get", args, env);
  }

  for (const value of ["not-a-namespace", "react, bogus, other", "react,general,nope"]) {
    add("env.startup", "$startup", undefined, { [h.NAMESPACE_ENV]: value });
  }

  return cases;
}

// ---------------------------------------------------------------------------
// 3. Expected
// ---------------------------------------------------------------------------

function isExecuteCase(c) {
  return (
    c.method === "tools/call" &&
    c.params &&
    c.params.name === "get_skill" &&
    c.params.arguments &&
    c.params.arguments.execute === true
  );
}

function isListQueryCase(c) {
  return (
    c.method === "tools/call" &&
    c.params &&
    c.params.name === "list_skills" &&
    c.params.arguments &&
    typeof c.params.arguments.query === "string" &&
    c.params.arguments.query !== ""
  );
}

async function recordExpected(cases) {
  const codec = h.makeListCodec(h.loadFixtureIndex());
  const cmd = h.serverCommandFromEnv();
  const fixture = h.materializeFixture();
  const records = new Map();
  try {
    for (const group of h.groupCases(cases)) {
      const outcome = await h.runGroup({ cmd, root: fixture.root, group });
      const startup = group.cases.every((c) => c.method === "$startup");
      if (!startup && (outcome.timedOut || outcome.spawnError || outcome.unanswered.length)) {
        throw new Error(
          `group ${group.key}: ${outcome.spawnError || ""} timedOut=${outcome.timedOut} ` +
            `unanswered=${outcome.unanswered.join(",")}\n${outcome.stderr}`,
        );
      }
      for (const c of group.cases) {
        if (c.method === "$startup") {
          records.set(c.id, {
            id: c.id,
            startup: {
              exitCode: outcome.exitCode,
              stderr: h.replaceAll(outcome.stderr, fixture.root, h.ROOT_TOKEN),
            },
          });
          continue;
        }
        const message = outcome.responses.get(c.id);
        if (!message) throw new Error(`no response for ${c.id}`);
        if (message.error) {
          records.set(c.id, { id: c.id, error: message.error });
          continue;
        }
        const result = JSON.parse(JSON.stringify(message.result));
        if (isExecuteCase(c)) {
          for (const item of result.content || []) {
            if (item.type === "text") item.text = h.replaceAll(item.text, fixture.root, h.ROOT_TOKEN);
          }
        }
        if (isListQueryCase(c) && !result.isError && result.content && result.content.length === 1) {
          const ids = codec.encode(result.content[0].text);
          if (ids) {
            if (codec.expand(ids) !== message.result.content[0].text) {
              throw new Error(`list encoding does not round-trip for ${c.id}`);
            }
            result.content = [{ type: "text", $listSkills: ids }];
          }
        }
        records.set(c.id, { id: c.id, result });
      }
    }
  } finally {
    fixture.cleanup();
  }
  return cases.map((c) => records.get(c.id));
}

async function main() {
  const expectedOnly = process.argv.includes("--expected");
  let cases;
  if (expectedOnly) {
    cases = h.readJsonl(h.CASES_PATH);
  } else {
    const index = buildFixture();
    cases = buildCases(index);
    const ids = new Set();
    for (const c of cases) {
      if (ids.has(c.id)) throw new Error(`duplicate case id ${c.id}`);
      ids.add(c.id);
    }
    h.writeJsonl(h.CASES_PATH, cases);
  }
  const expected = await recordExpected(cases);
  h.writeJsonl(h.EXPECTED_PATH, expected);

  const counts = new Map();
  for (const c of cases) {
    const category = h.caseCategory(c.id);
    counts.set(category, (counts.get(category) || 0) + 1);
  }
  console.log(`froze ${cases.length} cases`);
  for (const [category, n] of counts) console.log(`  ${category.padEnd(28)} ${n}`);
}

main().catch((err) => {
  console.error(err.stack || err.message);
  process.exitCode = 1;
});
