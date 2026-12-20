# Lucid on AWS

Region: **us-east-1**. Resources:

| Resource | Name | Purpose |
|---|---|---|
| IAM role | `lucid-proxy-role` | Lambda execution: CloudWatch Logs (`AWSLambdaBasicExecutionRole`) + `bedrock:InvokeModel*` |
| Lambda | `lucid-ai-proxy` | Node 20, 512 MB, 60 s. Holds the model key, checks `x-lucid-token`, CORS for `chrome-extension://` only, 200 KB body limit |
| Function URL | auth `NONE` | Public HTTPS endpoint; access is controlled by the token header |
| CloudWatch log group | `/aws/lambda/lucid-ai-proxy` | One JSON line per request: task, inputChars, latencyMs, provider, model, status |
| S3 bucket | `lucid-demo-<account-id>` | Static website: `index.html` (demo article) and `lucid-extension.zip`; only those two objects are public |

## Deploy

```bash
bash aws/deploy.sh                 # idempotent; prints the Function URL, and the token the first time
bash aws/set-gemini-key.sh         # hidden prompt; key is stored only in the Lambda environment
npm run build && bash aws/deploy-site.sh
```

Switch the model without touching the extension:

```bash
PROVIDER=bedrock   bash aws/deploy.sh   # Claude via Bedrock Converse (us.anthropic.claude-sonnet-5-5)
PROVIDER=anthropic bash aws/deploy.sh   # Claude Haiku 5.5; then set ANTHROPIC_API_KEY on the function
PROVIDER=gemini    bash aws/deploy.sh   # default: gemini-3.5-flash-lite (gemini-2.5-flash is closed to new keys)
```

Bedrock needs Anthropic model access enabled for the account (Bedrock console → Model access). Ours is still pending, so the live function runs Gemini.

## Test

```bash
URL=$(aws lambda get-function-url-config --function-name lucid-ai-proxy --query FunctionUrl --output text)
TOKEN=$(aws lambda get-function-configuration --function-name lucid-ai-proxy --query Environment.Variables.LUCID_TOKEN --output text)
curl -s "$URL" -H "x-lucid-token: $TOKEN" -H 'Content-Type: application/json' \
  -d '{"task":"summary","system":"Summarise the text.","user":"Libraries will stay open until 9 pm on weekdays.","schema":{"type":"object","properties":{"tldr":{"type":"string"}},"required":["tldr"]},"max_tokens":300}'
aws logs tail /aws/lambda/lucid-ai-proxy --since 5m
```

Rotate the token: `aws lambda update-function-configuration` with a new `LUCID_TOKEN` (keep the other variables), then paste it into Lucid settings.

## Cleanup

```bash
export AWS_REGION=us-east-1
aws lambda delete-function-url-config --function-name lucid-ai-proxy
aws lambda delete-function --function-name lucid-ai-proxy
aws logs delete-log-group --log-group-name /aws/lambda/lucid-ai-proxy
aws iam detach-role-policy --role-name lucid-proxy-role --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
aws iam delete-role-policy --role-name lucid-proxy-role --policy-name lucid-bedrock-invoke
aws iam delete-role --role-name lucid-proxy-role
BUCKET=lucid-demo-$(aws sts get-caller-identity --query Account --output text)
aws s3 rb "s3://$BUCKET" --force
```
