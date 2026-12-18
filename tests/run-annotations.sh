#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
trap 'rm -rf .annotation-build' EXIT
npx --no-install tsc \
  --strict \
  --target es2022 \
  --module commonjs \
  --lib es2022,dom \
  --outDir .annotation-build \
  lib/reading/annotation-utils.ts
node --test tests/annotations.test.cjs
