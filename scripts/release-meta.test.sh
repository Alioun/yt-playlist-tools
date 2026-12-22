#!/usr/bin/env bash
# Table test for release-meta.sh. Run: scripts/release-meta.test.sh
set -uo pipefail

cd "$(dirname "$0")/.."
failures=0

# expect <want> <version> <tags> <event> <ref>
#   want is "fail", or the expected "release channel kind cws".
expect() {
  local want="$1" version="$2" tags="$3" event="$4" ref="$5" got
  if got=$(GITHUB_OUTPUT= GITHUB_STEP_SUMMARY= scripts/release-meta.sh \
      --version "$version" --tags "$tags" --event "$event" --ref "$ref" 2>/dev/null); then
    got=$(echo "$got" | awk -F= '$1=="release"{r=$2} $1=="channel"{c=$2} $1=="kind"{k=$2} $1=="cws"{w=$2} END{print r, c, k, w}')
  else
    got=fail
  fi
  if [ "$got" = "$want" ]; then
    echo "ok   $version [$tags] $event $ref -> $got"
  else
    echo "FAIL $version [$tags] $event $ref -> $got, want $want"
    failures=$((failures + 1))
  fi
}

main=refs/heads/main

expect "true stable major false" 2.0.0 "" push $main
expect "false stable major false" 2.0.0 "" workflow_dispatch $main
expect "false stable major false" 2.0.0 "" push refs/heads/dev
expect "false stable minor false" 1.5.0 "" push $main
expect "false stable minor false" 1.99.1 "" push $main
expect "false stable major false" 2.0.1 "" push $main
expect "false stable major false" 3.0.0 "" push $main
expect "false stable patch false" 2.0.0 "v2.0.0" push $main
expect "true stable patch false" 2.0.10 "v2.0.0 v2.0.9" push $main
expect "true stable minor false" 2.1.0 "v2.0.1 v2.0.0" push $main
expect "true stable major false" 3.0.0 "v2.0.0 v2.1.1" push $main
expect "false stable patch false" 2.0.901 "v2.0.0" push $main
expect "true stable patch false" 2.0.65535 "v2.0.0" push $main
for bad in 2.0 02.0.0 2.0.0-rc1 70000.0.0 2.65536.0 2.0.18446744073709551617; do
  expect fail "$bad" "" push $main
done
for bad in v1.99.1 v2.0.0-rc1 2.0.1 v2.0.901 v65536.0.0 'v*'; do
  expect fail 2.0.1 "v2.0.0 $bad" push $main
done
expect fail 2.1.1 "v2.1.0" push $main
expect fail 2.0.0 "v2.0.0 v2.0.1" push $main
expect fail 1.5.0 "v2.0.0" push $main
expect fail 2.0.9 "v2.0.10 v2.0.0" push $main

# Simulate a remote that sent partial output before disconnecting.
fake=$(mktemp -d) || exit 1
trap 'rm -rf "$fake"' EXIT
printf '%s\n' '#!/bin/sh' 'echo "abc refs/tags/v2.0.0"' 'exit 1' > "$fake/git"
chmod +x "$fake/git"
if PATH="$fake:$PATH" GITHUB_OUTPUT= GITHUB_STEP_SUMMARY= scripts/release-meta.sh --version 2.0.1 --event push --ref $main; then
  echo "FAIL failed remote tag lookup"
  failures=$((failures + 1))
fi

# expect_previous <want> <version> <tags>: the release the notes say this one follows.
expect_previous() {
  local want="$1" version="$2" tags="$3" got
  got=$(GITHUB_OUTPUT= GITHUB_STEP_SUMMARY= scripts/release-meta.sh \
      --version "$version" --tags "$tags" --event push --ref $main 2>/dev/null | awk -F= '$1=="previous"{print $2}')
  if [ "$got" = "$want" ]; then
    echo "ok   $version [$tags] previous -> $got"
  else
    echo "FAIL $version [$tags] previous -> $got, want $want"
    failures=$((failures + 1))
  fi
}

expect_previous 1.4.5 2.0.0 ""
expect_previous 2.0.0 2.0.1 "v2.0.0"
expect_previous 2.0.10 2.0.11 "v2.0.10 v2.0.0 v2.0.9"

if [ "$failures" -gt 0 ]; then
  echo "$failures case(s) failed"
  exit 1
fi
echo "All release-meta cases passed."
