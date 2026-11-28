#!/usr/bin/env bash
# Fails when contracts/openapi/openapi.yaml has breaking changes (oasdiff level ERR)
# relative to the given git ref (default origin/main), unless the change declares itself
# incompatible by raising the major version of `info.version` (semver; reviewed like any
# contract change, ADR 022). The base contract is extracted with `git archive`, so relative
# $refs inside contracts/openapi resolve the same way on both sides. A missing base ref or
# base contract fails instead of silently passing.
set -euo pipefail

base_ref="${1:-origin/main}"
oasdiff="${OASDIFF:-oasdiff}"
contract_dir="contracts/openapi"
contract="$contract_dir/openapi.yaml"

repo_root="$(git rev-parse --show-toplevel)"
cd "$repo_root"

command -v "$oasdiff" >/dev/null 2>&1 || {
  echo "openapi-breaking: '$oasdiff' not found; install the pinned version (see docs/quality-engineering.md)" >&2
  exit 1
}
git rev-parse --verify --quiet "$base_ref^{commit}" >/dev/null || {
  echo "openapi-breaking: base ref '$base_ref' not found; fetch it first (git fetch origin main)" >&2
  exit 1
}
git cat-file -e "$base_ref:$contract" 2>/dev/null || {
  echo "openapi-breaking: $contract does not exist on '$base_ref'" >&2
  exit 1
}

scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
git archive "$base_ref" "$contract_dir" | tar -x -C "$scratch"

echo "Comparing $contract against $base_ref ($(git rev-parse --short "$base_ref"))"
"$oasdiff" changelog "$scratch/$contract" "$contract"
if "$oasdiff" breaking --fail-on ERR "$scratch/$contract" "$contract"; then
  echo "openapi-breaking: no breaking changes (level ERR) against $base_ref"
  exit 0
fi

base_major="$(python3 scripts/openapi_version.py "$scratch/$contract")"
head_major="$(python3 scripts/openapi_version.py "$contract")"
if [ "$head_major" -gt "$base_major" ]; then
  echo "openapi-breaking: breaking changes above are declared by the major version bump" \
    "$base_major -> $head_major of info.version; review them and the client migration explicitly."
  exit 0
fi
echo "openapi-breaking: breaking changes (level ERR) against $base_ref without a major version" \
  "bump of info.version ($base_major -> $head_major). Make the change compatible, or raise the" \
  "major version and describe the client migration in the PR." >&2
exit 1
