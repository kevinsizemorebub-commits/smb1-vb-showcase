#!/bin/sh
# Rebuild c64/engine.prg from c64/engine.asm. Needs 64tass (apt install 64tass).
# Do not add -a: the data block's marker bytes must stay plain ASCII.
set -e
cd "$(dirname "$0")/.."
64tass c64/engine.asm -o c64/engine.prg -l c64/engine.lbl --quiet
ls -l c64/engine.prg
