#!/bin/bash
# Upload the staged library media to R2, idempotently.
#
#   CLOUDFLARE_ACCOUNT_ID=... scripts/library/upload-media.sh /path/to/islamicbooks-media [prefix]
#
# The staging folder mirrors R2 keys one to one. A ledger next to it records
# key + size + sha1 of every object already uploaded, so a re-run only sends
# what is new or changed. Objects are never deleted by this script.
set -euo pipefail
STAGE="${1:?staging dir}"; PREFIX="${2:-}"
BUCKET=ispmd-library
WRANGLER="$(cd "$(dirname "$0")/../.." && pwd)/node_modules/.bin/wrangler"
LEDGER="$STAGE/.uploaded"
touch "$LEDGER"
cd "$STAGE"
TODO="$(mktemp)"

type_of() {
  case "${1##*.}" in
    mp3) echo audio/mpeg ;; m4a) echo audio/mp4 ;; webp) echo image/webp ;;
    pdf) echo application/pdf ;; jpg|jpeg) echo image/jpeg ;; png) echo image/png ;;
    *) echo application/octet-stream ;;
  esac
}
export -f type_of
export BUCKET LEDGER WRANGLER

find "./$PREFIX" -type f ! -name '.*' | sed 's#^\./##; s#^/##' | sort | while read -r key; do
  sig="$key $(stat -f %z "$key") $(shasum "$key" | cut -c1-40)"
  grep -qxF "$sig" "$LEDGER" || echo "$key"
done > "$TODO"

echo "$(wc -l < "$TODO" | tr -d ' ') objects to upload"
tr '\n' '\0' < "$TODO" | xargs -0 -P 8 -n 1 bash -c '
  key="$1"
  if "$WRANGLER" r2 object put "$BUCKET/$key" --file "$key" --content-type "$(type_of "$key")" --remote >/dev/null 2>&1; then
    echo "$key $(stat -f %z "$key") $(shasum "$key" | cut -c1-40)" >> "$LEDGER"; echo "ok  $key"
  else
    echo "ERR $key"
  fi' _
rm -f "$TODO"
