#!/bin/sh
# npm uses /bin/sh on this Ubuntu job. Preserve its arguments and status.
# Only label failures of this repository's scripts, never print their arguments.
/bin/sh "$@" || {
  status=$?
  if [ -n "$GITHUB_WORKSPACE" ] && [ "$npm_package_json" = "$GITHUB_WORKSPACE/package.json" ]; then
    case "$npm_lifecycle_event" in
      ''|*[!a-z0-9:_-]*) ;;
      *) printf '::error file=package.json,title=Refresh check::npm run %s failed (exit %d)\n' "$npm_lifecycle_event" "$status" ;;
    esac
  fi
  exit "$status"
}
