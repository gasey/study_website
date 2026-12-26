#!/usr/bin/env bash
# Upload Finna's signed release bundle to a Google Play testing track as a DRAFT
# (or completed release with STATUS=completed).
#
#   ./scripts/play-upload.sh "release notes text"        # alpha track, draft
#   STATUS=completed ./scripts/play-upload.sh "notes"    # roll out to alpha testers
#   TRACK=internal ./scripts/play-upload.sh "notes"
#
# Zero key files on disk: impersonates finna-play-publisher with short-lived
# gcloud tokens (requires: ~/google-cloud-sdk/bin/gcloud auth login as
# hruaitluangasailo20@gmail.com).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

NOTES="${1:?usage: $0 \"release notes\"}"
TRACK="${TRACK:-alpha}"
STATUS="${STATUS:-draft}"
PKG="in.hawayu.finna"
ACCT="hruaitluangasailo20@gmail.com"
SA="finna-play-publisher@finna-play-hawayu.iam.gserviceaccount.com"
AAB="${AAB:-web/android/app/build/outputs/bundle/release/app-release.aab}"
GCLOUD="${GCLOUD:-$HOME/google-cloud-sdk/bin/gcloud}"
API="https://androidpublisher.googleapis.com/androidpublisher/v3/applications/$PKG"
UPLOAD="https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/$PKG"

[ -f "$AAB" ] || { echo "no bundle at $AAB — build with ./gradlew bundleRelease first" >&2; exit 1; }
VERSION_NAME=$(sed -n 's/.*versionName "\([^"]*\)".*/\1/p' web/android/app/build.gradle | head -1)

TOKEN=$("$GCLOUD" auth print-access-token --impersonate-service-account="$SA" \
  --scopes=https://www.googleapis.com/auth/androidpublisher \
  --account="$ACCT" 2>/dev/null) || {
  echo "gcloud could not get a Play token — sign-in expired or IAM still propagating." >&2
  echo "Run:  $GCLOUD auth login   (as $ACCT), then retry." >&2
  exit 1
}
auth=(-H "Authorization: Bearer $TOKEN")
json() { python3 -c "import sys,json; d=json.load(sys.stdin); $1"; }

EDIT=$(curl -sf -X POST "${auth[@]}" "$API/edits" | json 'print(d["id"])')
cleanup() { [ -n "${EDIT:-}" ] && curl -s -X DELETE "${auth[@]}" "$API/edits/$EDIT" -o /dev/null; }
trap cleanup ERR

echo "==> uploading $(du -h "$AAB" | cut -f1) bundle (edit $EDIT)"
CODE=$(curl -sf -X POST "${auth[@]}" -H "Content-Type: application/octet-stream" \
  --data-binary @"$AAB" "$UPLOAD/edits/$EDIT/bundles?uploadType=media" \
  | json 'print(d["versionCode"])')
echo "    Play accepted versionCode $CODE"

echo "==> $TRACK track: release \"$CODE ($VERSION_NAME)\", status $STATUS"
CURRENT=$(curl -sf "${auth[@]}" "$API/edits/$EDIT/tracks/$TRACK")
BODY=$(CURRENT="$CURRENT" CODE="$CODE" NAME="$CODE ($VERSION_NAME)" NOTES="$NOTES" STATUS="$STATUS" TRACK="$TRACK" python3 -c '
import json, os
e = os.environ
keep = [r for r in json.loads(e["CURRENT"]).get("releases", []) if r.get("status") != "draft"]
if e["STATUS"] == "completed":
    keep = [r for r in keep if r.get("status") != "completed"]
new = {"name": e["NAME"], "versionCodes": [e["CODE"]], "status": e["STATUS"],
       "releaseNotes": [{"language": "en-US", "text": e["NOTES"]}]}
print(json.dumps({"track": e["TRACK"], "releases": keep + [new]}))')
curl -sf -X PUT "${auth[@]}" -H "Content-Type: application/json" -d "$BODY" \
  "$API/edits/$EDIT/tracks/$TRACK" >/dev/null

curl -sS -X POST "${auth[@]}" "$API/edits/$EDIT:commit" | json '
if "error" in d: print("COMMIT FAILED:", d["error"]["message"]); sys.exit(1)
print("==> committed edit", d["id"])'
trap - ERR
