
#!/usr/bin/env bash

set -euo pipefail

cd "$(dirname "$0")/.."

trap 'rm -rf .test-build' EXIT

mkdir -p .test-build/node_modules/server-only

printf 'module.exports = {};\n' > .test-build/node_modules/server-only/index.js

printf 'declare const process: { env: Record<string, string | undefined> };\ndeclare module "server-only";\n' > .test-build/globals.d.ts

npx --no-install tsc \
  --strict \
  --target es2022 \
  --module commonjs \
  --lib es2022,dom \
  --skipLibCheck \
  --rootDir lib/ai \
  --outDir .test-build \
  .test-build/globals.d.ts \
  lib/ai/*.ts

node --test tests/core.test.cjs
bash tests/run.sh