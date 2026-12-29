#!/usr/bin/env bash
# Stop one explicitly selected static server from this checkout.
set -euo pipefail

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
exec node "$repo_root/tools/ports-free-win.mjs" "$@"
