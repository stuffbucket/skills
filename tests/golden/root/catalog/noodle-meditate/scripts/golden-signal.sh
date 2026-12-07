#!/bin/sh
# Golden-corpus helper: terminate by SIGTERM.
printf 'before signal\n'
kill -TERM $$
