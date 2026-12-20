# Shared helpers for the Lucid AWS scripts. Source, don't run.
export AWS_REGION="${AWS_REGION:-us-east-1}"
export AWS_DEFAULT_REGION="$AWS_REGION"
export AWS_PAGER=""
FUNCTION_NAME="${FUNCTION_NAME:-lucid-ai-proxy}"

# merge_env KEY=VALUE | NAME ... : (bare NAME reads $NAME from the environment)
# merge into the function's environment without
# printing any value (update-function-configuration replaces the whole map).
merge_env() {
  local tmp; tmp="$(umask 077; mktemp)"
  aws lambda get-function-configuration --function-name "$FUNCTION_NAME" \
    --query 'Environment.Variables' --output json > "$tmp.cur" 2>/dev/null || echo '{}' > "$tmp.cur"
  node -e '
    const fs = require("fs");
    const cur = JSON.parse(fs.readFileSync(process.argv[1], "utf8") || "null") || {};
    for (const kv of process.argv.slice(3)) {
      const i = kv.indexOf("=");
      if (i < 0) cur[kv] = process.env[kv] || ""; // bare NAME: value comes from the environment
      else cur[kv.slice(0, i)] = kv.slice(i + 1);
    }
    fs.writeFileSync(process.argv[2], JSON.stringify({ Variables: cur }));
  ' "$tmp.cur" "$tmp" "$@"
  aws lambda wait function-updated-v2 --function-name "$FUNCTION_NAME"
  aws lambda update-function-configuration --function-name "$FUNCTION_NAME" \
    --environment "file://$tmp" --query 'LastUpdateStatus' --output text >/dev/null
  rm -f "$tmp" "$tmp.cur"
  aws lambda wait function-updated-v2 --function-name "$FUNCTION_NAME"
}

# get_env NAME : print one env var of the function (empty if unset)
get_env() {
  aws lambda get-function-configuration --function-name "$FUNCTION_NAME" \
    --query "Environment.Variables.$1" --output text 2>/dev/null | grep -v '^None$' || true
}
