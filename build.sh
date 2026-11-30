#!/bin/sh
# Build script for Coolify - sets build metadata from git and package.json

set -e

# Get version from package.json (without requiring Node)
APP_VERSION=$(grep '"version"' package.json | head -1 | sed 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/')

# Get git commit directly from .git metadata (works even when CI vars are not injected)
GIT_COMMIT=$(cat .git/HEAD 2>/dev/null | sed -n 's/^ref: //p' | xargs -I{} cat .git/{} 2>/dev/null || echo unknown)
# Fallback: detached HEAD (HEAD contains the SHA directly)
if [ "$GIT_COMMIT" = "unknown" ]; then
  GIT_COMMIT=$(grep -o '[0-9a-f]\{40\}' .git/HEAD 2>/dev/null || echo unknown)
fi

# Build ID defaults to git commit, can be overridden
BUILD_ID=${BUILD_ID:-${GIT_COMMIT}}

# Always generate a fresh ISO 8601 timestamp.
# Do not reuse Coolify's BUILD_TIMESTAMP - it may use a non-ISO format
# (e.g. "2026-Nov-30 14:48:09") which the app rejects at startup.
BUILD_TIMESTAMP=$(date -u +%Y-%m-%dT%H:%M:%SZ)

echo "Building with:"
echo "  APP_VERSION=$APP_VERSION"
echo "  GIT_COMMIT=$GIT_COMMIT"
echo "  BUILD_ID=$BUILD_ID"
echo "  BUILD_TIMESTAMP=$BUILD_TIMESTAMP"

# Pass explicitly via --build-arg (works regardless of Compose interpolation)
docker compose build \
  --build-arg APP_VERSION="$APP_VERSION" \
  --build-arg BUILD_ID="$BUILD_ID" \
  --build-arg GIT_COMMIT="$GIT_COMMIT" \
  --build-arg BUILD_TIMESTAMP="$BUILD_TIMESTAMP"