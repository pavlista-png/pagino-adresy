#!/usr/bin/env bash
# Nasazení na Cloud Run a měsíční automatická obnova adres. Spouštět v Google Cloud Shell.
#   export PROJECT=id-projektu
#   ./deploy.sh sandbox   – zkušební prostředí se stránkou /demo
#   ./deploy.sh prod      – ostrý provoz
# Obě služby jsou zamčené klíčem ze Secret Manageru.
# Opakované spuštění nevadí, jen nasadí aktuální verzi kódu.
set -euo pipefail
cd "$(dirname "$0")"
PROJECT="${PROJECT:?Nastavte nejdřív: export PROJECT=id-projektu}"
REGION="${REGION:-europe-west1}"
case "${1:-}" in
  sandbox) NAME=adresy-sandbox; VARS=SANDBOX=1; MAX=1; MIN=0 ;;
  prod)    NAME=adresy; VARS=SANDBOX=0; MAX=3
           case $(TZ=Europe/Prague date +%m) in 11|12) MIN=1 ;; *) MIN=0 ;; esac ;; # před Vánoci stále zapnuto
  *) echo "Použití: $0 sandbox|prod"; exit 1 ;;
esac
G="gcloud --quiet --project=$PROJECT"
REPO="$REGION-docker.pkg.dev/$PROJECT/adresy"
BUCKET="$PROJECT-adresy-zdroj"
SA="adresy-obnova@$PROJECT.iam.gserviceaccount.com"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

echo "1/5 Příprava projektu"
$G services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com cloudscheduler.googleapis.com storage.googleapis.com iam.googleapis.com secretmanager.googleapis.com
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
$G storage buckets add-iam-policy-binding "gs://$BUCKET" --member="serviceAccount:$SA" --role=roles/storage.objectUser >/dev/null
# Obnova smí spouštět sestavení pod svým účtem a nasazovat službu pod účtem adresy-web.
$G iam service-accounts add-iam-policy-binding "$SA" --member="serviceAccount:$SA" --role=roles/iam.serviceAccountUser >/dev/null
$G iam service-accounts describe "adresy-web@$PROJECT.iam.gserviceaccount.com" >/dev/null 2>&1 || {
  $G iam service-accounts create adresy-web --display-name="Adresy: běh služby (bez oprávnění)"
  sleep 10
}
$G iam service-accounts add-iam-policy-binding "adresy-web@$PROJECT.iam.gserviceaccount.com" --member="serviceAccount:$SA" --role=roles/iam.serviceAccountUser >/dev/null
KLIC="$NAME-klic"
$G secrets describe "$KLIC" >/dev/null 2>&1 ||
  openssl rand -hex 24 | tr -d '\n' | $G secrets create "$KLIC" --replication-policy=automatic --data-file=-
$G secrets add-iam-policy-binding "$KLIC" --member="serviceAccount:adresy-web@$PROJECT.iam.gserviceaccount.com" --role=roles/secretmanager.secretAccessor >/dev/null

echo "2/5 Nahrání kódu"
tar -czf "$TMP/zdroj.tgz" package.json package-lock.json Dockerfile .dockerignore cloudbuild.json src public
$G storage cp "$TMP/zdroj.tgz" "gs://$BUCKET/zdroj.tgz"

# Stejný předpis (cloudbuild.json) používá první nasazení i měsíční obnova.
python3 - "$PROJECT" "$REGION" "$BUCKET" > "$TMP/build.json" <<'PY'
import json, sys
project, region, bucket = sys.argv[1:]
b = json.load(open('cloudbuild.json'))
b['source'] = {'storageSource': {'bucket': bucket, 'object': 'zdroj.tgz'}}
b['substitutions']['_REGION'] = region
b['serviceAccount'] = b['serviceAccount'].replace('$PROJECT_ID', project)
print(json.dumps(b))
PY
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
  --memory=1Gi --cpu=1 --cpu-boost --min-instances="$MIN" --max-instances="$MAX" --set-env-vars="$VARS" --set-secrets="API_KEY=$KLIC:latest"

echo "5/5 Měsíční obnova (1., 3. a 10. den v měsíci ve 3:17)"
CMD=create; $G scheduler jobs describe adresy-obnova --location="$REGION" >/dev/null 2>&1 && CMD=update
H=--headers; [ $CMD = update ] && H=--update-headers
$G scheduler jobs $CMD http adresy-obnova --location="$REGION" --schedule="17 3 1,3,10 * *" --time-zone=Europe/Prague \
  --uri="https://cloudbuild.googleapis.com/v1/projects/$PROJECT/builds" --http-method=POST $H=Content-Type=application/json \
  --message-body-from-file="$TMP/build.json" --oauth-service-account-email="$SA" >/dev/null

URL=$($G run services describe "$NAME" --region="$REGION" --format='value(status.url)')
curl -fsS "$URL/health"; echo
if [ "$1" = sandbox ]; then
  echo "Hotovo. Odkaz i s klíčem vypíše:"
  echo "  echo \"$URL/demo#\$(gcloud secrets versions access latest --secret=$KLIC --project=$PROJECT)\""
else
  echo "Hotovo: $URL (klíč je v Secret Manageru, $KLIC)"
fi
