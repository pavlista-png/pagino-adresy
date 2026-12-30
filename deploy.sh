#!/usr/bin/env bash
# Nasazení na Cloud Run a měsíční automatická obnova adres. Spouštět v Google Cloud Shell.
#   export PROJECT=id-projektu
#   ./deploy.sh sandbox   – zkušební prostředí se stránkou /demo
#   ./deploy.sh prod      – ostrý provoz, volat smí jen pagino.cz
# Opakované spuštění nevadí, jen nasadí aktuální verzi kódu.
set -euo pipefail
cd "$(dirname "$0")"
PROJECT="${PROJECT:?Nastavte nejdřív: export PROJECT=id-projektu}"
REGION="${REGION:-europe-west1}"
case "${1:-}" in
  sandbox) NAME=adresy-sandbox; VARS='^@^SANDBOX=1@ALLOWED_ORIGINS=*'; MAX=1 ;;
  prod)    NAME=adresy; VARS='^@^ALLOWED_ORIGINS=https://pagino.cz,https://www.pagino.cz'; MAX=3 ;;
  *) echo "Použití: $0 sandbox|prod"; exit 1 ;;
esac
G="gcloud --quiet --project=$PROJECT"
REPO="$REGION-docker.pkg.dev/$PROJECT/adresy"
BUCKET="$PROJECT-adresy-zdroj"
SA="adresy-obnova@$PROJECT.iam.gserviceaccount.com"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

echo "1/5 Příprava projektu"
$G services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com cloudscheduler.googleapis.com storage.googleapis.com iam.googleapis.com
$G artifacts repositories describe adresy --location="$REGION" >/dev/null 2>&1 || {
  $G artifacts repositories create adresy --location="$REGION" --repository-format=docker
  echo '[{"name":"stare","action":{"type":"Delete"},"condition":{"olderThan":"100d"}},{"name":"nechat","action":{"type":"Keep"},"mostRecentVersions":{"keepCount":4}}]' > "$TMP/clean.json"
  $G artifacts repositories set-cleanup-policies adresy --location="$REGION" --policy="$TMP/clean.json" --no-dry-run
}
$G storage buckets describe "gs://$BUCKET" >/dev/null 2>&1 ||
  $G storage buckets create "gs://$BUCKET" --location="$REGION" --uniform-bucket-level-access --public-access-prevention
$G iam service-accounts describe "$SA" >/dev/null 2>&1 || {
  $G iam service-accounts create adresy-obnova --display-name="Adresy: měsíční obnova"
  sleep 10
}
for ROLE in run.developer cloudbuild.builds.editor logging.logWriter; do
  $G projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$SA" --role="roles/$ROLE" --condition=None >/dev/null
done
$G artifacts repositories add-iam-policy-binding adresy --location="$REGION" --member="serviceAccount:$SA" --role=roles/artifactregistry.writer >/dev/null
$G storage buckets add-iam-policy-binding "gs://$BUCKET" --member="serviceAccount:$SA" --role=roles/storage.objectViewer >/dev/null
# Obnova smí spouštět sestavení pod svým účtem a nasazovat službu pod účtem adresy-web.
$G iam service-accounts add-iam-policy-binding "$SA" --member="serviceAccount:$SA" --role=roles/iam.serviceAccountUser >/dev/null
$G iam service-accounts describe "adresy-web@$PROJECT.iam.gserviceaccount.com" >/dev/null 2>&1 || {
  $G iam service-accounts create adresy-web --display-name="Adresy: běh služby (bez oprávnění)"
  sleep 10
}
$G iam service-accounts add-iam-policy-binding "adresy-web@$PROJECT.iam.gserviceaccount.com" --member="serviceAccount:$SA" --role=roles/iam.serviceAccountUser >/dev/null

echo "2/5 Nahrání kódu"
tar -czf "$TMP/zdroj.tgz" package.json package-lock.json Dockerfile .dockerignore src public
$G storage cp "$TMP/zdroj.tgz" "gs://$BUCKET/zdroj.tgz"

# Stejný předpis používá první nasazení i měsíční obnova: stáhnout data, zkontrolovat, vyměnit verzi.
cat > "$TMP/build.json" <<JSON
{
  "source": { "storageSource": { "bucket": "$BUCKET", "object": "zdroj.tgz" } },
  "steps": [
    { "name": "gcr.io/cloud-builders/docker", "args": ["build", "--no-cache", "-t", "$REPO/adresy:\$BUILD_ID", "."] },
    { "name": "gcr.io/cloud-builders/docker", "args": ["push", "$REPO/adresy:\$BUILD_ID"] },
    { "name": "gcr.io/google.com/cloudsdktool/cloud-sdk:slim", "entrypoint": "bash", "args": ["-ec",
      "for s in adresy-sandbox adresy; do if gcloud run services list --region=$REGION --format='value(metadata.name)' | grep -qx \$\$s; then gcloud run services update \$\$s --region=$REGION --image=$REPO/adresy:\$BUILD_ID; fi; done"] }
  ],
  "timeout": "1800s",
  "serviceAccount": "projects/$PROJECT/serviceAccounts/$SA",
  "options": { "logging": "CLOUD_LOGGING_ONLY" }
}
JSON
api() { curl -fsS -H "Authorization: Bearer $($G auth print-access-token)" -H 'Content-Type: application/json' "$@"; }

echo "3/5 Stažení adres z ČÚZK a sestavení (několik minut)"
ID=$(api -X POST -d @"$TMP/build.json" "https://cloudbuild.googleapis.com/v1/projects/$PROJECT/builds" |
  python3 -c 'import json,sys; print(json.load(sys.stdin)["metadata"]["build"]["id"])')
while :; do
  S=$($G builds describe "$ID" --format='value(status)')
  case "$S" in
    SUCCESS) break ;;
    QUEUED|PENDING|WORKING) sleep 10 ;;
    *) echo "Sestavení skončilo stavem $S. Protokol: https://console.cloud.google.com/cloud-build/builds/$ID?project=$PROJECT"; exit 1 ;;
  esac
done

echo "4/5 Nasazení služby $NAME"
$G run deploy "$NAME" --region="$REGION" --image="$REPO/adresy:$ID" --allow-unauthenticated \
  --service-account="adresy-web@$PROJECT.iam.gserviceaccount.com" \
  --memory=1Gi --cpu=1 --cpu-boost --min-instances="${MIN:-0}" --max-instances="$MAX" --set-env-vars="$VARS"

echo "5/5 Měsíční obnova (3. a 10. den v měsíci ve 3:17)"
CMD=create; $G scheduler jobs describe adresy-obnova --location="$REGION" >/dev/null 2>&1 && CMD=update
H=--headers; [ $CMD = update ] && H=--update-headers
$G scheduler jobs $CMD http adresy-obnova --location="$REGION" --schedule="17 3 3,10 * *" --time-zone=Europe/Prague \
  --uri="https://cloudbuild.googleapis.com/v1/projects/$PROJECT/builds" --http-method=POST $H=Content-Type=application/json \
  --message-body-from-file="$TMP/build.json" --oauth-service-account-email="$SA" >/dev/null

URL=$($G run services describe "$NAME" --region="$REGION" --format='value(status.url)')
curl -fsS "$URL/health"; echo
[ "$1" = sandbox ] && URL="$URL/demo"
echo "Hotovo: $URL"
