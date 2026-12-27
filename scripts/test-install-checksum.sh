#!/bin/sh
# Offline. Stop at tar so no binary is installed or launched.
set -eu
cd "$(dirname "$0")/.."
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
mkdir "$d/bin"
unset MAIL_USE_INSECURE
export HOME=$d TMPDIR=$d SCENARIO
for cmd in uname mktemp rm awk tr cp cat grep; do
  ln -s "$(command -v "$cmd")" "$d/bin/$cmd"
done
cat > "$d/bin/curl" <<'SH'
#!/bin/sh
set -eu
case "$6" in
  *.sha256)
    case "$SCENARIO" in
      missing) exit 22 ;;
      duplicate) printf '%s\n%s\n' "$HASH" "$HASH" > "$5" ;;
      invalid) echo bad > "$5" ;;
      *) echo "$HASH  sample" > "$5" ;;
    esac ;;
  *) echo fixture > "$5" ;;
esac
SH
cat > "$d/verifier" <<'SH'
#!/bin/sh
case "$SCENARIO" in
  failed) echo "$HASH  sample"; exit 1 ;;
  empty) exit 0 ;;
  mismatch) echo "a${HASH#?}" ;;
  *) echo "$HASH  sample" ;;
esac
SH
printf '%s\n' '#!/bin/sh' 'echo tar > "$HOME/reached"' 'exit 1' > "$d/bin/tar"
chmod +x "$d/verifier" "$d/bin/curl" "$d/bin/tar"
export HASH=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
check() {
  rm -f "$d/reached"
  if MAIL_USE_INSECURE="$1" PATH="$d/bin" /bin/sh install.sh > "$d/log" 2>&1; then exit 1; fi
  if [ "$2" = extract ]; then
    test -f "$d/reached" || { cat "$d/log"; exit 1; }
    if [ "$1" = 1 ]; then grep -q 'UNVERIFIED' "$d/log"; fi
  elif [ -f "$d/reached" ]; then
    echo "$tool accepted $SCENARIO with override=$1" >&2
    exit 1
  fi
}
for tool in sha256sum shasum openssl; do
  ln -s "$d/verifier" "$d/bin/$tool"
  SCENARIO=good
  check 0 extract
  SCENARIO=missing
  check 0 reject
  check 1 extract
  for SCENARIO in failed empty duplicate invalid mismatch; do
    check 0 reject
    check 1 reject
  done
  rm "$d/bin/$tool"
done
tool=none
SCENARIO=good
check 0 reject
check 1 extract
