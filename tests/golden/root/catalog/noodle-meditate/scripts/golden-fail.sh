#!/bin/sh
# Golden-corpus helper: partial output, stderr detail, exit 3.
printf 'partial output\n'
printf 'failure detail\n' >&2
exit 3
