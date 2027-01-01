# deploy-gcp.ps1 — Build & Deploy Susan's Beauty Consulting to Google Cloud Run
$ErrorActionPreference = "Stop"

$PROJECT_ID = "project-568d0f9f-7c89-4b65-99c"
$REGION = "us-central1"
$SERVICE_NAME = "susans-beauty-consulting"

Write-Host "Setting active Google Cloud project to $PROJECT_ID..." -ForegroundColor Cyan
gcloud config set project $PROJECT_ID

Write-Host "Enabling Cloud Run, Cloud Build & Artifact Registry APIs..." -ForegroundColor Cyan
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com

Write-Host "Deploying container to Cloud Run ($REGION)..." -ForegroundColor Green
gcloud run deploy $SERVICE_NAME `
  --source . `
  --region $REGION `
  --platform managed `
  --allow-unauthenticated `
  --port 8080 `
  --memory 1Gi `
  --cpu 1 `
  --min-instances 1 `
  --max-instances 5

Write-Host "Deployment finished! Copy the Service URL printed above." -ForegroundColor Yellow
