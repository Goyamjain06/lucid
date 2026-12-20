#!/usr/bin/env bash
# Host the demo article and a downloadable build of the extension on S3
# static website hosting. Idempotent. Run `npm run build` first.
set -euo pipefail
cd "$(dirname "$0")/.."
export AWS_REGION="${AWS_REGION:-us-east-1}" AWS_DEFAULT_REGION="${AWS_REGION:-us-east-1}" AWS_PAGER=""

ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
BUCKET="lucid-demo-$ACCOUNT"
[[ -f dist/manifest.json ]] || { echo "dist/ missing: run npm run build first" >&2; exit 1; }

if ! aws s3api head-bucket --bucket "$BUCKET" 2>/dev/null; then
  echo "Creating bucket $BUCKET"
  aws s3api create-bucket --bucket "$BUCKET" >/dev/null   # us-east-1 takes no LocationConstraint
fi

# Allow a bucket policy to grant public reads (ACLs stay blocked).
aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=false,RestrictPublicBuckets=false
aws s3api put-bucket-website --bucket "$BUCKET" \
  --website-configuration '{"IndexDocument":{"Suffix":"index.html"}}'
aws s3api put-bucket-policy --bucket "$BUCKET" --policy "{
  \"Version\": \"2012-10-17\",
  \"Statement\": [{
    \"Sid\": \"PublicReadDemoAndExtension\",
    \"Effect\": \"Allow\",
    \"Principal\": \"*\",
    \"Action\": \"s3:GetObject\",
    \"Resource\": [\"arn:aws:s3:::$BUCKET/index.html\", \"arn:aws:s3:::$BUCKET/lucid-extension.zip\"]
  }]
}"

ZIP="$(mktemp -d)/lucid-extension.zip"
(cd dist && zip -q -r "$ZIP" . -x '.DS_Store')
aws s3 cp demo/article.html "s3://$BUCKET/index.html" --content-type "text/html; charset=utf-8" --cache-control "max-age=300" --only-show-errors
aws s3 cp "$ZIP" "s3://$BUCKET/lucid-extension.zip" --content-type application/zip --cache-control "max-age=300" --only-show-errors

SITE="http://$BUCKET.s3-website-$AWS_REGION.amazonaws.com"
echo
echo "Demo page:         $SITE/"
echo "Extension zip:     $SITE/lucid-extension.zip ($(du -h "$ZIP" | cut -f1))"
