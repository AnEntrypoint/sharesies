#!/bin/bash
set -eu
cd "$(dirname "$0")/../.."
L=${WINDOW_DIR:?set WINDOW_DIR to an empty folder}
mkdir -p "$L/t" "$L/home" "$L/cache" "$L/installed"
git rev-parse --short HEAD
url=$(grep -ohE 'https://github.com/AnEntrypoint/sharesies/releases/download/v[0-9.]+/sharesies-[0-9.]+\.tgz' README.md | head -1)
echo "release $url"
timeout 120 curl -fsSL --max-time 100 -o "$L/release.tgz" "$url"
echo "release file bytes $(stat -c %s "$L/release.tgz")"
echo '{}' > "$L/installed/package.json"
env -u NPM_CONFIG_CACHE -u npm_config_cache -u NPM_CONFIG_PREFIX -u npm_config_prefix HOME="$L/home" npm_config_cache="$L/cache" timeout 400 npm install --prefix "$L/installed" --no-audit --no-fund "$L/release.tgz" > "$L/install.log" 2>&1
echo "installed bytes $(du -sb "$L/installed/node_modules" | cut -f1)"
echo "installed packages $(find "$L/installed/node_modules" -name package.json -path '*node_modules/*' | grep -cE 'node_modules/(@[^/]+/)?[^/]+/package.json$')"
npm run build:web > "$L/build.log" 2>&1
echo "web bundle bytes $(stat -c %s web/bundle.js) gzipped $(gzip -9c web/bundle.js | wc -c)"
env TMPDIR="$L/t" timeout -s INT -k 20 600 node scripts/maturity/measure.mjs 2> "$L/measure.err" | grep -E '^(MEASURED|FAIL)'
rm -rf "$L/installed" "$L/cache" "$L/home" "$L/t" "$L/release.tgz"
