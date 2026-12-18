#!/usr/bin/env bash
# Race-free publish of files to the current branch via the GitHub Contents API.
# Concurrent CI jobs all call this; each PUT is retried with a freshly fetched
# blob SHA, so last-writer-wins without non-fast-forward git races.
# Usage: gh_publish.sh <file> [<file>...]
set -u

for f in "$@"; do
  if [ ! -f "$f" ]; then
    echo "skip (missing): $f"
    continue
  fi
  ok=""
  for attempt in 1 2 3 4 5; do
    SHA=$(gh api "repos/$GITHUB_REPOSITORY/contents/$f?ref=$GITHUB_REF_NAME" --jq '.sha // empty' 2>/dev/null || true)
    case "$SHA" in
      [0-9a-f]*) SHA_ARGS=(-f "sha=$SHA") ;;
      *)         SHA_ARGS=() ;;
    esac
    if gh api -X PUT "repos/$GITHUB_REPOSITORY/contents/$f" \
      -f "message=CI artifact: $f [skip ci]" \
      -f "content=$(base64 -w0 "$f")" \
      -f "branch=$GITHUB_REF_NAME" \
      "${SHA_ARGS[@]}" >/dev/null 2>&1; then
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
