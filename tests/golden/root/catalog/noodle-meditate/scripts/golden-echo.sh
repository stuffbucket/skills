#!/bin/sh
# Golden-corpus helper: echo arguments and the working directory name.
printf 'argc=%s\n' "$#"
for arg in "$@"; do printf '[%s]\n' "$arg"; done
printf 'cwd=%s\n' "$(basename "$(pwd -P)")"
if [ -f SKILL.md ]; then printf 'SKILL.md present\n'; fi
printf 'stderr line\n' >&2
