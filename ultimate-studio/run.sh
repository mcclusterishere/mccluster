#!/bin/sh
# Linux/macOS: ./run.sh --video takes/take.webm --script scripts/demo.txt [--preset poc-420] [--track commercial]
cd "$(dirname "$0")" && exec "${PYTHON:-python3}" -m us.run "$@"
