#!/usr/bin/env bash
# Keeps a dated copy of one of the map build's public sources in the GHCR
# package of the map data (docs/design/self-hosted-maps.md §4.1), so that the
# build can take it from GitHub instead of from the source's host. It fetches
# the source from its host, checks it, pushes it as one layer without a tag,
# checks the pushed copy by its digest (the registry's manifest, then the blob
# pulled back anonymously, the way every reader does, and its SHA-256) and only
# then sets the tag <source>-<yyyymmdd> (the day of the file's Last-Modified),
# as its last command: a copy that fails a check keeps no tag, and the next run
# starts as if it had not been pushed. A tag is never moved: when the newest
# copy is of the file's day or later it says so and pushes nothing. It prints
# the tag and the SHA-256 to pin.
#
# .github/workflows/mapdata-sources.yml runs it by hand, after `oras login`
# (ORAS 1.3), with the token of that job.
#
# Usage: scripts/mapdata/pin-source.sh <water-polygons|natural-earth>
set -euo pipefail

readonly repository=ghcr.io/jenspenneman/trail-mapdata

say() { printf '==> %s\n' "$*" >&2; }
die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

# Each source: where it is, the members its zip must hold, its licence and, for
# a file that never changes, the SHA-256 it must have (build.sh pins the same)
source_name=${1:-}
case $source_name in
  water-polygons)
    url=https://osmdata.openstreetmap.de/download/water-polygons-split-3857.zip
    members='.shp .shx .dbf .prj' expected='' licence=ODbL-1.0
    attribution='© OpenStreetMap contributors (https://www.openstreetmap.org/copyright)'
    ;;
  natural-earth)
    url=https://naciscdn.org/naturalearth/packages/natural_earth_vector.sqlite.zip
    members='.sqlite' licence=LicenseRef-public-domain attribution='Natural Earth (public domain)'
    expected=375da61836d4779dffa8b87887bc4faa94dac77745ba0ee3914bd7cbedf40a02
    ;;
  *) die "usage: pin-source.sh <water-polygons|natural-earth>" ;;
esac
for tool in curl node oras sha256sum unzip; do
  command -v "$tool" >/dev/null 2>&1 || die "$tool is missing"
done
host=${url#https://}
host=${host%%/*}

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fetch=(curl --proto '=https' --proto-redir '=https' --tlsv1.2 --max-redirs 3 -fsSL --retry 3)

sha256_of() { sha256sum "$1" | awk '{ print $1 }'; }

# The last Last-Modified header of a response's headers, and its day as yyyymmdd,
# taken from the form of an HTTP date only (Thu, 03 Dec 2026 01:55:07 GMT)
modified() { tr -d '\r' | awk -F': ' 'tolower($1) == "last-modified" { value = $2 } END { print value }'; }
day_of() {
  awk '/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), (0[1-9]|[12][0-9]|3[01]) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [0-9][0-9][0-9][0-9] [0-9][0-9]:[0-9][0-9]:[0-9][0-9] GMT$/ {
    printf "%s%02d%s", $4, (index("JanFebMarAprMayJunJulAugSepOctNovDec", $3) + 2) / 3, $2 }' <<<"$1"
}
# layer_of REF: the digest and size of the one layer of a manifest; stops the run when the registry
# does not answer, when the answer is not JSON or when the manifest holds no one layer with a digest
layer_of() {
  local manifest status=0
  manifest=$(oras manifest fetch "$1") || die "ghcr.io did not answer (oras exit $?)"
  node -p 'let m; try { m = JSON.parse(require("fs").readFileSync(0, "utf8")); } catch { process.exit(2); }
    m?.layers?.length === 1 && m.layers[0]?.digest ? m.layers[0].digest + " " + m.layers[0].size : process.exit(1)' \
    <<<"$manifest" || status=$?
  case $status in
    0) ;;
    2) die "the manifest of $1 is not JSON" ;;
    *) die "the manifest of $1 does not hold one layer" ;;
  esac
}
# report TAG SHA-256 BYTES: what the build pins, to the log and, as code, to the job summary
report() {
  local line
  line=$(printf '%s sha256:%s %s bytes' "$1" "$2" "$3")
  printf '%s\n' "$line"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then printf '    %s\n\n' "$line" >>"$GITHUB_STEP_SUMMARY"; fi
}

date_form="of the form 'Thu, 03 Dec 2026 01:55:07 GMT'"
answer=$("${fetch[@]}" --max-time 60 -I "$url") || die "$host did not answer (curl exit $?)"
head_day=$(day_of "$(modified <<<"$answer")")
[ -n "$head_day" ] || die "$url sends no Last-Modified date $date_form"
tags=$(oras repo tags "$repository") || die "listing the tags of $repository failed (oras exit $?)"
newest=$(grep -E "^$source_name-[0-9]{8}\$" <<<"$tags" | sort | tail -n 1 || true)
if [ -n "$newest" ] && [ "${newest##*-}" -ge "$head_day" ]; then
  say "unchanged: $newest holds the file of $head_day"
  layer=$(layer_of "$repository:$newest")
  read -r digest bytes <<<"$layer"
  report "$newest" "${digest#sha256:}" "$bytes"
  exit 0
fi

file=$work/$(basename -- "$url")
"${fetch[@]}" -D "$work/headers" -o "$file" "$url" || die "$host did not answer (curl exit $?)"
served=$(modified <"$work/headers")
day=$(day_of "$served")
[ -n "$day" ] || die "$url sent no Last-Modified date with its file $date_form"
if [ -n "$newest" ] && [ "${newest##*-}" -ge "$day" ]; then
  die "$url served a file of $day, not newer than $newest: a pinned copy is never replaced"
fi

unzip -tq "$file" >/dev/null || die "$url is not a sound zip file"
names=$(unzip -Z1 "$file")
for member in $members; do
  grep -q "\\$member\$" <<<"$names" || die "the zip of $url holds no $member member"
done
sha256=$(sha256_of "$file")
bytes=$(wc -c <"$file" | tr -d ' ')
if [ -n "$expected" ] && [ "$sha256" != "$expected" ]; then
  die "$url does not match its pinned SHA-256"
fi

# Pushed without a tag: until the checks below have passed, no tag, no run and no
# retention reaches this version (a failed run leaves it in the package, untagged)
digest=$(cd "$work" && oras push "$repository" \
  --artifact-type application/vnd.trail.mapdata.source.v1 \
  --annotation "org.opencontainers.image.source=https://github.com/JensPenneman/trail" \
  --annotation "org.opencontainers.image.licenses=$licence" \
  --annotation "com.jenspenneman.trail.mapdata.last-modified=$served" \
  --annotation "com.jenspenneman.trail.mapdata.origin=$url" \
  --annotation "com.jenspenneman.trail.mapdata.attribution=$attribution" \
  --format go-template='{{.digest}}' \
  "$(basename -- "$file"):application/zip") || die "pushing the file of $url to $repository failed (oras exit $?)"
pushed=$(layer_of "$repository@$digest")
[ "$pushed" = "sha256:$sha256 $bytes" ] ||
  die "the registry's manifest $digest is not the file that was pushed"

# What anyone gets: the blob, without a login
path=${repository#ghcr.io/}
body=$("${fetch[@]}" --max-time 60 "https://ghcr.io/token?service=ghcr.io&scope=repository:$path:pull") ||
  die "ghcr.io did not answer (curl exit $?)"
token=$(node -p 'try { JSON.parse(require("fs").readFileSync(0, "utf8"))?.token ?? ""; } catch { process.exit(1); }' <<<"$body") ||
  die "the token answer of ghcr.io is not JSON"
[ -n "$token" ] || die "ghcr.io gave no anonymous pull token for $path"
"${fetch[@]}" -H "Authorization: Bearer $token" -o "$work/back" "https://ghcr.io/v2/$path/blobs/sha256:$sha256" ||
  die "ghcr.io did not answer (curl exit $?)"
[ "$(sha256_of "$work/back")" = "$sha256" ] || die "the blob pulled back from $repository@$digest is not the file that was pushed"

tag=$source_name-$day
oras tag "$repository@$digest" "$tag" || die "setting the tag $tag on $digest failed (oras exit $?)"
say "pushed $repository@$digest, pulled it back and tagged it $tag"
report "$tag" "$sha256" "$bytes"
