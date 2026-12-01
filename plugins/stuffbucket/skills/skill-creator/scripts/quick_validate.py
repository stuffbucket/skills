#!/usr/bin/env python3
"""
Quick validation script for skills - minimal version

Usage:
    quick_validate.py <skill_directory> | --all <skills_root>

One leading literal `--` is ignored, because pnpm 12 forwards a separator
written after the script name. Any other flag-like argument is rejected with
the usage text.
"""

import sys
import re
from pathlib import Path, PurePosixPath

try:
    import yaml
except ImportError:
    yaml = None


def _parse_scalar(value):
    """Parse the small scalar subset used by supported frontmatter fields."""
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1]:
        if value[0] == '"':
            return value[1:-1].replace(r'\"', '"').replace(r'\\', '\\')
        if value[0] == "'":
            return value[1:-1].replace("''", "'")
    if value in ('{}', '[]'):
        return {} if value == '{}' else []
    if value.lower() in ('true', 'false'):
        return value.lower() == 'true'
    if value.lower() in ('null', '~'):
        return None
    if re.fullmatch(r'-?\d+', value):
        return int(value)
    if re.fullmatch(r'-?(?:\d+\.\d*|\d*\.\d+)', value):
        return float(value)
    return value


def parse_frontmatter(text):
    """Parse the supported YAML frontmatter subset without PyYAML."""
    match = re.match(r'^---\n(.*?)\n---', text, re.DOTALL)
    if not match:
        return None

    lines = match.group(1).splitlines()
    result = {}
    index = 0
    while index < len(lines):
        line = lines[index]
        if not line.strip() or line.lstrip().startswith('#'):
            index += 1
            continue
        if line.startswith((' ', '\t')) or ':' not in line:
            index += 1
            continue

        key, _, raw_value = line.partition(':')
        key = key.strip()
        raw_value = raw_value.strip()
        if raw_value:
            if raw_value[0] not in ('"', "'") and re.search(r':\s', raw_value):
                return None
            result[key] = _parse_scalar(raw_value)
            index += 1
            continue

        nested_lines = []
        index += 1
        while index < len(lines) and (
            not lines[index].strip() or lines[index].startswith((' ', '\t'))
        ):
            if lines[index].strip() and not lines[index].lstrip().startswith('#'):
                nested_lines.append(lines[index])
            index += 1

        if not nested_lines:
            result[key] = ''
        elif all(line.lstrip().startswith('- ') for line in nested_lines):
            result[key] = [
                _parse_scalar(line.lstrip()[2:]) for line in nested_lines
            ]
        else:
            mapping = {}
            base_indent = min(len(line) - len(line.lstrip()) for line in nested_lines)
            current_parent = None
            for nested_line in nested_lines:
                indent = len(nested_line) - len(nested_line.lstrip())
                stripped = nested_line.strip()
                if ':' not in stripped:
                    mapping[stripped] = None
                    current_parent = None
                    continue
                nested_key, _, nested_value = stripped.partition(':')
                nested_key = nested_key.strip()
                if indent > base_indent and current_parent is not None:
                    parent = mapping[current_parent]
                    if isinstance(parent, dict):
                        parent[nested_key] = _parse_scalar(nested_value)
                    continue
                parsed_value = _parse_scalar(nested_value)
                if nested_value.strip() == '':
                    parsed_value = {}
                mapping[nested_key] = parsed_value
                current_parent = nested_key
            result[key] = mapping

    return result


RESOURCE_DIRECTORIES = ('scripts', 'references', 'assets', 'templates')


def find_resource_references(body: str) -> list[str]:
    """Return local skill-resource references outside fenced code blocks."""
    visible_lines = []
    fence_marker = None
    for line in body.splitlines():
        stripped = line.lstrip()
        marker_match = re.match(r'^(`{3,}|~{3,})', stripped)
        if marker_match:
            marker = marker_match.group(1)
            if fence_marker is None:
                fence_marker = marker[0]
            elif marker[0] == fence_marker:
                fence_marker = None
            continue
        if fence_marker is None:
            visible_lines.append(line)

    visible_body = '\n'.join(visible_lines)
    candidates = []
    candidates.extend(
        match.group(1)
        for match in re.finditer(r'\[[^\]]*\]\(([^\s)]+)', visible_body)
    )
    candidates.extend(
        match.group(1)
        for match in re.finditer(r'(?<!`)`([^`\n]+)`(?!`)', visible_body)
    )

    references = []
    resource_pattern = re.compile(
        r'(?<![A-Za-z0-9_./-])((?:scripts|references|assets|templates)/[^\s`"\'<>),;]+)'
    )
    for candidate in candidates:
        if any(marker in candidate for marker in ('<', '>', '*')):
            continue
        unsafe_reference = next(
            (
                candidate
                for directory in RESOURCE_DIRECTORIES
                if candidate.startswith(f'/{directory}/')
                or candidate.startswith(f'{directory}\\')
            ),
            None,
        )
        if unsafe_reference is not None:
            if unsafe_reference not in references:
                references.append(unsafe_reference)
            continue
        for match in resource_pattern.finditer(candidate):
            reference = match.group(1).rstrip('.')
            reference = reference.split('#', 1)[0].split('?', 1)[0]
            if reference and reference not in references:
                references.append(reference)
    return references


def validate_skill(skill_path):
    """Basic validation of a skill."""
    skill_path = Path(skill_path)

    skill_md = skill_path / 'SKILL.md'
    if not skill_md.exists():
        return False, "SKILL.md not found"

    content = skill_md.read_text()
    if not content.startswith('---'):
        return False, "No YAML frontmatter found"

    match = re.match(r'^---\n(.*?)\n---', content, re.DOTALL)
    if not match:
        return False, "Invalid frontmatter format"

    frontmatter = parse_frontmatter(content)
    if frontmatter is None:
        return False, "Invalid YAML in frontmatter"

    ALLOWED_PROPERTIES = {'name', 'description', 'license', 'allowed-tools', 'metadata', 'compatibility'}

    unexpected_keys = set(frontmatter.keys()) - ALLOWED_PROPERTIES
    if unexpected_keys:
        return False, (
            f"Unexpected key(s) in SKILL.md frontmatter: {', '.join(sorted(unexpected_keys))}. "
            f"Allowed properties are: {', '.join(sorted(ALLOWED_PROPERTIES))}"
        )

    if 'name' not in frontmatter:
        return False, "Missing 'name' in frontmatter"
    if 'description' not in frontmatter:
        return False, "Missing 'description' in frontmatter"

    name = frontmatter.get('name', '')
    if not isinstance(name, str):
        return False, f"Name must be a string, got {type(name).__name__}"
    name = name.strip()
    if not name:
        return False, "Name cannot be empty"
    if not re.match(r'^[a-z0-9-]+$', name):
        return False, f"Name '{name}' should be kebab-case (lowercase letters, digits, and hyphens only)"
    if name.startswith('-') or name.endswith('-') or '--' in name:
        return False, f"Name '{name}' cannot start/end with hyphen or contain consecutive hyphens"
    if len(name) > 64:
        return False, f"Name is too long ({len(name)} characters). Maximum is 64 characters."
    if name != skill_path.name:
        return False, f"Name '{name}' must match directory name '{skill_path.name}'"

    description = frontmatter.get('description', '')
    if not isinstance(description, str):
        return False, f"Description must be a string, got {type(description).__name__}"
    description = description.strip()
    if not description:
        return False, "Description cannot be empty"
    if '<' in description or '>' in description:
        return False, "Description cannot contain angle brackets (< or >)"
    if len(description) > 1024:
        return False, f"Description is too long ({len(description)} characters). Maximum is 1024 characters."

    if 'metadata' in frontmatter:
        metadata = frontmatter['metadata']
        if (
            not isinstance(metadata, dict)
            or not all(isinstance(key, str) and isinstance(value, str)
                       for key, value in metadata.items())
        ):
            return False, "Metadata must be a flat string map"

    if 'allowed-tools' in frontmatter:
        allowed_tools = frontmatter['allowed-tools']
        if not isinstance(allowed_tools, str) or not allowed_tools.split():
            return False, "Allowed-tools must be a whitespace-delimited string"

    if 'compatibility' in frontmatter:
        compatibility = frontmatter['compatibility']
        if not isinstance(compatibility, str):
            return False, f"Compatibility must be a string, got {type(compatibility).__name__}"
        if len(compatibility) > 500:
            return False, f"Compatibility is too long ({len(compatibility)} characters). Maximum is 500 characters."

    # ── Content completeness checks ──

    # Detect leftover TODO markers from the init template
    body = content[match.end():]  # text after frontmatter
    todo_lines = [
        i + 1 for i, line in enumerate(body.splitlines())
        if re.search(r'\[TODO\b', line)
    ]
    if todo_lines:
        return False, f"Unfinished [TODO] markers on line(s) {', '.join(str(n) for n in todo_lines[:5])} (relative to body)"

    # Detect leftover description placeholder in frontmatter
    if description.startswith('[TODO'):
        return False, "Frontmatter description is still a placeholder"

    # ── Placeholder file detection ──

    PLACEHOLDER_SIGNATURES = [
        'This is a placeholder script',
        'This is a placeholder for detailed reference documentation',
        'This placeholder represents where asset files would be stored',
    ]

    for subdir in ('scripts', 'references', 'assets'):
        sub_path = skill_path / subdir
        if not sub_path.is_dir():
            continue
        for f in sub_path.iterdir():
            if not f.is_file():
                continue
            try:
                file_text = f.read_text(errors='ignore')[:2048]
            except OSError:
                continue
            for sig in PLACEHOLDER_SIGNATURES:
                if sig in file_text:
                    return False, f"Placeholder file not replaced: {subdir}/{f.name}"

    # ── Referenced resource presence check ──

    resolved_skill_path = skill_path.resolve()
    for reference in find_resource_references(body):
        if '\\' in reference:
            return False, f"Invalid resource reference: {reference}"
        relative_path = PurePosixPath(reference)
        if relative_path.is_absolute() or any(
            part in ('', '.', '..') for part in relative_path.parts
        ):
            return False, f"Invalid resource reference: {reference}"

        resource_path = (skill_path / Path(*relative_path.parts)).resolve()
        if (
            resource_path != resolved_skill_path
            and resolved_skill_path not in resource_path.parents
        ):
            return False, f"Resource reference escapes skill directory: {reference}"
        if not resource_path.is_file():
            return False, f"SKILL.md references {reference} but the file does not exist"

    # ── Markdown lint checks ──
    md_warnings = lint_markdown_files(skill_path)
    if md_warnings:
        warnings_str = "; ".join(md_warnings[:5])
        return False, f"Markdown lint issues: {warnings_str}"

    return True, "Skill is valid!"


def lint_markdown_files(skill_path):
    """Check .md files for common markdown lint issues using markdownlint-cli2."""
    import subprocess
    import shutil

    md_files = list(skill_path.rglob("*.md"))
    if not md_files:
        return []

    node = shutil.which("node")
    wrapper = Path(__file__).with_name("safe_markdownlint.mjs")
    if node is None or not wrapper.is_file():
        print("  Warning: safe Markdown lint runner not found. Markdown lint issues may cause CI failures.")
        print("  Install project dependencies with: mise install && pnpm install --frozen-lockfile")
        return []

    try:
        result = subprocess.run(
            [node, str(wrapper)] + [str(f) for f in md_files],
            capture_output=True, text=True, timeout=60,
        )
        if result.returncode != 0:
            # Extract error lines from stdout (markdownlint outputs there)
            output = result.stdout + result.stderr
            errors = [
                line for line in output.splitlines()
                if " error " in line
            ]
            return errors[:5] if errors else ["markdownlint-cli2 reported errors (run it directly for details)"]
    except (subprocess.TimeoutExpired, OSError):
        print("  Warning: markdownlint-cli2 timed out or failed to run")
        return []

    return []


def validate_all_skills(skills_root):
    """Validate every skill under a root directory (each subdirectory with a SKILL.md)."""
    root = Path(skills_root)
    if not root.is_dir():
        print(f"Error: {skills_root} is not a directory")
        return False

    skill_dirs = sorted({skill_md.parent for skill_md in root.rglob('SKILL.md')})

    if not skill_dirs:
        print(f"No skills found under {skills_root}")
        return False

    all_valid = True
    names = {}
    for skill_dir in skill_dirs:
        valid, message = validate_skill(skill_dir)
        status = "PASS" if valid else "FAIL"
        print(f"  [{status}] {skill_dir.name}: {message}")
        if not valid:
            all_valid = False
            continue

        content = (skill_dir / 'SKILL.md').read_text()
        frontmatter = parse_frontmatter(content)
        names.setdefault(frontmatter['name'].strip(), []).append(skill_dir)

    for name, directories in sorted(names.items()):
        if len(directories) < 2:
            continue
        locations = ', '.join(str(directory.relative_to(root)) for directory in directories)
        print(f"  [FAIL] Duplicate skill name '{name}': {locations}")
        all_valid = False

    print()
    print(f"Validated {len(skill_dirs)} skill(s): {'all passed' if all_valid else 'some failed'}")
    return all_valid


def main(argv):
    args = list(argv)
    if args[:1] == ['--']:
        args = args[1:]
    if len(args) == 2 and args[0] == '--all' and not args[1].startswith('-'):
        return 0 if validate_all_skills(args[1]) else 1
    if len(args) == 1 and not args[0].startswith('-'):
        valid, message = validate_skill(args[0])
        print(message)
        return 0 if valid else 1
    print("Usage:")
    print("  python quick_validate.py <skill_directory>        # validate one skill")
    print("  python quick_validate.py --all <skills_root>      # validate all skills")
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
