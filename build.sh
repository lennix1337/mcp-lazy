#!/usr/bin/env bash
# Builds build/mcp-lazy, tests it and, with --install, puts it in ~/.local/bin.
# The compiler goes to ~/.cache/blood, pinned by version and checksum.
set -euo pipefail
cd "$(dirname "$0")"
version=0.0.27
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) platform=linux-x86_64 sum=cf8ed8424b7a6bf28425c3464ba9f4d4c005bd0a3c424a14df612ece0e28878a ;;
  Linux-aarch64) platform=linux-arm64 sum=ad4bcbe4fe12e65ca046b0d20f3ee0da6071c7149c9a466cf1626da9133971a8 ;;
  *) echo "mcp-lazy builds on Linux and Windows, not on $(uname -sm)" >&2; exit 1 ;;
esac
blood="$HOME/.cache/blood/toolchain-$version/blood"
if [ ! -x "$blood" ]; then
  mkdir -p "$HOME/.cache/blood"
  fresh="$(mktemp -d "$HOME/.cache/blood/download-XXXXXX")"
  trap 'rm -rf "$fresh"' EXIT
  curl -fsSL "https://github.com/anomalyco/blood/releases/download/v$version/blood-$version-$platform.tar.gz" -o "$fresh/blood.tar.gz"
  echo "$sum  $fresh/blood.tar.gz" | sha256sum -c --quiet
  mkdir "$fresh/toolchain"
  tar xzf "$fresh/blood.tar.gz" -C "$fresh/toolchain"
  mv "$fresh/toolchain" "$(dirname "$blood")"
fi
# A Blood package is one folder: the shared files and the ones of this system meet in build/src.
rm -rf build
mkdir -p build/src
cp src/*.blood linux/*.blood build/src/
[ -n "${BLOOD_CC:-}" ] || for cc in clang clang-20 clang-19 clang-18 clang-17 clang-16; do if command -v "$cc" >/dev/null; then export BLOOD_CC="$cc"; break; fi; done
(cd build/src && "$blood" build lazy.main -o ../mcp-lazy)
node --test test/proxy.test.mjs
if [ "${1:-}" = --install ]; then
  install -Dm755 build/mcp-lazy "$HOME/.local/bin/mcp-lazy.new"
  mv "$HOME/.local/bin/mcp-lazy.new" "$HOME/.local/bin/mcp-lazy"
  echo "installed $HOME/.local/bin/mcp-lazy"
fi
