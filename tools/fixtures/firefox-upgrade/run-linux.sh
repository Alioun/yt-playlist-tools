#!/usr/bin/env bash
set -euo pipefail

runner=run.py
extra=()
if [[ ${1:-} == --development ]]; then
  runner=development.py
  extra=("${2:?Expected the signed 1.5.0.307 XPI}" ${SIGNED:-})
  shift 2
elif [[ ${1:-} == --open-tabs ]]; then
  runner=open_tabs.py
  shift
elif [[ ${1:-} == --restarts ]]; then
  runner=restarts.py
  shift
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl -fsSL --max-time 60 'https://addons.mozilla.org/firefox/downloads/file/4307180/youtube_playlist_tools-1.4.5.xpi' -o "$work/legacy.xpi"
bun run zip:firefox > "$work/build.log" || { cat "$work/build.log"; exit 1; }
for channel in "${@:-release}"; do
  case "$channel" in
    release) url='https://download.mozilla.org/?product=firefox-latest-ssl&os=linux64&lang=en-US' ;;
    developer) url='https://download.mozilla.org/?product=firefox-devedition-latest-ssl&os=linux64&lang=en-US' ;;
    esr140) url='https://archive.mozilla.org/pub/firefox/releases/140.17.0esr/linux-x86_64/en-US/firefox-140.17.0esr.tar.xz' ;;
    esr153) url='https://archive.mozilla.org/pub/firefox/releases/153.9.0esr/linux-x86_64/en-US/firefox-153.9.0esr.tar.xz' ;;
    *) echo "Unknown Firefox channel: $channel" >&2; exit 1 ;;
  esac
  echo "Testing Firefox $channel"
  mkdir "$work/$channel"
  curl -fsSL --max-time 120 "$url" -o "$work/firefox.tar.xz"
  tar -xf "$work/firefox.tar.xz" -C "$work/$channel"
  uv run --with marionette-driver==3.8.0 python -B -u "tools/fixtures/firefox-upgrade/$runner" \
    "$work/$channel/firefox/firefox" "$work/legacy.xpi" .output/*-firefox.zip "${extra[@]}"
done
