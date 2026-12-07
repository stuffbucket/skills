#!/bin/sh
# Golden-corpus helper: emit invalid UTF-8 on stdout and stderr.
printf 'ok \377\376 end\n'
printf 'err \303\n' >&2
