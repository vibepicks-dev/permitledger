#!/usr/bin/env bash
# Keep actor/src/core in sync with the shared engine in src/ before `apify push`.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p actor/src/core
cp src/engine.ts src/metros.ts src/schema.ts src/utils.ts src/classifier.ts actor/src/core/
