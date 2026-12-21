#!/bin/sh
set -eu

output=${1:?Usage: scripts/build-pages.sh NEW_OUTPUT_DIRECTORY}
cd "$(dirname "$0")/.."
mkdir "$output"
mkdir "$output/running" "$output/weekly" "$output/strength" "$output/shared"

# Explicit allowlist. Invoking this from a checkout with private-data is safe.
for asset in index.html \
  running/index.html running/ledger.js running/ledger.css running/backup.js \
  running/start.js running/manifest.webmanifest running/icon-192.png running/icon-512.png \
  weekly/index.html weekly/planner.css weekly/planner.js weekly/model.js weekly/start.js \
  strength/index.html strength/strength.css strength/model.js strength/log.js strength/start.js \
  strength/manifest.webmanifest strength/icon-192.png strength/icon-512.png \
  shared/styles.css shared/auth.js shared/config.js shared/database.js shared/sync.js
do
  cp "$asset" "$output/$asset"
done
