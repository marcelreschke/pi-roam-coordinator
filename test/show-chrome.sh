#!/bin/bash
# The test driver's disposable profile and sign-in, in a visible, sandboxed Chrome window.
args=()
for arg in "$@"; do
  case "$arg" in
    --headless*|--no-sandbox|--no-zygote) ;;
    *) args+=("$arg") ;;
  esac
done
exec "${DEMO_CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}" --no-first-run --no-default-browser-check "${args[@]}"
