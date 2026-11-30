#!/usr/bin/env bash
# Real Trezor screens: runs trezor/shots.py inside the official trezor-user-env image (emulator + firmware + trezorlib).
# Usage: ./trezor.sh [MODEL] [VERSION]   e.g. T3B1 2.13.1 (Safe 3), T3T1 2.13.1 (Safe 5). Output: out/trezor-<MODEL>/
set -euo pipefail
cd "$(dirname "$0")"
MODEL="${1:-T3B1}" VERSION="${2:-2.13.1}"
rm -rf "out/trezor-$MODEL" && mkdir -p out
docker run --rm -v "$PWD/trezor:/work:ro" -v "$PWD/out:/out" --entrypoint /trezor-user-env/.venv/bin/python \
  -w /trezor-user-env ghcr.io/trezor/trezor-user-env -u /work/shots.py "$MODEL" "$VERSION"
