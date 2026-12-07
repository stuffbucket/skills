#!/usr/bin/env python3
"""
Skill Packager - Creates a distributable .skill file of a skill folder

Usage:
    package_skill.py <path/to/skill-folder> [output-directory]

One leading literal `--` is ignored, because pnpm 12 forwards a separator
written after the script name. Any other flag-like argument is rejected.

Examples:
    package_skill.py plugins/stuffbucket/catalog/my-skill
    package_skill.py plugins/stuffbucket/catalog/my-skill ./dist
"""

import importlib.util
import sys
import zipfile
from pathlib import Path


def _load_validate_skill():
    """Load validate_skill from quick_validate.py in the same directory."""
    module_path = Path(__file__).resolve().parent / "quick_validate.py"
    if not module_path.is_file():
        print(f"Error: Required dependency not found: {module_path}")
        sys.exit(1)
    spec = importlib.util.spec_from_file_location("quick_validate", module_path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.validate_skill


def package_skill(skill_path, output_dir=None):
    """
    Package a skill folder into a .skill file.

    Args:
        skill_path: Path to the skill folder
        output_dir: Optional output directory for the .skill file (defaults to current directory)

    Returns:
        Path to the created .skill file, or None if error
    """
    skill_path = Path(skill_path).resolve()

    if not skill_path.exists():
        print(f"Error: Skill folder not found: {skill_path}")
        return None

    if not skill_path.is_dir():
        print(f"Error: Path is not a directory: {skill_path}")
        return None

    skill_md = skill_path / "SKILL.md"
    if not skill_md.exists():
        print(f"Error: SKILL.md not found in {skill_path}")
        return None

    print("Validating skill...")
    validate_skill = _load_validate_skill()
    valid, message = validate_skill(skill_path)
    if not valid:
        print(f"Validation failed: {message}")
        print("   Please fix the validation errors before packaging.")
        return None
    print(f"{message}\n")

    skill_name = skill_path.name
    if output_dir:
        output_path = Path(output_dir).resolve()
        output_path.mkdir(parents=True, exist_ok=True)
    else:
        output_path = Path.cwd()

    EXCLUDE_PATTERNS = {'__pycache__', '.pyc', '.DS_Store'}

    skill_filename = output_path / f"{skill_name}.skill"

    try:
        with zipfile.ZipFile(skill_filename, 'w', zipfile.ZIP_DEFLATED) as zipf:
            for file_path in skill_path.rglob('*'):
                if file_path.is_file():
                    if any(pat in str(file_path) for pat in EXCLUDE_PATTERNS):
                        continue
                    arcname = file_path.relative_to(skill_path.parent)
                    zipf.write(file_path, arcname)
                    print(f"  Added: {arcname}")

        print(f"\nSuccessfully packaged skill to: {skill_filename}")
        return skill_filename

    except Exception as e:
        print(f"Error creating .skill file: {e}")
        return None


def main():
    args = sys.argv[1:]
    if args[:1] == ['--']:
        args = args[1:]
    if not 1 <= len(args) <= 2 or any(arg.startswith('-') for arg in args):
        print("Usage: package_skill.py <path/to/skill-folder> [output-directory]")
        print("\nExamples:")
        print("  pnpm run package plugins/stuffbucket/catalog/my-skill")
        print("  package_skill.py plugins/stuffbucket/catalog/my-skill ./dist")
        sys.exit(1)

    skill_path = args[0]
    output_dir = args[1] if len(args) > 1 else None

    print(f"Packaging skill: {skill_path}")
    if output_dir:
        print(f"   Output directory: {output_dir}")
    print()

    result = package_skill(skill_path, output_dir)

    if result:
        sys.exit(0)
    else:
        sys.exit(1)


if __name__ == "__main__":
    main()
