#!/usr/bin/env bash
# Store the Gemini API key on the Lambda only. The key is read without echo,
# never written to disk in the repo and never printed.
set -euo pipefail
cd "$(dirname "$0")"
source ./lib.sh
read -r -s -p "Gemini API key (input hidden): " GEMINI_API_KEY; echo
[[ -n "$GEMINI_API_KEY" ]] || { echo "No key entered" >&2; exit 1; }
export GEMINI_API_KEY
merge_env GEMINI_API_KEY   # value read from the environment, not argv
unset GEMINI_API_KEY
echo "✓ GEMINI_API_KEY set on $FUNCTION_NAME"
