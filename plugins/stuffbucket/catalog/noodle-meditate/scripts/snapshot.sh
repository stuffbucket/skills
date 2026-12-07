#!/bin/sh
# Concatenate Markdown files into a delimited snapshot.
# Usage: snapshot.sh <input-dir> <output-file>

set -eu
input_dir="${1:?Usage: snapshot.sh <input-dir> <output-file>}"
output="${2:?Usage: snapshot.sh <input-dir> <output-file>}"

if [ ! -d "$input_dir" ]; then
  printf 'Input directory does not exist: %s\n' "$input_dir" >&2
  exit 1
fi

input_dir=$(cd "$input_dir" && pwd -P)
output_dir=$(cd "$(dirname "$output")" && pwd -P)
output="$output_dir/$(basename "$output")"

: > "$output"
find "$input_dir" -type f -name '*.md' -not -path '*/node_modules/*' -print | sort | while IFS= read -r file; do
  [ "$file" = "$output" ] && continue
  relative_path=${file#"$input_dir"/}
  printf '=== %s ===\n' "$relative_path" >> "$output"
  cat "$file" >> "$output"
  printf '\n\n' >> "$output"
done
printf '%s\n' "$output"
