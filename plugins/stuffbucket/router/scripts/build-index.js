#!/usr/bin/env node

// Builds a compact skill index from SKILL.md frontmatter across all plugins.
// Output: index.json in the non-native router directory.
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
const DEFAULT_ROOT = path.join(__dirname, '..', '..', '..', '..');
const OUTPUT = path.join(__dirname, '..', 'index.json');
const NAMESPACE_POLICY = path.join(__dirname, '..', 'namespaces.json');
const NAMESPACE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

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

function extractMetadataValue(content, key) {
  const end = content.indexOf('---', 3);
  if (!content.startsWith('---') || end === -1) return undefined;
  const block = content.substring(3, end).trim();
  let inMetadata = false;

  for (const line of block.split('\n')) {
    if (/^metadata\s*:\s*$/.test(line)) {
      inMetadata = true;
      continue;
    }
    if (/^[^\s]/.test(line)) {
      inMetadata = false;
      continue;
    }
    if (!inMetadata) continue;
    const match = line.match(/^\s+([a-z0-9_-]+)\s*:\s*(.+)$/);
    if (match && match[1] === key) return parseScalar(match[2].trim());
  }
  return undefined;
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

function policyError(message) {
  console.error(`build-index: invalid namespace policy: ${message}`);
  process.exit(1);
}

function loadNamespacePolicy() {
  if (!fs.existsSync(NAMESPACE_POLICY)) {
    return {
      version: 1,
      default: 'general',
      namespaces: [
        {
          id: 'general',
          description: 'General skills',
        },
      ],
    };
  }

  try {
    return JSON.parse(fs.readFileSync(NAMESPACE_POLICY, 'utf8'));
  } catch (error) {
    policyError(`cannot read ${NAMESPACE_POLICY}: ${error.message}`);
  }
}

function validateNamespacePolicy(policy, skills) {
  if (!policy || typeof policy !== 'object' || Array.isArray(policy)) {
    policyError('policy must be an object');
  }

  const topKeys = new Set(['version', 'default', 'namespaces']);
  for (const key of Object.keys(policy)) {
    if (!topKeys.has(key)) policyError(`unknown top-level key "${key}"`);
  }
  if (policy.version !== 1) policyError('version must be 1');
  if (typeof policy.default !== 'string' || !NAMESPACE_ID.test(policy.default)) {
    policyError('default must be a valid namespace id');
  }
  if (!Array.isArray(policy.namespaces) || policy.namespaces.length === 0) {
    policyError('namespaces must be a non-empty array');
  }

  const knownSkills = new Set(skills.map((skill) => skill.name));
  const namespaceIds = new Set();
  const explicitOwners = new Map();
  const prefixOwners = new Map();

  for (const namespace of policy.namespaces) {
    if (!namespace || typeof namespace !== 'object' || Array.isArray(namespace)) {
      policyError('each namespace must be an object');
    }
    const keys = new Set(['id', 'description', 'prefixes', 'skills']);
    for (const key of Object.keys(namespace)) {
      if (!keys.has(key)) {
        policyError(`unknown key "${key}" in namespace "${namespace.id || '?'}"`);
      }
    }
    if (typeof namespace.id !== 'string' || !NAMESPACE_ID.test(namespace.id)) {
      policyError(`invalid namespace id "${namespace.id}"`);
    }
    if (namespaceIds.has(namespace.id)) {
      policyError(`duplicate namespace id "${namespace.id}"`);
    }
    namespaceIds.add(namespace.id);
    if (typeof namespace.description !== 'string' || namespace.description.trim() === '') {
      policyError(`namespace "${namespace.id}" needs a description`);
    }
    if (namespace.prefixes !== undefined && !Array.isArray(namespace.prefixes)) {
      policyError(`prefixes for namespace "${namespace.id}" must be an array`);
    }
    if (namespace.skills !== undefined && !Array.isArray(namespace.skills)) {
      policyError(`skills for namespace "${namespace.id}" must be an array`);
    }

    for (const prefix of namespace.prefixes || []) {
      if (typeof prefix !== 'string' || !NAMESPACE_ID.test(prefix)) {
        policyError(`invalid prefix "${prefix}" in namespace "${namespace.id}"`);
      }
      if (prefixOwners.has(prefix)) {
        policyError(`prefix "${prefix}" belongs to multiple namespaces`);
      }
      prefixOwners.set(prefix, namespace.id);
    }

    for (const skillName of namespace.skills || []) {
      if (typeof skillName !== 'string' || !knownSkills.has(skillName)) {
        policyError(`unknown explicit skill "${skillName}" in namespace "${namespace.id}"`);
      }
      if (explicitOwners.has(skillName)) {
        policyError(`skill "${skillName}" belongs to multiple namespaces`);
      }
      explicitOwners.set(skillName, namespace.id);
    }
  }

  if (!namespaceIds.has(policy.default)) {
    policyError(`default namespace "${policy.default}" is not declared`);
  }

  return { explicitOwners, policy };
}

function applyNamespaces(skills) {
  const duplicateNames = new Map();
  for (const skill of skills) {
    if (duplicateNames.has(skill.name)) {
      policyError(
        `duplicate skill name "${skill.name}" at ${duplicateNames.get(skill.name)} and ${skill.path}`,
      );
    }
    duplicateNames.set(skill.name, skill.path);
  }

  const validated = validateNamespacePolicy(loadNamespacePolicy(), skills);
  const definitions = validated.policy.namespaces;
  const counts = new Map(definitions.map((namespace) => [namespace.id, 0]));

  const namespacedSkills = skills.map((skill) => {
    let namespace = validated.explicitOwners.get(skill.name);
    if (!namespace) {
      const matches = definitions
        .flatMap((definition) =>
          (definition.prefixes || []).map((prefix) => ({
            id: definition.id,
            prefix,
          })),
        )
        .filter(
          ({ prefix }) =>
            skill.name === prefix || skill.name.startsWith(`${prefix}-`),
        )
        .sort((a, b) => b.prefix.length - a.prefix.length);
      namespace = matches[0]?.id || validated.policy.default;
    }
    counts.set(namespace, counts.get(namespace) + 1);
    return {
      name: skill.name,
      namespace,
      id: `${namespace}/${skill.name}`,
      description: skill.description,
      path: skill.path,
      tags: skill.tags,
      routing: skill.routing,
      'allowed-tools': skill['allowed-tools'],
      lines: skill.lines,
    };
  });

  const namespaces = definitions.map((definition) => ({
    id: definition.id,
    description: definition.description,
    count: counts.get(definition.id),
  }));

  for (const namespace of namespaces) {
    if (namespace.id !== validated.policy.default && namespace.count === 0) {
      policyError(`namespace "${namespace.id}" has no skills`);
    }
  }

  return { skills: namespacedSkills, namespaces };
}

function discoverSkills(rootDir) {
  const pluginsDir = path.join(rootDir, 'plugins');
  const skills = [];

  if (!fs.existsSync(pluginsDir)) return skills;

  for (const plugin of fs.readdirSync(pluginsDir)) {
    const skillsDir = path.join(pluginsDir, plugin, 'catalog');
    if (!fs.existsSync(skillsDir)) continue;

    for (const skill of fs.readdirSync(skillsDir)) {
      const skillPath = path.join(skillsDir, skill);
      const skillMd = path.join(skillPath, 'SKILL.md');

      if (!fs.statSync(skillPath).isDirectory()) continue;
      if (!fs.existsSync(skillMd)) continue;

      const content = fs.readFileSync(skillMd, 'utf8');
      const fm = parseFrontmatter(content);
      if (!fm || !fm.name || !fm.description) continue;

      const lineCount = content.split('\n').length;

      skills.push({
        name: fm.name,
        description: fm.description,
        path: toPortablePath(path.relative(rootDir, skillPath)),
        tags: extractTags(fm),
        routing: extractMetadataValue(content, 'routing'),
        mode: extractMetadataValue(content, 'mode'),
        modeContract: extractMetadataValue(content, 'mode-contract'),
        body: content,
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

function modeError(message) {
  console.error(`build-index: invalid mode: ${message}`);
  process.exit(1);
}

// A mode skill declares `metadata.mode: <id>` and `metadata.mode-contract: <heading>`, naming the
// `## <heading>` section that delegates receive while the mode is on. Its playbooks are the other
// catalog skills named `<id>-*`. The session hooks read this list; nothing else is hard-coded.
function collectModes(discovered, indexed) {
  const ids = new Map(indexed.map((skill) => [skill.name, skill.id]));
  const modes = [];
  for (const skill of discovered) {
    if (skill.mode === undefined && skill.modeContract === undefined) continue;
    const id = skill.mode;
    if (typeof id !== 'string' || !/^[a-z][a-z0-9]*$/.test(id)) {
      modeError(`${skill.name}: metadata.mode must be a lowercase word, got ${JSON.stringify(id)}`);
    }
    if (modes.some((mode) => mode.id === id)) modeError(`mode "${id}" is declared by more than one skill`);
    const contract = skill.modeContract;
    if (typeof contract !== 'string' || contract === '') {
      modeError(`${skill.name}: metadata.mode-contract must name a section heading`);
    }
    const headings = skill.body.split('\n').filter((line) => line.startsWith('## ')).map((line) => line.slice(3).trim());
    if (!headings.includes(contract)) modeError(`${skill.name}: no "## ${contract}" section for metadata.mode-contract`);
    const playbooks = discovered
      .filter((other) => other.name !== skill.name && other.name.startsWith(`${id}-`))
      .map((other) => other.name)
      .sort();
    if (playbooks.length === 0) modeError(`mode "${id}" has no playbook skills named ${id}-*`);
    modes.push({ id, skill: ids.get(skill.name), path: skill.path, contract, playbooks });
  }
  return modes.sort((a, b) => a.id.localeCompare(b.id));
}

function catalogPayload(skills, namespaces, modes) {
  return {
    description: 'Compact skill index. Filter by namespace, then use name/description/tags to match tasks. Load instructions and bundled resources only when needed.',
    count: skills.length,
    namespaces,
    modes,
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
  const discoveredSkills = discoverSkills(rootDir);
  const { skills, namespaces } = applyNamespaces(discoveredSkills);
  const payload = catalogPayload(skills, namespaces, collectModes(discoveredSkills, skills));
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
