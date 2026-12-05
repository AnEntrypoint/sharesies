#!/bin/bash
set -u
cd "$(dirname "$0")/../.."
part=${1:?usage: window.sh checks | red 1/3 | red 2/3 | red 3/3 | red pin, with WINDOW_DIR set to an empty folder}
L=${WINDOW_DIR:?}
export RUN_MARK=release-$$-$(date +%s)
mark=$RUN_MARK
rc=0
mkdir -p "$L/t"
commit=$(git rev-parse HEAD)
git rev-parse --short HEAD
git status --short
step() {
  local name=$1 limit=$2 at=$(date +%s)
  shift 2
  env TMPDIR="$L/t" timeout -s INT -k 20 "$limit" "$@" > "$L/$name.log" 2>&1
  local code=$?
  echo "$name exit $code in $(( $(date +%s) - at ))s"
  [ $code = 0 ] || rc=1
}
summary() { grep -E "^ℹ (tests|pass|fail)|^✖|^NOT RED|^VACUOUS|^BROKEN|^STRAY|rows, |RESULT" "$L/$1.log" | head -20; }
isolated() { env -u NPM_CONFIG_CACHE -u npm_config_cache -u NPM_CONFIG_PREFIX -u npm_config_prefix HOME="$L/home" npm_config_cache="$L/cache" "$@"; }
if [ "$part" = checks ]; then
  step test 400 npm test; summary test
  step plain 450 node --test; summary plain
  step build 200 npm run build:web
  step browser 400 node web/e2e-browser-check.mjs; summary browser
  step forward 400 node --test --test-force-exit web/forward-browser.mjs; summary forward
  step red-browser 700 node scripts/red-checks.mjs browser; summary red-browser
  mkdir -p "$L/home" "$L/cache" "$L/cwd"
  echo '{}' > "$L/cwd/package.json"
  ( cd "$L/cwd" && isolated timeout -s INT -k 20 400 npx -y "github:AnEntrypoint/sharesies#$commit" --version > "$L/install.log" 2>&1 )
  version=$(node -p "require('./package.json').version")
  if grep -qx "$version" "$L/install.log"; then echo "installed $version from the commit"; else echo "install failed"; tail -5 "$L/install.log"; rc=1; fi
  step audit 100 npm audit; tail -1 "$L/audit.log"
elif [ "$part" = red ]; then
  step red 1800 node scripts/red-checks.mjs "${2:?which part, such as 1/3}"; summary red
else
  echo "there is no window $part"; rc=1
fi
env -u RUN_MARK node scripts/strays.mjs "$mark" || rc=1
git status --short
echo RELEASE_DONE $rc
exit $rc
