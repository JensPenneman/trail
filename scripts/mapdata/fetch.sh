#!/usr/bin/env bash
# Downloads the Geofabrik extract of one region for build.sh
# (docs/design/self-hosted-maps.md, §4.1): which file (geofabrik.sh), its bytes
# checked against the .md5 Geofabrik publishes for it, its polygon, and
# extract.json, what was fetched: the file's address, its mirror if it came from
# one, Geofabrik's MD5, the file's SHA-256 and size, and the polygon's SHA-256.
# build.sh checks all of it again before it reads a byte.
#
# .github/workflows/mapdata-region.yml runs it on a runner that Geofabrik does
# not refuse; it runs by hand too, on Linux or macOS with bash, curl, node and
# awk.
#
# Usage: scripts/mapdata/fetch.sh --to DIR [--extract DATE] <region>
#
#   <region>        a name of scripts/mapdata/regions.json
#   --to DIR        where the extract, region.poly and extract.json go
#   --extract DATE  Geofabrik's extract of that day (yymmdd, e.g. 261027)
#                   instead of the newest; Geofabrik keeps the last few days
#                   and the first of every month
#
# Exit status: 0 fetched and checked; 3 a connection to Geofabrik or to its
# mirror was refused (curl exit 7), which a fresh runner may remedy; 2 a region
# or --to is missing; 1 anything else (a checksum that does not match, a 4xx, a
# redirect of no accepted form, a certificate failure, a time-out, a lost
# connection or a 5xx after its retries, a full disk).
set -euo pipefail

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)
readonly here

say() { printf '==> %s\n' "$*"; }
die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}
usage() { sed -n '/^# Usage:/,/^# Exit status:/p' "$0" | sed '$d; s/^# \{0,1\}//'; }
value() { [ $# -ge 2 ] && [ -n "$2" ] || die "$1 needs a value"; }

region='' to='' extract='' name=''
while (($# > 0)); do
  case $1 in
    --to) value "$@"; to=$2; shift ;;
    --extract) value "$@"; extract=$2; shift ;;
    -h | --help) usage; exit 0 ;;
    -*) die "unknown option $1 (see --help)" ;;
    *)
      [ -z "$region" ] || die "one region at a time"
      region=$1
      ;;
  esac
  shift
done
[ -n "$region" ] && [ -n "$to" ] || { usage >&2; exit 2; }
case $region in
  *[!a-z0-9-]* | -*) die "a region is lowercase letters, digits and dashes: $region" ;;
esac
case $extract in
  '' | [0-9][0-9][0-9][0-9][0-9][0-9]) ;;
  *) die "--extract takes a day as yymmdd, e.g. 261027: $extract" ;;
esac
for tool in curl node awk; do
  command -v "$tool" >/dev/null 2>&1 || die "$tool is missing"
done

. "$here/geofabrik.sh"

geofabrik_path=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]]?.geofabrik ?? ""' \
  "$here/regions.json" "$region")
[ -n "$geofabrik_path" ] || die "$region is not a region of $here/regions.json"
mkdir -p "$to"
to=$(CDPATH='' cd -- "$to" && pwd -P)

# download_extract: the extract from pbf_source into $to, and its .md5 from
# Geofabrik into pbf_md5
download_extract() {
  local listed
  name=$(basename -- "$pbf_url")
  get "$pbf_source" "$to/$name"
  get "$pbf_url.md5" "$to/$name.md5"
  listed=$(<"$to/$name.md5")
  rm -f "$to/$name.md5"
  pbf_md5=$(awk 'NR == 1 { print $1 }' <<<"$listed")
  [ "$(awk 'NR == 1 { print $2 }' <<<"$listed")" = "$name" ] ||
    die "$pbf_url.md5 names another file: $listed"
}

say "$region ($geofabrik_path) into $to"
resolve_extract
download_extract
if [ "$(md5_of "$to/$name")" != "$pbf_md5" ]; then
  [ -n "$pbf_mirror" ] || die "$to/$name does not match $pbf_url.md5"
  # The mirror's -latest file changed to the next day's during the download:
  # once more, against that day's .md5.
  say "the mirror's file does not match $pbf_url.md5; once more"
  rm -f "$to/$name"
  resolve_extract
  download_extract
  [ "$(md5_of "$to/$name")" = "$pbf_md5" ] || die "$to/$name from the mirror does not match $pbf_url.md5"
fi
get "$geofabrik_base.poly" "$to/region.poly"

node -p 'const [geofabrik, url, mirror, md5, sha256, bytes, polySha256] = process.argv.slice(1);
  JSON.stringify({ geofabrik, url, mirror, md5, sha256, bytes: Number(bytes), polySha256 }, null, 2)' \
  "$geofabrik_path" "$pbf_url" "$pbf_mirror" "$pbf_md5" "$(sha256_of "$to/$name")" "$(bytes_of "$to/$name")" \
  "$(sha256_of "$to/region.poly")" >"$to/extract.json"
say "done: $to/$name"
