#!/usr/bin/env bash
# Race-free publish of files to the current branch via the GitHub Contents API.
# Concurrent CI jobs all call this; each PUT is retried with a freshly fetched
# blob SHA, so last-writer-wins without non-fast-forward git races.
# NOTE: the request body is assembled via files/stdin pipes — NEVER argv.
# base64 of large screenshots exceeds the Linux 128KB per-argument limit
# (MAX_ARG_STRLEN → E2BIG), which silently broke `gh api -f content=…`.
# Usage: gh_publish.sh <file> [<file>...]
set -u

B64=$(mktemp)
PAYLOAD=$(mktemp)
trap 'rm -f "$B64" "$PAYLOAD"' EXIT

for f in "$@"; do
  f="${f#/}"            # Contents API rejects paths with a leading slash
  if [ ! -f "$f" ]; then
    echo "skip (missing): $f"
    continue
  fi
  ok=""
  for attempt in 1 2 3 4 5; do
    SHA=$(gh api "repos/$GITHUB_REPOSITORY/contents/$f?ref=$GITHUB_REF_NAME" --jq '.sha // empty' 2>/dev/null || true)
    base64 -w0 "$f" > "$B64"
    {
      printf '{"message":"CI artifact: %s [skip ci]","branch":"%s","content":"' "$f" "$GITHUB_REF_NAME"
      cat "$B64"
      if [ ${#SHA} -eq 40 ]; then printf '","sha":"%s"}' "$SHA"; else printf '"}'; fi
    } > "$PAYLOAD"
    if gh api -X PUT "repos/$GITHUB_REPOSITORY/contents/$f" --input "$PAYLOAD" >/dev/null 2>&1; then
      echo "published: $f"
      ok=1
      break
    fi
    sleep $((attempt * 3))
  done
  if [ -z "$ok" ]; then
    echo "::warning::could not publish $f after 5 attempts"
  fi
done
exit 0
