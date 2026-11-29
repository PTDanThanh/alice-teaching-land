#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
trap 'rm -rf .analysis-build' EXIT
npx --no-install tsc \
  --strict \
  --target es2022 \
  --module commonjs \
  --outDir .analysis-build \
  lib/reading/vocabulary-analysis.ts
node --test tests/analysis.test.cjs
