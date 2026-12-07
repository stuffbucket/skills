#!/usr/bin/env python3
"""Golden-corpus helper: echo arguments as ASCII-escaped JSON."""
import json
import os
import sys

sys.stdout.write(json.dumps({"argv": sys.argv[1:], "cwd": os.path.basename(os.getcwd())}, sort_keys=True) + "\n")
sys.stderr.write("python stderr\n")
sys.exit(5 if "--exit-5" in sys.argv[1:] else 0)
