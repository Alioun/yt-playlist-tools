#!/usr/bin/env bash
# Decides whether a push can start a stable release.
#
# Usage: scripts/release-meta.sh [--version V] [--tags "v2.0.0 v2.1.0"] [--event E] [--ref R]
#   Defaults: package.json's version, the remote's v* tags, and
#   GITHUB_EVENT_NAME / GITHUB_REF.
#
# Writes release, version, channel, kind, cws and previous (the highest
# release, or 1.4.5 before the first) to $GITHUB_OUTPUT (or
# stdout), and the reason to $GITHUB_STEP_SUMMARY when set.
#
# Eligibility depends only on tags, never on the push's `before`, so force
# pushes, multi-commit merges and replaced runs can't skip or repeat one.
# Fails closed: a malformed version or one below the last release fails.
set -efuo pipefail

version=$(jq -r '.version' package.json)
tags=""
tags_given=false
event="${GITHUB_EVENT_NAME:-}"
ref="${GITHUB_REF:-}"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --version) version="$2"; shift 2 ;;
    --tags) tags="$2"; tags_given=true; shift 2 ;;
    --event) event="$2"; shift 2 ;;
    --ref) ref="$2"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [ "$tags_given" = false ]; then
  # The remote is the truth; the checkout's own tags may be stale or shallow.
  tags=$(git ls-remote --tags --refs origin 'refs/tags/v*' | sed 's|.*refs/tags/||')
fi

# The last release on AMO before the tags start (1.4.5); `kind` of the first
# release is measured against it.
BASELINE="1.4.5"
FIRST_RELEASE="2.0.0"

strict='^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'

# Chrome allows 0-65535 per part; the cap also keeps bash arithmetic exact.
in_range() {
  local IFS=. part
  for part in $1; do
    [ "${#part}" -le 5 ] && [ "$part" -le 65535 ] || return 1
  done
}

summary() {
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "$1" >> "$GITHUB_STEP_SUMMARY"; fi
  echo "$1" >&2
}

fail() { echo "::error::$1"; summary "**Release failed:** $1"; exit 1; }

# Prints -1, 0 or 1 comparing two strict versions part by part.
compare() {
  local IFS=.
  local -a a=($1) b=($2)
  for i in 0 1 2; do
    if (( a[i] < b[i] )); then echo -1; return; fi
    if (( a[i] > b[i] )); then echo 1; return; fi
  done
  echo 0
}

[[ "$version" =~ $strict ]] || fail "package.json version '$version' isn't MAJOR.MINOR.PATCH with numbers only (REL-CI-01)"
in_range "$version" || fail "package.json version '$version' has a part above 65535, which Chrome rejects"

highest=""
first_seen=false
for tag in $tags; do
  v="${tag#v}"
  if [[ "$tag" != v* || ! "$v" =~ $strict || "$v" =~ \.9[0-9]{2}$ ]] || ! in_range "$v" || [ "$(compare "$v" "$FIRST_RELEASE")" = -1 ]; then
    fail "unexpected release tag $tag"
  fi
  [ "$v" = "$FIRST_RELEASE" ] && first_seen=true
  if [ -z "$highest" ] || [ "$(compare "$v" "$highest")" = 1 ]; then highest="$v"; fi
done
if [ -n "$highest" ] && [ "$first_seen" = false ]; then fail "release history is missing v$FIRST_RELEASE"; fi

channel=stable
cws=false
previous="${highest:-$BASELINE}"
IFS=. read -r new_major new_minor _ <<< "$version"
IFS=. read -r old_major old_minor _ <<< "$previous"
if [ "$new_major" != "$old_major" ]; then
  kind=major
elif [ "$new_minor" != "$old_minor" ]; then
  kind=minor
else
  kind=patch
fi

release=false
if [ -n "$highest" ] && [ "$(compare "$version" "$highest")" = -1 ]; then
  fail "version $version is below the last release v$highest"
elif [ "$version" = "$highest" ]; then
  reason="v$version is already reserved."
elif [ -z "$highest" ] && [ "$version" != "$FIRST_RELEASE" ]; then
  reason="The first release must be $FIRST_RELEASE."
elif [[ "$version" =~ \.9[0-9]{2}$ ]]; then
  reason="v$version is reserved for the retired beta channel."
elif [ "$event" != "push" ] || [ "$ref" != "refs/heads/main" ]; then
  reason="v$version would release, but only a push to main releases (this is $event on ${ref:-no ref})."
else
  release=true
  reason="A $channel $kind release of v$version follows v$previous."
fi

summary "**Release:** $release. $reason"

if [ -n "${GITHUB_OUTPUT:-}" ]; then exec >> "$GITHUB_OUTPUT"; fi
echo "release=$release"
echo "version=$version"
echo "channel=$channel"
echo "kind=$kind"
echo "cws=$cws"
echo "previous=$previous"
