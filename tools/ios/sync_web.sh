#!/usr/bin/env bash
# Copies the current BlendeOS web app (docs/app) into the iOS bundle resources.
# Single source of truth: docs/app. Run before every iOS build.
set -euo pipefail
cd "$(dirname "$0")/../.."
rm -rf ios/App/Resources/web
mkdir -p ios/App/Resources/web
cp -R docs/app/. ios/App/Resources/web/
echo "web assets synced: $(ls ios/App/Resources/web | wc -l) files"
