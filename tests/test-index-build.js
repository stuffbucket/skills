#!/usr/bin/env node

// Skill index generation must be deterministic and side-effect free when the
// catalog is unchanged.
//
// Invariants:
//   - build mode over an unchanged catalog leaves the tracked index.json
//     byte-for-byte identical (the `generated` timestamp is not advanced)
//   - `--check` never writes, exits 0 when the catalog is current, and exits
//     nonzero with a regeneration instruction when the index is stale,
//     missing, or invalid
//   - build mode rewrites with a fresh ISO timestamp when the payload changed
//
// Usage: node tests/test-index-build.js
// Exit code: 0 = all pass, 1 = failures

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const SCRIPT_REL = path.join("plugins", "stuffbucket", "router", "scripts", "build-index.js");
const SCRIPT = path.join(ROOT, SCRIPT_REL);
const TRACKED_INDEX = path.join(ROOT, "plugins", "stuffbucket", "router", "index.json");

let passed = 0;
let failed = 0;

function test(name, condition, detail) {
  if (condition) {
    console.log(`  ✓ ${name}`);
    passed++;
  } else {
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
    failed++;
  }
}

function run(script, args) {
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
}

console.log("tracked index");
{
  const before = fs.readFileSync(TRACKED_INDEX);
  const build = run(SCRIPT, []);
  test("normal build succeeds", build.status === 0, build.stderr);
  test(
    "normal build leaves unchanged-catalog bytes identical",
    before.equals(fs.readFileSync(TRACKED_INDEX)),
  );
  const check = run(SCRIPT, ["--check"]);
  test("--check succeeds on the current catalog", check.status === 0, check.stdout + check.stderr);
  test("--check leaves bytes identical", before.equals(fs.readFileSync(TRACKED_INDEX)));
}

console.log("isolated catalog");
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "index-build-"));
  try {
    // Mirror the router layout so the copied script writes inside the sandbox.
    const scriptDir = path.join(tmp, "router", "scripts");
    fs.mkdirSync(scriptDir, { recursive: true });
    const script = path.join(scriptDir, "build-index.js");
    fs.copyFileSync(SCRIPT, script);
    const output = path.join(tmp, "router", "index.json");

    const catalog = path.join(tmp, "catalog");
    const skillDir = path.join(catalog, "plugins", "p", "catalog", "demo");
    fs.mkdirSync(skillDir, { recursive: true });
    const skillMd = path.join(skillDir, "SKILL.md");
    fs.writeFileSync(
      skillMd,
      "---\nname: demo\ndescription: First description\nmetadata:\n  routing: \"explicit\"\n---\n\nBody\n",
    );

    const missing = run(script, [catalog, "--check"]);
    test("--check fails when the index is missing", missing.status !== 0);
    test("--check names the regeneration command", /pnpm run build:index/.test(missing.stdout + missing.stderr));
    test("--check does not create a missing index", !fs.existsSync(output));

    const first = run(script, [catalog]);
    test("build writes a missing index", first.status === 0 && fs.existsSync(output), first.stderr);
    const firstBytes = fs.readFileSync(output);
    const firstIndex = JSON.parse(firstBytes.toString("utf8"));
    test("build records an ISO timestamp", !Number.isNaN(Date.parse(firstIndex.generated)));
    test(
      "build records explicit-only routing metadata",
      firstIndex.skills[0].routing === "explicit",
    );
    test("--check passes right after build", run(script, [catalog, "--check"]).status === 0);

    const second = run(script, [catalog]);
    test("rebuild of an unchanged catalog succeeds", second.status === 0, second.stderr);
    test("rebuild of an unchanged catalog preserves bytes", firstBytes.equals(fs.readFileSync(output)));

    fs.writeFileSync(
      skillMd,
      "---\nname: demo\ndescription: Second description\nmetadata:\n  routing: \"explicit\"\n---\n\nBody\n",
    );
    const staleBytes = fs.readFileSync(output);
    const stale = run(script, [catalog, "--check"]);
    test("--check fails when the catalog changed", stale.status !== 0);
    test("--check names the regeneration command when stale", /pnpm run build:index/.test(stale.stdout + stale.stderr));
    test("--check does not rewrite a stale index", staleBytes.equals(fs.readFileSync(output)));

    const third = run(script, [catalog]);
    const thirdIndex = JSON.parse(fs.readFileSync(output, "utf8"));
    test("build rewrites a changed catalog", third.status === 0 && thirdIndex.skills[0].description === "Second description");
    test(
      "rewrite uses a timestamp no older than before",
      Date.parse(thirdIndex.generated) >= Date.parse(firstIndex.generated),
    );
    test("--check passes after rewrite", run(script, [catalog, "--check"]).status === 0);

    fs.writeFileSync(output, "{ not json");
    const invalid = run(script, [catalog, "--check"]);
    test("--check fails on an invalid index", invalid.status !== 0);
    test("--check leaves an invalid index untouched", fs.readFileSync(output, "utf8") === "{ not json");
    const repaired = run(script, [catalog]);
    test(
      "build repairs an invalid index",
      repaired.status === 0 && JSON.parse(fs.readFileSync(output, "utf8")).count === 1,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

console.log("namespace policy");
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "index-namespaces-"));
  try {
    const scriptDir = path.join(tmp, "router", "scripts");
    fs.mkdirSync(scriptDir, { recursive: true });
    const script = path.join(scriptDir, "build-index.js");
    fs.copyFileSync(SCRIPT, script);
    const policyPath = path.join(tmp, "router", "namespaces.json");
    const catalog = path.join(tmp, "catalog");
    const output = path.join(tmp, "router", "index.json");

    function writeSkill(plugin, directory, name = directory) {
      const skillDir = path.join(catalog, "plugins", plugin, "catalog", directory);
      fs.mkdirSync(skillDir, { recursive: true });
      fs.writeFileSync(
        path.join(skillDir, "SKILL.md"),
        `---\nname: ${name}\ndescription: ${name} description\n---\n`,
      );
    }

    writeSkill("p", "react-state");
    writeSkill("p", "react-widget");
    writeSkill("p", "special");
    writeSkill("p", "misc");

    const validPolicy = {
      version: 1,
      default: "general",
      namespaces: [
        {
          id: "react",
          description: "React skills",
          prefixes: ["react"],
        },
        {
          id: "design",
          description: "Design skills",
          skills: ["react-widget", "special"],
        },
        { id: "general", description: "General skills" },
      ],
    };
    fs.writeFileSync(policyPath, `${JSON.stringify(validPolicy, null, 2)}\n`);

    const built = run(script, [catalog]);
    test("build accepts a valid namespace policy", built.status === 0, built.stderr);
    const index = JSON.parse(fs.readFileSync(output, "utf8"));
    const byName = new Map(index.skills.map((skill) => [skill.name, skill]));
    test(
      "explicit assignment wins over prefix assignment",
      byName.get("react-widget")?.namespace === "design",
    );
    test(
      "prefix assignment selects a namespace",
      byName.get("react-state")?.namespace === "react",
    );
    test(
      "unmatched skills use the default namespace",
      byName.get("misc")?.namespace === "general",
    );
    test(
      "qualified IDs are namespace/name",
      index.skills.every(
        (skill) => skill.id === `${skill.namespace}/${skill.name}`,
      ),
    );

    const beforePolicyEdit = fs.readFileSync(output);
    validPolicy.namespaces[0].description = "React application skills";
    fs.writeFileSync(policyPath, `${JSON.stringify(validPolicy, null, 2)}\n`);
    const policyStale = run(script, [catalog, "--check"]);
    test("--check detects a policy-only change", policyStale.status !== 0);
    test(
      "--check does not rewrite after a policy-only change",
      beforePolicyEdit.equals(fs.readFileSync(output)),
    );

    const unknownSkillPolicy = {
      version: 1,
      default: "general",
      namespaces: [
        {
          id: "general",
          description: "General skills",
          skills: ["not-in-catalog"],
        },
      ],
    };
    fs.writeFileSync(
      policyPath,
      `${JSON.stringify(unknownSkillPolicy, null, 2)}\n`,
    );
    const unknownSkill = run(script, [catalog]);
    test(
      "policy rejects unknown explicit skills",
      unknownSkill.status === 1 &&
        /unknown explicit skill "not-in-catalog"/.test(unknownSkill.stderr),
      unknownSkill.stderr,
    );

    const duplicatePrefixPolicy = {
      version: 1,
      default: "general",
      namespaces: [
        {
          id: "one",
          description: "First owner",
          prefixes: ["react"],
        },
        {
          id: "two",
          description: "Second owner",
          prefixes: ["react"],
        },
        { id: "general", description: "General skills" },
      ],
    };
    fs.writeFileSync(
      policyPath,
      `${JSON.stringify(duplicatePrefixPolicy, null, 2)}\n`,
    );
    const duplicatePrefix = run(script, [catalog]);
    test(
      "policy rejects duplicate prefix ownership",
      duplicatePrefix.status === 1 &&
        /prefix "react" belongs to multiple namespaces/.test(
          duplicatePrefix.stderr,
        ),
      duplicatePrefix.stderr,
    );

    fs.writeFileSync(policyPath, "null\n");
    const invalidRoot = run(script, [catalog]);
    test(
      "policy rejects a non-object root cleanly",
      invalidRoot.status === 1 &&
        /policy must be an object/.test(invalidRoot.stderr) &&
        !/TypeError/.test(invalidRoot.stderr),
      invalidRoot.stderr,
    );

    writeSkill("second", "duplicate-one", "duplicate");
    writeSkill("third", "duplicate-two", "duplicate");
    fs.writeFileSync(
      policyPath,
      `${JSON.stringify(
        {
          version: 1,
          default: "general",
          namespaces: [{ id: "general", description: "General skills" }],
        },
        null,
        2,
      )}\n`,
    );
    const duplicateNames = run(script, [catalog]);
    test(
      "build rejects duplicate leaf names until collision storage is supported",
      duplicateNames.status === 1 &&
        /duplicate skill name "duplicate"/.test(duplicateNames.stderr),
      duplicateNames.stderr,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

console.log("portable index paths");
{
  // Simulate a Windows host: path.sep is a backslash and path.relative joins
  // segments with it. The runtime rejects backslashes, so the index must
  // always record forward-slash paths.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "index-win-"));
  try {
    const scriptDir = path.join(tmp, "router", "scripts");
    fs.mkdirSync(scriptDir, { recursive: true });
    const script = path.join(scriptDir, "build-index.js");
    fs.copyFileSync(SCRIPT, script);
    const catalog = path.join(tmp, "catalog");
    const skillDir = path.join(catalog, "plugins", "p", "catalog", "demo");
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, "SKILL.md"), "---\nname: demo\ndescription: Demo\n---\n");
    const preload = path.join(tmp, "win32-separators.js");
    fs.writeFileSync(
      preload,
      [
        "const p = require('path');",
        "const relative = p.relative;",
        "p.sep = '\\\\';",
        "p.relative = (from, to) => relative(from, to).split('/').join('\\\\');",
        "",
      ].join("\n"),
    );
    const built = spawnSync(process.execPath, ["--require", preload, script, catalog], { encoding: "utf8" });
    test("build succeeds with Windows separators", built.status === 0, built.stderr);
    const index = JSON.parse(fs.readFileSync(path.join(tmp, "router", "index.json"), "utf8"));
    test(
      "index paths use forward slashes on Windows",
      index.skills.length === 1 && index.skills[0].path === "plugins/p/catalog/demo",
      JSON.stringify(index.skills.map((s) => s.path)),
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

console.log("modes");
{
  const committed = JSON.parse(fs.readFileSync(TRACKED_INDEX, "utf8"));
  const byId = new Map((committed.modes || []).map((mode) => [mode.id, mode]));
  test("committed index declares the design, noodle, and rigor modes", [...byId.keys()].join(",") === "design,noodle,rigor");
  const design = byId.get("design");
  test(
    "design mode routes through the design root and every design-* playbook",
    design?.skill === "design/design" &&
      design.path === "plugins/stuffbucket/catalog/design" &&
      design.contract === "Design contract" &&
      design.playbooks.includes("design-evaluate") &&
      design.playbooks.includes("design-critique") &&
      !design.playbooks.includes("design") &&
      design.playbooks.every((name) => name.startsWith("design-")),
    JSON.stringify(design),
  );
  // Every playbook name is repeated in each prompt's reminder and in the gate message, so UX
  // concepts live as references of the design root instead of as design-* skills.
  test("design mode keeps its playbook list short", design && design.playbooks.length <= 30, String(design?.playbooks.length));
  const designRefs = path.join(ROOT, "plugins", "stuffbucket", "catalog", "design", "references");
  const stageFiles = ["perception.md", "attention.md", "memory.md", "judgment.md", "reasoning.md"];
  const conceptHeadings = stageFiles.flatMap((file) =>
    fs.existsSync(path.join(designRefs, file))
      ? fs.readFileSync(path.join(designRefs, file), "utf8").split("\n").filter((line) => line.startsWith("## ")).map((line) => line.slice(3))
      : [],
  );
  const continuum = fs.existsSync(path.join(designRefs, "continuum.md")) ? fs.readFileSync(path.join(designRefs, "continuum.md"), "utf8") : "";
  const indexed = [...continuum.matchAll(/^\| ([^|]+?) \| \d [A-Z][a-z]+ \| (?:Goal|Principle|Relational|Direct) \| `([a-z]+\.md)` \|$/gm)];
  test(
    "the design concept index lists every stage reference concept once, in its own file",
    conceptHeadings.length === 30 &&
      indexed.length === conceptHeadings.length &&
      indexed.every(([, name, file]) =>
        fs.readFileSync(path.join(designRefs, file), "utf8").split("\n").includes(`## ${name}`),
      ),
    `${conceptHeadings.length} headings, ${indexed.length} index rows`,
  );
  test(
    "rigor mode routes through rigor-mode and its playbooks",
    byId.get("rigor")?.skill === "general/rigor-mode" &&
      byId.get("rigor").contract === "Delegate contract" &&
      byId.get("rigor").playbooks.includes("rigor-feature") &&
      !byId.get("rigor").playbooks.includes("rigor-mode"),
  );
  test(
    "noodle mode routes through noodle and its stages",
    byId.get("noodle")?.skill === "general/noodle" &&
      byId.get("noodle").contract === "Stage contract" &&
      byId.get("noodle").playbooks.includes("noodle-execute"),
  );

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "index-modes-"));
  try {
    const scriptDir = path.join(tmp, "router", "scripts");
    fs.mkdirSync(scriptDir, { recursive: true });
    const script = path.join(scriptDir, "build-index.js");
    fs.copyFileSync(SCRIPT, script);
    const catalog = path.join(tmp, "catalog");
    const write = (name, frontmatterExtra, body) => {
      const dir = path.join(catalog, "plugins", "p", "catalog", name);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, "SKILL.md"),
        `---\nname: ${name}\ndescription: ${name} skill\n${frontmatterExtra}---\n\n${body}\n`,
      );
    };
    write("demo", 'metadata:\n  mode: "demo"\n  mode-contract: "Worker rules"\n', "# Demo\n\n## Worker rules\n\n- Stay in scope.");
    write("demo-fix", "", "# Fix");
    write("demo-plan", "", "# Plan");
    const built = run(script, [catalog]);
    const index = JSON.parse(fs.readFileSync(path.join(tmp, "router", "index.json"), "utf8"));
    test("build derives a mode from metadata", built.status === 0, built.stderr);
    test(
      "a mode lists its prefixed playbooks, not itself",
      JSON.stringify(index.modes) ===
        JSON.stringify([
          { id: "demo", skill: "general/demo", path: "plugins/p/catalog/demo", contract: "Worker rules", playbooks: ["demo-fix", "demo-plan"] },
        ]),
      JSON.stringify(index.modes),
    );
    test("mode metadata stays out of skill entries", index.skills.every((skill) => !("mode" in skill) && !("body" in skill)));

    write("demo", 'metadata:\n  mode: "demo"\n  mode-contract: "Missing section"\n', "# Demo");
    const noSection = run(script, [catalog]);
    test("a mode-contract without its section is rejected", noSection.status !== 0 && /no "## Missing section" section/.test(noSection.stderr), noSection.stderr);

    write("demo", 'metadata:\n  mode: "Demo Mode"\n  mode-contract: "Worker rules"\n', "## Worker rules");
    const badId = run(script, [catalog]);
    test("a mode id must be a lowercase word", badId.status !== 0 && /lowercase word/.test(badId.stderr), badId.stderr);

    fs.rmSync(path.join(catalog, "plugins", "p", "catalog", "demo-fix"), { recursive: true });
    fs.rmSync(path.join(catalog, "plugins", "p", "catalog", "demo-plan"), { recursive: true });
    write("demo", 'metadata:\n  mode: "demo"\n  mode-contract: "Worker rules"\n', "## Worker rules");
    const noPlaybooks = run(script, [catalog]);
    test("a mode without playbooks is rejected", noPlaybooks.status !== 0 && /no playbook skills/.test(noPlaybooks.stderr), noPlaybooks.stderr);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
