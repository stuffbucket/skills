#!/usr/bin/env node

// Builds a compact skill index from SKILL.md frontmatter across all plugins.
// Output: index.json in the skill-router directory.
//
// The `generated` timestamp records when the catalog payload last changed, not
// when the script last ran. Build mode leaves the file untouched when the
// payload (description, count, skills) is unchanged, so repeated runs are
// deterministic. `--check` never writes: it exits 0 when the index is current
// and nonzero when it is stale, missing, or invalid.
//
// Arguments are parsed strictly. One leading literal `--` is ignored, because
// pnpm 12 forwards a separator written after the script name. Any other flag,
// a second positional, or a root without a plugins/ directory exits 2 without
// touching the index, so a stray argument can never become the catalog root.
// Build mode also refuses to write an index with zero skills.
//
// Index paths are always forward-slash relative paths, on every platform.
//
// Usage: node build-index.js [rootDir] [--check]

const fs = require('fs');
const path = require('path');

const USAGE = 'Usage: node build-index.js [rootDir] [--check]';
const DEFAULT_ROOT = path.join(__dirname, '..', '..', '..', '..', '..');
const OUTPUT = path.join(__dirname, '..', 'index.json');

function usageError(message) {
  console.error(`build-index: ${message}`);
  console.error(USAGE);
  process.exit(2);
}

function parseArgs(argv) {
  const args = argv[0] === '--' ? argv.slice(1) : argv.slice();
  let check = false;
  const positional = [];
  for (const arg of args) {
    if (arg === '--check') check = true;
    else if (arg.startsWith('-')) usageError(`unknown argument: ${arg}`);
    else positional.push(arg);
  }
  if (positional.length > 1) usageError(`expected at most one root, got ${positional.length}`);
  const root = path.resolve(positional[0] || DEFAULT_ROOT);
  if (!isDirectory(path.join(root, 'plugins'))) {
    usageError(`not a catalog root (no plugins/ directory): ${root}`);
  }
  return { check, root };
}

function isDirectory(target) {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

const { check: CHECK, root: ROOT } = parseArgs(process.argv.slice(2));

function toPortablePath(relative) {
  return relative.split(path.sep).join('/');
}

function parseScalar(value) {
  if (value.length < 2 || value[0] !== value.at(-1)) return value;
  if (value[0] === '"') return JSON.parse(value);
  if (value[0] === "'") return value.slice(1, -1).replaceAll("''", "'");
  return value;
}

function parseFrontmatter(content) {
  if (!content.startsWith('---')) return null;
  const end = content.indexOf('---', 3);
  if (end === -1) return null;
  const block = content.substring(3, end).trim();

  const fm = {};
  let currentKey = null;
  let inList = false;
  const listItems = [];

  for (const line of block.split('\n')) {
    const listMatch = line.match(/^\s+-\s+(.+)$/);
    if (listMatch && inList && currentKey) {
      listItems.push(listMatch[1].trim());
      continue;
    }

    // Flush previous list
    if (inList && currentKey) {
      fm[currentKey] = listItems.slice();
      listItems.length = 0;
      inList = false;
    }

    const kvMatch = line.match(/^([a-z_-]+)\s*:\s*(.*)$/);
    if (kvMatch) {
      currentKey = kvMatch[1];
      const value = kvMatch[2].trim();
      if (value === '' || value === '[]') {
        // Could be start of a list or empty
        inList = true;
      } else {
        fm[currentKey] = parseScalar(value);
        inList = false;
      }
    }
  }

  // Flush trailing list
  if (inList && currentKey && listItems.length > 0) {
    fm[currentKey] = listItems;
  }

  return fm;
}

function extractTags(fm) {
  // Pull tags from metadata.tags, or infer from name
  if (fm.metadata && typeof fm.metadata === 'object' && fm.metadata.tags) {
    return fm.metadata.tags;
  }
  // Infer from name: "code-analysis-skill" → ["code", "analysis"]
  const name = fm.name || '';
  return name.replace(/-skill$/, '').split('-').filter(Boolean);
}

function discoverSkills(rootDir) {
  const pluginsDir = path.join(rootDir, 'plugins');
  const skills = [];

  if (!fs.existsSync(pluginsDir)) return skills;

  for (const plugin of fs.readdirSync(pluginsDir)) {
    const skillsDir = path.join(pluginsDir, plugin, 'skills');
    if (!fs.existsSync(skillsDir)) continue;

    for (const skill of fs.readdirSync(skillsDir)) {
      const skillPath = path.join(skillsDir, skill);
      const skillMd = path.join(skillPath, 'SKILL.md');

      if (!fs.statSync(skillPath).isDirectory()) continue;
      if (!fs.existsSync(skillMd)) continue;

      // Don't index the router itself
      if (skill === 'skill-router') continue;

      const content = fs.readFileSync(skillMd, 'utf8');
      const fm = parseFrontmatter(content);
      if (!fm || !fm.name || !fm.description) continue;

      const lineCount = content.split('\n').length;

      skills.push({
        name: fm.name,
        description: fm.description,
        path: toPortablePath(path.relative(rootDir, skillPath)),
        tags: extractTags(fm),
        'allowed-tools': fm['allowed-tools']
          ? (typeof fm['allowed-tools'] === 'string'
              ? fm['allowed-tools'].split(/\s+/)
              : fm['allowed-tools'])
          : [],
        lines: lineCount,
      });
    }
  }

  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

const REGENERATE = 'Run `pnpm run build:index` and commit the result.';

function catalogPayload(skills) {
  return {
    description: 'Compact skill index. Use name/description/tags to match tasks. Load full SKILL.md from path only when needed.',
    count: skills.length,
    skills,
  };
}

// Returns the existing index, or null when it is missing or not valid JSON.
function readExisting() {
  try {
    const parsed = JSON.parse(fs.readFileSync(OUTPUT, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isCurrent(existing, payload) {
  if (!existing || typeof existing.generated !== 'string') return false;
  const existingPayload = { ...existing };
  delete existingPayload.generated;
  return JSON.stringify(existingPayload) === JSON.stringify(payload);
}

function buildIndex() {
  const rootDir = ROOT;
  const skills = discoverSkills(rootDir);
  const payload = catalogPayload(skills);
  const existing = readExisting();
  const current = isCurrent(existing, payload);

  if (CHECK) {
    if (!current) {
      console.error(`Skill index is stale, missing, or invalid: ${OUTPUT}`);
      console.error(REGENERATE);
      process.exit(1);
    }
    console.log(`Skill index is up to date: ${skills.length} skills`);
    return;
  }

  if (current) {
    console.log(`Skill index unchanged: ${skills.length} skills → ${OUTPUT}`);
    return;
  }

  if (skills.length === 0) {
    console.error(`build-index: no skills found under ${rootDir}; refusing to write an empty index`);
    process.exit(1);
  }

  const index = { generated: new Date().toISOString(), ...payload };
  fs.writeFileSync(OUTPUT, JSON.stringify(index, null, 2) + '\n');

  console.log(`Skill index built: ${skills.length} skills → ${OUTPUT}`);
  for (const s of skills) {
    console.log(`  ${s.name}: ${s.description.substring(0, 80)}...`);
  }
}

buildIndex();
