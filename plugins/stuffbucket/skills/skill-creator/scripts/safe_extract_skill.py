#!/usr/bin/env python3
"""Validate and safely extract a packaged skill archive."""

from __future__ import annotations

import os
import re
import shutil
import stat
import sys
import tempfile
import zipfile
from dataclasses import dataclass
from pathlib import Path, PurePosixPath


@dataclass(frozen=True)
class ArchiveLimits:
    max_archive_bytes: int = 20 * 1024 * 1024
    max_entries: int = 1000
    max_file_bytes: int = 10 * 1024 * 1024
    max_total_bytes: int = 100 * 1024 * 1024


class ArchiveValidationError(ValueError):
    """Raised when an archive is unsafe or does not contain one valid skill root."""


MARKDOWNLINT_CONFIG_NAMES = {
    ".markdownlint-cli2.jsonc",
    ".markdownlint-cli2.yaml",
    ".markdownlint-cli2.cjs",
    ".markdownlint-cli2.mjs",
    ".markdownlint.jsonc",
    ".markdownlint.json",
    ".markdownlint.yaml",
    ".markdownlint.yml",
    ".markdownlint.cjs",
    ".markdownlint.mjs",
}


def _validate_expected_name(expected_name: str) -> None:
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", expected_name):
        raise ArchiveValidationError(
            f"Invalid expected skill name: {expected_name!r}"
        )


def _normalized_member_name(info: zipfile.ZipInfo) -> tuple[str, tuple[str, ...]]:
    raw_name = info.filename
    if not raw_name:
        raise ArchiveValidationError("Archive contains an empty member name")
    if "\\" in raw_name:
        raise ArchiveValidationError(
            f"Archive member uses a backslash path: {raw_name!r}"
        )

    path_text = raw_name[:-1] if raw_name.endswith("/") else raw_name
    if not path_text or path_text.startswith("/"):
        raise ArchiveValidationError(
            f"Archive member uses an absolute or empty path: {raw_name!r}"
        )
    if re.match(r"^[A-Za-z]:", path_text):
        raise ArchiveValidationError(
            f"Archive member uses a Windows drive path: {raw_name!r}"
        )

    parts = tuple(path_text.split("/"))
    if any(part in ("", ".", "..") for part in parts):
        raise ArchiveValidationError(
            f"Archive member uses a non-canonical path: {raw_name!r}"
        )

    normalized = PurePosixPath(*parts).as_posix()
    return normalized, parts


def _member_kind(info: zipfile.ZipInfo) -> str:
    mode = (info.external_attr >> 16) & 0xFFFF
    file_type = stat.S_IFMT(mode)
    if info.is_dir():
        if file_type not in (0, stat.S_IFDIR):
            raise ArchiveValidationError(
                f"Archive directory has an invalid file type: {info.filename!r}"
            )
        return "directory"
    if file_type not in (0, stat.S_IFREG):
        raise ArchiveValidationError(
            f"Archive contains a link or special file: {info.filename!r}"
        )
    return "file"


def _inspect_open_archive(
    archive: zipfile.ZipFile,
    expected_name: str,
    limits: ArchiveLimits,
) -> list[zipfile.ZipInfo]:
    members = archive.infolist()
    if len(members) > limits.max_entries:
        raise ArchiveValidationError(
            f"Archive has {len(members)} entries; limit is {limits.max_entries}"
        )

    raw_names: set[str] = set()
    normalized_names: dict[str, str] = {}
    member_kinds: dict[str, str] = {}
    total_bytes = 0

    for info in members:
        if info.filename in raw_names:
            raise ArchiveValidationError(
                f"Archive contains a duplicate member name: {info.filename!r}"
            )
        raw_names.add(info.filename)

        normalized, parts = _normalized_member_name(info)
        if parts[-1] in MARKDOWNLINT_CONFIG_NAMES:
            raise ArchiveValidationError(
                f"Archive contains a forbidden Markdown lint configuration: {info.filename!r}"
            )
        if normalized in normalized_names:
            raise ArchiveValidationError(
                "Archive members normalize to the same path: "
                f"{normalized_names[normalized]!r} and {info.filename!r}"
            )
        normalized_names[normalized] = info.filename

        if parts[0] != expected_name:
            raise ArchiveValidationError(
                f"Archive member is outside the {expected_name!r} root: "
                f"{info.filename!r}"
            )
        if info.flag_bits & 0x1:
            raise ArchiveValidationError(
                f"Archive contains an encrypted member: {info.filename!r}"
            )

        kind = _member_kind(info)
        for index in range(1, len(parts)):
            ancestor = "/".join(parts[:index])
            if member_kinds.get(ancestor) == "file":
                raise ArchiveValidationError(
                    f"Archive path descends through a file: {info.filename!r}"
                )
        if kind == "file" and any(
            path.startswith(f"{normalized}/") for path in member_kinds
        ):
            raise ArchiveValidationError(
                f"Archive file conflicts with a directory path: {info.filename!r}"
            )
        member_kinds[normalized] = kind

        if kind == "file":
            if info.file_size > limits.max_file_bytes:
                raise ArchiveValidationError(
                    f"Archive member exceeds the file-size limit: {info.filename!r}"
                )
            total_bytes += info.file_size
            if total_bytes > limits.max_total_bytes:
                raise ArchiveValidationError(
                    "Archive exceeds the total uncompressed-size limit"
                )

    skill_manifests = [
        name for name, kind in member_kinds.items()
        if kind == "file" and PurePosixPath(name).name == "SKILL.md"
    ]
    expected_manifest = f"{expected_name}/SKILL.md"
    if skill_manifests != [expected_manifest]:
        if not skill_manifests:
            raise ArchiveValidationError(
                f"Archive must contain {expected_manifest!r}"
            )
        raise ArchiveValidationError(
            "Archive must contain exactly one root SKILL.md and no nested copies"
        )

    return members


def _open_checked_archive(archive: Path, limits: ArchiveLimits):
    source = archive.open("rb")
    try:
        source_stat = os.fstat(source.fileno())
        if not stat.S_ISREG(source_stat.st_mode):
            raise ArchiveValidationError("Archive path is not a regular file")
        if source_stat.st_size > limits.max_archive_bytes:
            raise ArchiveValidationError(
                f"Archive exceeds the {limits.max_archive_bytes}-byte size limit"
            )
        return source, zipfile.ZipFile(source, "r")
    except Exception:
        source.close()
        raise


def inspect_archive(
    archive: Path,
    expected_name: str,
    limits: ArchiveLimits,
) -> list[zipfile.ZipInfo]:
    """Validate an entire archive without extracting any member."""
    _validate_expected_name(expected_name)
    archive = Path(archive)
    try:
        source, opened_archive = _open_checked_archive(archive, limits)
        with source, opened_archive:
            return _inspect_open_archive(opened_archive, expected_name, limits)
    except ArchiveValidationError:
        raise
    except (OSError, zipfile.BadZipFile, zipfile.LargeZipFile) as error:
        raise ArchiveValidationError(f"Invalid ZIP archive: {error}") from error


def extract_skill(
    archive: Path,
    expected_name: str,
    destination: Path,
    limits: ArchiveLimits = ArchiveLimits(),
) -> None:
    """Validate a skill archive, extract to a temporary root, and rename it."""
    _validate_expected_name(expected_name)
    archive = Path(archive)
    destination = Path(destination)
    if os.path.lexists(destination):
        raise ArchiveValidationError(
            f"Destination already exists: {destination}"
        )

    temporary_root: Path | None = None
    try:
        destination.parent.mkdir(parents=True, exist_ok=True)
        source, opened_archive = _open_checked_archive(archive, limits)
        with source, opened_archive:
            members = _inspect_open_archive(opened_archive, expected_name, limits)
            temporary_root = Path(
                tempfile.mkdtemp(
                    prefix=f".{expected_name}-extract-",
                    dir=destination.parent,
                )
            )
            actual_total = 0
            for info in members:
                normalized, parts = _normalized_member_name(info)
                target = temporary_root.joinpath(*parts)
                if info.is_dir():
                    target.mkdir(parents=True, exist_ok=True)
                    continue

                target.parent.mkdir(parents=True, exist_ok=True)
                actual_file_size = 0
                with opened_archive.open(info, "r") as source_member:
                    with target.open("xb") as destination_member:
                        while True:
                            chunk = source_member.read(1024 * 1024)
                            if not chunk:
                                break
                            actual_file_size += len(chunk)
                            actual_total += len(chunk)
                            if actual_file_size > limits.max_file_bytes:
                                raise ArchiveValidationError(
                                    f"Extracted member exceeds the file-size limit: {normalized!r}"
                                )
                            if actual_total > limits.max_total_bytes:
                                raise ArchiveValidationError(
                                    "Extracted data exceeds the total size limit"
                                )
                            destination_member.write(chunk)
                if actual_file_size != info.file_size:
                    raise ArchiveValidationError(
                        f"Extracted size differs from ZIP metadata: {normalized!r}"
                    )

        extracted_root = temporary_root / expected_name
        if not extracted_root.is_dir():
            raise ArchiveValidationError(
                f"Archive root is not a directory: {expected_name!r}"
            )
        if os.path.lexists(destination):
            raise ArchiveValidationError(
                f"Destination appeared during extraction: {destination}"
            )
        extracted_root.rename(destination)
    except ArchiveValidationError:
        raise
    except (OSError, RuntimeError, zipfile.BadZipFile, zipfile.LargeZipFile) as error:
        raise ArchiveValidationError(f"Could not extract archive: {error}") from error
    finally:
        if temporary_root is not None:
            shutil.rmtree(temporary_root, ignore_errors=True)


def main(argv: list[str] | None = None) -> int:
    arguments = sys.argv[1:] if argv is None else argv
    if len(arguments) != 3:
        print(
            "Usage: safe_extract_skill.py ARCHIVE SKILL_NAME DESTINATION",
            file=sys.stderr,
        )
        return 2

    archive, expected_name, destination = arguments
    try:
        extract_skill(Path(archive), expected_name, Path(destination))
    except ArchiveValidationError as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1

    print(f"Extracted skill {expected_name!r} to {destination}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
