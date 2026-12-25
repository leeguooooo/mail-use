#!/bin/sh
# Finish a folder of release files: scripts/release-assets.sh DIR
#
# Every *-use tool publishes its archives as <tool>-<platform>.tar.gz (or .zip), where platform is
# darwin-arm64, darwin-x64, linux-arm64, linux-x64 or win32-x64, each with a .sha256 file, plus one
# SHA256SUMS for the whole release. Archives built under another name get a copy with this name.
# The old names stay: versions already installed ask for them when they upgrade.
# Shared by the *-use repositories; see docs/upgrade.md in leeguooooo/plugins.
set -eu
cd "${1:?usage: release-assets.sh DIR}"

hash() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi; }

for file in *; do
  case $file in *.tar.gz|*.zip) ;; *) continue ;; esac
  name=$(printf '%s\n' "$file" | sed -E \
    -e 's/-v[0-9]+\.[0-9]+\.[0-9]+([-.])/\1/' \
    -e 's/-(aarch64-apple-darwin)\./-darwin-arm64./' \
    -e 's/-(x86_64-apple-darwin|darwin-x86_64)\./-darwin-x64./' \
    -e 's/-(aarch64-unknown-linux-gnu|linux-arm64-gnu)\./-linux-arm64./' \
    -e 's/-(x86_64-unknown-linux-gnu|linux-x64-gnu|linux-x86_64)\./-linux-x64./' \
    -e 's/-(x86_64-pc-windows-(gnu|msvc)|windows-x86_64|windows-x64)\./-win32-x64./')
  [ "$name" = "$file" ] || cp "$file" "$name"
done

rm -f SHA256SUMS
for file in *; do
  case $file in *.sha256) continue ;; esac
  hash "$file" > "$file.sha256"
done
cat ./*.sha256 > SHA256SUMS
