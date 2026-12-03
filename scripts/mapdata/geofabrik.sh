# Sourced by fetch.sh, by build.sh and by the tests of scripts/: which Geofabrik
# file to download, how to download it, and how to check a download again. It
# needs `die` from its caller, and for resolve_extract `geofabrik_path`
# (europe/belgium) and `extract` (a yymmdd, or empty for the newest).
#
# A connection that Geofabrik or its mirror refuses (curl exit 7: refused, or no
# route) ends the process with status 3, at once and on every request: only a
# fresh runner, with another address, helps against it. Every other failure
# ends it with status 1.
#
# Geofabrik keeps each region in a directory of its own
# (europe/belgium/belgium-latest.osm.pbf) and redirects the flat names it used
# to have (europe/belgium-latest.osm.pbf) there; a redirect may move either
# way. A redirect leads to one of three things only:
#   - the region's -latest file on download.geofabrik.de, in either layout;
#   - the region's dated file (-yymmdd) on download.geofabrik.de, in either
#     layout, whose .md5 next to it cannot change while the download runs;
#   - for its biggest extracts (Germany, Europe), the -latest file on one of
#     two mirrors, which serves no checksum.
# Geofabrik writes most of its redirects with the scheme http (a 301 to
# http://download.geofabrik.de/europe/monaco/monaco-latest.osm.pbf). The script
# never makes a request over http: a redirect that names one of these hosts and
# one of these forms with the scheme http is followed over https at the same
# host and path; the same form on any other host or path is refused, and if the
# address over https does not lead to the file, the run stops with a message
# that names what Geofabrik sent.

readonly geofabrik=https://download.geofabrik.de
readonly geofabrik_mirrors=(
  https://ftp.gwdg.de/pub/misc/openstreetmap/download.geofabrik.de
  https://ftp5.gwdg.de/pub/misc/openstreetmap/download.geofabrik.de
)
retry_delay=10

if command -v sha256sum >/dev/null 2>&1; then
  sha256_of() { sha256sum "$1" | awk '{ print $1 }'; }
else
  sha256_of() { shasum -a 256 "$1" | awk '{ print $1 }'; }
fi
if command -v md5sum >/dev/null 2>&1; then
  md5_of() { md5sum "$1" | awk '{ print $1 }'; }
else
  md5_of() { command md5 -q "$1"; }
fi
bytes_of() { wc -c <"$1" | tr -d ' '; }

# refused URL: the end of a process whose connection to URL was refused
refused() {
  printf 'error: no answer from %s: could not connect (curl exit 7)\n' "$1" >&2
  exit 3
}

# yymmdd of N days ago, in UTC (GNU date, then BSD date)
days_ago() {
  local then=$(($(date +%s) - $1 * 86400))
  date -u -d "@$then" +%y%m%d 2>/dev/null || date -u -r "$then" +%y%m%d
}

# head_request URL: "<status> <size> <location> <last-modified>" of a HEAD
# request (no redirect followed), "-" for what the answer lacks, the time as
# the server wrote it; curl's own exit status when curl fails
head_request() {
  local raw
  raw=$(curl --proto '=https' --tlsv1.2 -sS -I --max-redirs 0 --max-time 60 "$1") || return
  tr -d '\r' <<<"$raw" | awk '
    NR == 1 { status = $2 }
    tolower($1) == "content-length:" { size = $2 }
    tolower($1) == "location:" { location = $2 }
    tolower($1) == "last-modified:" { sub(/^[^:]*:[ \t]*/, ""); modified = $0 }
    END { printf "%s %s %s %s\n", (status == "" ? "000" : status), (size == "" ? "-" : size), (location == "" ? "-" : location), modified }'
}

# ask URL: sets code, size, location and modified, which the caller declares.
# A HEAD request is tried again up to three times, ten seconds apart (what the
# downloads do), after curl could not resolve the host (6), timed out (28) or
# lost the connection while receiving (56), and after a 5xx answer, each time
# with its reason on stderr; a refused connection (7) is refused at once, and
# every other failure (a certificate failure included) and every other answer,
# a 4xx included, ends the matter at once
ask() {
  local try=0 answer rc why
  while :; do
    if answer=$(head_request "$1"); then
      case $answer in
        5*) why="answered ${answer%% *}" ;;
        *)
          read -r code size location modified <<<"$answer"
          return
          ;;
      esac
    else
      rc=$?
      case $rc in
        6) why='the host could not be resolved' ;;
        7) refused "$1" ;;
        28) why='the request timed out' ;;
        56) why='the connection was lost' ;;
        *) die "no answer from $1: curl failed with exit status $rc" ;;
      esac
    fi
    ((try < 3)) || die "no answer from $1: $why, after three retries"
    try=$((try + 1))
    printf 'retry %d of 3 for %s in %s s: %s\n' "$try" "$1" "$retry_delay" "$why" >&2
    sleep "$retry_delay"
  done
}

# accept URL: what a redirect to URL is, "latest BASE", "dated BASE" (BASE is
# the layout: the file's address without -latest.osm.pbf or -yymmdd.osm.pbf)
# or "mirror"; false for anything else. URL is over https: the caller has
# taken the scheme of what Geofabrik sent over to https first
accept() {
  local base mirror
  for base in "${layouts[@]}"; do
    case $1 in
      "$base-latest.osm.pbf") echo "latest $base"; return ;;
      "$base-"[0-9][0-9][0-9][0-9][0-9][0-9].osm.pbf) echo "dated $base"; return ;;
    esac
  done
  for mirror in "${geofabrik_mirrors[@]}"; do
    if [ "$1" = "$mirror/${geofabrik_path##*/}-latest.osm.pbf" ]; then echo mirror; return; fi
  done
  return 1
}

# Sets pbf_url, the extract's dated file on Geofabrik's own server, whose .md5
# next to it cannot change while the download runs, or the -latest file when
# Geofabrik answers that itself; pbf_source, where its bytes come from;
# pbf_mirror, the mirror's URL when that is where; and geofabrik_base, the
# layout of pbf_url, which the region's .poly shares. Geofabrik is asked for
# the -latest file of the flat layout and followed by hand through at most
# three redirects, each of which must be one of the forms above, and the dated
# file it ends on is asked for once (HEAD) before anything downloads it. A
# mirror's file is checked against the .md5 of the dated file on Geofabrik with
# the same size and modification time (the mirror's copy of it): an extract
# carries the date of its data and appears early the next day.
resolve_extract() {
  local code size location modified base kind url sent='' redirects=0 mirror_url mirror_size mirror_modified day dated
  layouts=("$geofabrik/$geofabrik_path/${geofabrik_path##*/}" "$geofabrik/$geofabrik_path")
  pbf_mirror=''
  if [ -n "$extract" ]; then
    for base in "${layouts[@]}"; do
      ask "$base-$extract.osm.pbf"
      if [ "$code" = 200 ]; then
        geofabrik_base=$base
        pbf_url=$base-$extract.osm.pbf
        pbf_source=$pbf_url
        return
      fi
    done
    die "Geofabrik has no $geofabrik_path-$extract.osm.pbf, in either layout (last answer $code): it keeps the last few days and the first of every month"
  fi
  url=${layouts[1]}-latest.osm.pbf
  while :; do
    ask "$url"
    case $code in
      200)
        geofabrik_base=${url%-latest.osm.pbf}
        pbf_url=$url
        pbf_source=$url
        return
        ;;
      301 | 302 | 303 | 307 | 308) ;;
      *) die "Geofabrik answered $code for $url${sent:+, sent as $sent}" ;;
    esac
    redirects=$((redirects + 1))
    ((redirects <= 3)) || die "Geofabrik sent $url to $location, a fourth redirect"
    sent=''
    case $location in
      http://*)
        sent=$location
        location=https://${location#http://}
        ;;
    esac
    kind=$(accept "$location") ||
      die "Geofabrik sent $url to ${sent:-$location}, which is none of the forms this script downloads from"
    case $kind in
      latest*) url=$location ;;
      dated*)
        geofabrik_base=${kind#dated }
        pbf_url=$location
        ask "$pbf_url"
        [ "$code" = 200 ] || die "Geofabrik answered $code for $pbf_url${sent:+, sent as $sent}"
        pbf_source=$pbf_url
        return
        ;;
      *) break ;;
    esac
  done
  mirror_url=$location
  base=${url%-latest.osm.pbf}
  ask "$mirror_url"
  [ "$code" = 200 ] || die "the mirror answered $code for $mirror_url${sent:+, sent as $sent}"
  mirror_size=$size
  mirror_modified=$modified
  for day in 0 1 2 3; do
    dated=$base-$(days_ago "$day").osm.pbf
    ask "$dated"
    if [ "$code" = 200 ] && [ "$size" = "$mirror_size" ] && [ "$modified" = "$mirror_modified" ]; then
      geofabrik_base=$base
      pbf_url=$dated
      pbf_source=$mirror_url
      pbf_mirror=$mirror_url
      return
    fi
  done
  die "the mirror's $mirror_url ($mirror_size bytes, $mirror_modified) is none of Geofabrik's dated extracts of the last four days"
}

# get URL FILE: URL, which is one of Geofabrik's or its mirror's, into FILE:
# HTTPS only, no redirect followed, and curl's own bounded retry after a
# time-out or a 5xx. A connection lost during the download (curl 18, a partial
# file, or 56, a failure while receiving) is tried again up to three times, ten
# seconds apart, with its reason on stderr, continuing where the file stopped
# (`-C -`), or from the start when the server cannot continue (curl 33); what
# the bytes come to is for the checksum afterwards to judge. A refused
# connection (7) ends the process at once, never tried again in place, and
# anything else ends it with status 1. Not to be called in a condition (`if`,
# `||`), where a failure would not end the script
get() {
  local status lost=0 base options
  base=(--proto '=https' --tlsv1.2 -fsS --max-redirs 0 --retry 3 --retry-delay "$retry_delay")
  options=("${base[@]}")
  while :; do
    status=0
    curl "${options[@]}" -o "$2" "$1" || status=$?
    case $status in
      0) return ;;
      7) refused "$1" ;;
      18 | 33 | 56) ;;
      *) die "could not download $1: curl exit status $status" ;;
    esac
    ((lost < 3)) || die "could not download $1: curl exit status $status, after three retries"
    lost=$((lost + 1))
    printf 'retry %d of 3 for %s in %s s: curl exit status %s\n' "$lost" "$1" "$retry_delay" "$status" >&2
    sleep "$retry_delay"
    options=("${base[@]}")
    [ "$status" = 33 ] || options+=(-C -)
  done
}

# record DIR KEY: a field of DIR/extract.json (JSON is read with node, which the
# tests of scripts/ can count on)
record() {
  node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]] ?? ""' \
    "$1/extract.json" "$2" || die "$1/extract.json cannot be read"
}

# check_extract DIR: what fetch.sh recorded in DIR, checked against the bytes
# before anything reads them. Needs geofabrik_path. Sets pbf_url, pbf_mirror, pbf_md5 (Geofabrik's
# sum), pbf_file, pbf_sha256, pbf_bytes and poly_file; stops when the file named
# by the record is not there, or its MD5 or SHA-256, or the polygon's SHA-256,
# is not the recorded one
check_extract() {
  local name
  [ -f "$1/extract.json" ] || die "$1 holds no extract.json: fetch.sh has not run there"
  [ "$(record "$1" geofabrik)" = "$geofabrik_path" ] ||
    die "$1 holds the extract of $(record "$1" geofabrik), not of $geofabrik_path"
  pbf_url=$(record "$1" url)
  pbf_mirror=$(record "$1" mirror)
  pbf_md5=$(record "$1" md5)
  name=$(basename -- "$pbf_url")
  pbf_file=$1/$name
  poly_file=$1/region.poly
  [ -f "$pbf_file" ] || die "$1 holds no $name, the extract that its extract.json names"
  [ -f "$poly_file" ] || die "$1 holds no region.poly"
  [ "$(md5_of "$pbf_file")" = "$pbf_md5" ] || die "$pbf_file does not match Geofabrik's MD5 $pbf_md5"
  pbf_sha256=$(sha256_of "$pbf_file")
  [ "$pbf_sha256" = "$(record "$1" sha256)" ] || die "$pbf_file does not match the SHA-256 that fetch.sh recorded"
  [ "$(sha256_of "$poly_file")" = "$(record "$1" polySha256)" ] || die "$poly_file does not match the SHA-256 that fetch.sh recorded"
  pbf_bytes=$(bytes_of "$pbf_file")
}
