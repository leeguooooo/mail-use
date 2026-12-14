#!/bin/bash
# Stage the official Node runtimes for the same release as the build host.
set -euo pipefail
version=$(node -p process.version)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
base="https://nodejs.org/dist/$version"
curl -fsSL --retry 3 "$base/SHASUMS256.txt" -o "$work/sums"
mkdir -p out
for target in darwin-arm64 darwin-x64 linux-x64 linux-arm64; do
  name=$target
  if [[ $target == linux-* ]]; then name="$target-gnu"; fi
  if [[ $target != darwin-arm64 ]]; then
    runtime="node-$version-$target"
    archive="$runtime.tar.gz"
    (
      cd "$work"
      curl -fsSL --retry 3 "$base/$archive" -o "$archive"
      awk -v a="$archive" '$2 == a {print}' sums > check
      test -s check
      shasum -a 256 -c check
      tar xzf "$archive" "$runtime/bin/node"
    )
    MAIL_USE_SEA_TARGET="$target" MAIL_USE_SEA_RUNTIME="$work/$runtime/bin/node" \
      node scripts/build_binary.js --skip-install --skip-tests
  fi
  if [[ $target == darwin-* ]]; then
    codesign --verify --strict dist/mail-use
    arch=${target#darwin-}
    if [[ $arch == x64 ]]; then arch=x86_64; fi
    lipo -verify_arch "$arch" dist/mail-use
  else
    arch=${target#linux-}
    [[ $arch == x64 ]] && arch=amd64
    COPYFILE_DISABLE=1 tar -cf - dist/mail-use scripts/mcp_smoke_test.js |
      docker run --rm -i --network none --cpus=1 --memory=768m --platform "linux/$arch" \
        --read-only --tmpfs /tmp:rw,exec,nosuid,nodev,size=256m --user 65534:65534 \
        -e HOME=/tmp -e MAILBOX_NO_DAEMON=1 node:24-bookworm \
        sh -c 'cd /tmp && tar xf - && node scripts/mcp_smoke_test.js /tmp/dist/mail-use'
  fi
  file="mail-use-$name.tar.gz"
  COPYFILE_DISABLE=1 tar -czf "out/$file" -C dist mail-use
  (cd out && shasum -a 256 "$file" > "$file.sha256")
done
(cd out && cat *.sha256 > SHA256SUMS && shasum -a 256 -c SHA256SUMS)
