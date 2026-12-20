#!/usr/bin/env bash
# Deploy (or update) the Lucid AI proxy Lambda with a public Function URL.
# Idempotent: safe to run again after editing aws/lambda/index.mjs.
#   PROVIDER=gemini|anthropic|bedrock  MODEL_ID=...  bash aws/deploy.sh
set -euo pipefail
cd "$(dirname "$0")"
source ./lib.sh

ROLE_NAME=lucid-proxy-role
PROVIDER="${PROVIDER:-gemini}"
case "$PROVIDER" in
  gemini) DEFAULT_MODEL=gemini-3.5-flash-lite ;;
  anthropic) DEFAULT_MODEL=claude-haiku-5-5 ;;
  bedrock) DEFAULT_MODEL=us.anthropic.claude-sonnet-5-5 ;;
  *) echo "Unknown PROVIDER $PROVIDER" >&2; exit 1 ;;
esac
MODEL_ID="${MODEL_ID:-$DEFAULT_MODEL}"

# 1. IAM role
if ! ROLE_ARN=$(aws iam get-role --role-name "$ROLE_NAME" --query Role.Arn --output text 2>/dev/null); then
  echo "Creating IAM role $ROLE_NAME"
  ROLE_ARN=$(aws iam create-role --role-name "$ROLE_NAME" --query Role.Arn --output text \
    --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}')
  NEW_ROLE=1
fi
aws iam attach-role-policy --role-name "$ROLE_NAME" \
  --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
aws iam put-role-policy --role-name "$ROLE_NAME" --policy-name lucid-bedrock-invoke \
  --policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["bedrock:InvokeModel","bedrock:InvokeModelWithResponseStream"],"Resource":"*"}]}'
if [[ -n "${NEW_ROLE:-}" ]]; then echo "Waiting 10s for IAM propagation"; sleep 10; fi
echo "Role: $ROLE_ARN"

# 2. Package
ZIP="$(mktemp -d)/lambda.zip"
(cd lambda && zip -q -r "$ZIP" index.mjs)

# 3. Function
if aws lambda get-function --function-name "$FUNCTION_NAME" >/dev/null 2>&1; then
  echo "Updating code of $FUNCTION_NAME"
  aws lambda update-function-code --function-name "$FUNCTION_NAME" --zip-file "fileb://$ZIP" --query LastUpdateStatus --output text >/dev/null
  aws lambda wait function-updated-v2 --function-name "$FUNCTION_NAME"
  aws lambda update-function-configuration --function-name "$FUNCTION_NAME" \
    --runtime nodejs20.x --timeout 60 --memory-size 512 --query LastUpdateStatus --output text >/dev/null
else
  echo "Creating $FUNCTION_NAME"
  for i in 1 2 3; do  # a brand-new role can take a few more seconds to be assumable
    aws lambda create-function --function-name "$FUNCTION_NAME" --runtime nodejs20.x \
      --handler index.handler --role "$ROLE_ARN" --zip-file "fileb://$ZIP" \
      --timeout 60 --memory-size 512 --architectures arm64 \
      --environment "Variables={PROVIDER=$PROVIDER,MODEL_ID=$MODEL_ID}" \
      --query FunctionArn --output text && break
    [[ $i == 3 ]] && exit 1; echo "Retrying in 10s"; sleep 10
  done
  aws lambda wait function-active-v2 --function-name "$FUNCTION_NAME"
fi

# 4. Environment (values merged; existing GEMINI_API_KEY / LUCID_TOKEN are kept)
TOKEN="$(get_env LUCID_TOKEN)"
if [[ -z "$TOKEN" ]]; then
  TOKEN="$(openssl rand -hex 16)"   # 32 characters
  NEW_TOKEN=1
fi
merge_env "PROVIDER=$PROVIDER" "MODEL_ID=$MODEL_ID" "LUCID_TOKEN=$TOKEN"

# 5. Public Function URL (auth is the x-lucid-token header, checked in code)
if ! URL=$(aws lambda get-function-url-config --function-name "$FUNCTION_NAME" --query FunctionUrl --output text 2>/dev/null); then
  URL=$(aws lambda create-function-url-config --function-name "$FUNCTION_NAME" --auth-type NONE --query FunctionUrl --output text)
fi
aws lambda add-permission --function-name "$FUNCTION_NAME" --statement-id FunctionURLAllowPublicAccess \
  --action lambda:InvokeFunctionUrl --principal '*' --function-url-auth-type NONE >/dev/null 2>&1 || true
# Newer accounts also need lambda:InvokeFunction granted for calls made via the URL.
aws lambda add-permission --function-name "$FUNCTION_NAME" --statement-id FunctionURLAllowInvokeViaUrl \
  --action lambda:InvokeFunction --principal '*' --invoked-via-function-url >/dev/null 2>&1 || true

# 6. Provider key
if [[ "$PROVIDER" == gemini && -z "$(get_env GEMINI_API_KEY)" ]]; then
  if [[ -t 0 ]]; then bash ./set-gemini-key.sh
  else echo "!! GEMINI_API_KEY is not set yet. Run in a terminal: bash aws/set-gemini-key.sh"; fi
fi

echo
echo "Function URL: $URL"
echo "Provider:     $PROVIDER ($MODEL_ID)"
if [[ -n "${NEW_TOKEN:-}" ]]; then
  echo "LUCID_TOKEN (shown once, paste into Lucid settings): $TOKEN"
else
  echo "LUCID_TOKEN unchanged (read it with: aws lambda get-function-configuration --function-name $FUNCTION_NAME --query Environment.Variables.LUCID_TOKEN --output text)"
fi
