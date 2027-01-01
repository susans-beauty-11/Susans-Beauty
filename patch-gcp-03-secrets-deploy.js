#!/usr/bin/env node
/**
 * patch-gcp-03-secrets-deploy.js
 * Step 3 of Google Cloud Run Migration for Project:
 *   Project ID:     project-568d0f9f-7c89-4b65-99c
 *   Project Number: 18705569247
 *
 * Generates `sync-secrets-and-deploy.ps1` with automatic Windows `gcloud.cmd`
 * discovery (and `winget` fallback install), pure ASCII output, and a UTF-8 BOM
 * so Windows PowerShell 5.1 parses it cleanly.
 */

const fs = require('fs');
const path = require('path');

const rootDir = process.cwd();
const PROJECT_ID = 'project-568d0f9f-7c89-4b65-99c';
const PROJECT_NUMBER = '18705569247';
const REGION = 'us-central1';
const SERVICE_NAME = 'susans-beauty-consulting';

// Read keys (not values) from local .env if present to verify what will be synced
const envFile = path.join(rootDir, '.env');
let detectedKeys = [];
if (fs.existsSync(envFile)) {
  const raw = fs.readFileSync(envFile, 'utf8');
  detectedKeys = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => l.split('=')[0].trim())
    .filter((k) => k && k !== 'PORT' && k !== 'NODE_ENV');
}

const ps1Lines = [
  '# sync-secrets-and-deploy.ps1',
  '# Step 3: Locate/install gcloud, upload .env secrets to Secret Manager, and deploy to Cloud Run',
  '$ErrorActionPreference = "Stop"',
  '',
  '$PROJECT_ID = "' + PROJECT_ID + '"',
  '$PROJECT_NUMBER = "' + PROJECT_NUMBER + '"',
  '$REGION = "' + REGION + '"',
  '$SERVICE_NAME = "' + SERVICE_NAME + '"',
  '$ENV_PATH = Join-Path $PSScriptRoot ".env"',
  '',
  'function Resolve-GcloudCli {',
  '  $cmd = Get-Command gcloud.cmd -ErrorAction SilentlyContinue',
  '  if (-not $cmd) { $cmd = Get-Command gcloud -ErrorAction SilentlyContinue }',
  '  if ($cmd -and $cmd.Source) { return $cmd.Source }',
  '',
  '  $candidates = @(',
  '    "$env:ProgramFiles\\Google\\Cloud SDK\\google-cloud-sdk\\bin\\gcloud.cmd",',
  '    "${env:ProgramFiles(x86)}\\Google\\Cloud SDK\\google-cloud-sdk\\bin\\gcloud.cmd",',
  '    "$env:LocalAppData\\Google\\Cloud SDK\\google-cloud-sdk\\bin\\gcloud.cmd",',
  '    "$env:UserProfile\\AppData\\Local\\Google\\Cloud SDK\\google-cloud-sdk\\bin\\gcloud.cmd"',
  '  )',
  '  foreach ($p in $candidates) {',
  '    if ($p -and (Test-Path $p)) { return $p }',
  '  }',
  '  return $null',
  '}',
  '',
  '$GCLOUD = Resolve-GcloudCli',
  'if (-not $GCLOUD) {',
  '  Write-Host "Google Cloud CLI (gcloud) not found. Attempting install via winget..." -ForegroundColor Yellow',
  '  $winget = Get-Command winget -ErrorAction SilentlyContinue',
  '  if ($winget) {',
  '    winget install --id Google.CloudSDK --exact --accept-source-agreements --accept-package-agreements',
  '    $GCLOUD = Resolve-GcloudCli',
  '  }',
  '}',
  '',
  'if (-not $GCLOUD) {',
  '  Write-Host "ERROR: gcloud CLI is still not on PATH." -ForegroundColor Red',
  '  Write-Host "1. Install from https://cloud.google.com/sdk/docs/install (Windows installer)" -ForegroundColor Yellow',
  '  Write-Host "2. Close and reopen PowerShell, then run: gcloud auth login" -ForegroundColor Yellow',
  '  Write-Host "3. Re-run: powershell -ExecutionPolicy Bypass -File .\\sync-secrets-and-deploy.ps1" -ForegroundColor Yellow',
  '  exit 1',
  '}',
  '',
  'Write-Host "Using gcloud CLI: $GCLOUD" -ForegroundColor DarkGray',
  '',
  'if (-not (Test-Path $ENV_PATH)) {',
  '  Write-Error "Could not find .env file at $ENV_PATH. Make sure your .env file is in C:\\Users\\sueda\\Downloads\\beauty-app."',
  '  exit 1',
  '}',
  '',
  'Write-Host "1/4 Setting active GCP project to $PROJECT_ID..." -ForegroundColor Cyan',
  '& $GCLOUD config set project $PROJECT_ID',
  '',
  'Write-Host "2/4 Enabling Cloud Run, Cloud Build, Artifact Registry and Secret Manager APIs..." -ForegroundColor Cyan',
  '& $GCLOUD services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com',
  '',
  '$SERVICE_ACCOUNT = "$PROJECT_NUMBER-compute@developer.gserviceaccount.com"',
  'Write-Host "Granting Secret Manager access to $SERVICE_ACCOUNT..." -ForegroundColor Cyan',
  '& $GCLOUD projects add-iam-policy-binding $PROJECT_ID `',
  '  --member="serviceAccount:$SERVICE_ACCOUNT" `',
  '  --role="roles/secretmanager.secretAccessor" | Out-Null',
  '',
  'Write-Host "3/4 Syncing .env keys to Google Secret Manager..." -ForegroundColor Cyan',
  '$secretMappings = @()',
  '$lines = Get-Content -Path $ENV_PATH',
  '',
  'foreach ($rawLine in $lines) {',
  '  $line = $rawLine.Trim()',
  '  if ([string]::IsNullOrWhiteSpace($line) -or $line.StartsWith("#")) { continue }',
  '  $eqIdx = $line.IndexOf("=")',
  '  if ($eqIdx -lt 1) { continue }',
  '',
  '  $key = $line.Substring(0, $eqIdx).Trim()',
  '  $val = $line.Substring($eqIdx + 1).Trim()',
  '',
  '  # Skip Cloud Run reserved variables',
  '  if ($key -eq "PORT" -or $key -eq "NODE_ENV") { continue }',
  '',
  '  # Strip surrounding single or double quotes if present',
  '  if (($val.StartsWith(\'"\') -and $val.EndsWith(\'"\')) -or ($val.StartsWith("\'") -and $val.EndsWith("\'"))) {',
  '    if ($val.Length -ge 2) { $val = $val.Substring(1, $val.Length - 2) }',
  '  }',
  '',
  '  if ([string]::IsNullOrEmpty($val)) { continue }',
  '',
  '  # Create secret if it does not exist yet',
  '  $exists = $true',
  '  try {',
  '    & $GCLOUD secrets describe $key --project=$PROJECT_ID 2>$null | Out-Null',
  '  } catch {',
  '    $exists = $false',
  '  }',
  '  if (-not $exists) {',
  '    Write-Host "  + Creating secret: $key" -ForegroundColor DarkGray',
  '    & $GCLOUD secrets create $key --replication-policy="automatic" --project=$PROJECT_ID | Out-Null',
  '  }',
  '',
  '  # Pipe exact value into a new secret version via temp file (avoids trailing newline issues)',
  '  $tmpFile = [System.IO.Path]::GetTempFileName()',
  '  try {',
  '    [System.IO.File]::WriteAllText($tmpFile, $val, (New-Object System.Text.UTF8Encoding($false)))',
  '    & $GCLOUD secrets versions add $key --data-file="$tmpFile" --project=$PROJECT_ID | Out-Null',
  '  } finally {',
  '    if (Test-Path $tmpFile) { Remove-Item $tmpFile -Force }',
  '  }',
  '',
  '  $secretMappings += "$key=$key`:latest"',
  '  Write-Host "  [OK] Synced $key" -ForegroundColor Green',
  '}',
  '',
  'if ($secretMappings.Count -eq 0) {',
  '  Write-Error "No valid environment variables were found in .env."',
  '  exit 1',
  '}',
  '',
  '$secretsArg = $secretMappings -join ","',
  'Write-Host ""',
  'Write-Host "4/4 Building container and deploying $SERVICE_NAME to Cloud Run ($REGION)..." -ForegroundColor Green',
  '',
  '& $GCLOUD run deploy $SERVICE_NAME `',
  '  --source . `',
  '  --region $REGION `',
  '  --platform managed `',
  '  --allow-unauthenticated `',
  '  --port 8080 `',
  '  --memory 1Gi `',
  '  --cpu 1 `',
  '  --min-instances 1 `',
  '  --max-instances 5 `',
  '  --set-env-vars="NODE_ENV=production" `',
  '  --set-secrets="$secretsArg"',
  '',
  'Write-Host ""',
  'Write-Host "=================================================================" -ForegroundColor Yellow',
  'Write-Host "SUCCESS! Your app is now live on Google Cloud Run!" -ForegroundColor Green',
  'Write-Host "Copy the Service URL (*.run.app) printed above, test it in your" -ForegroundColor Yellow',
  'Write-Host "browser, and reply \'start step 4\' to connect susansbeautyconsulting.com!" -ForegroundColor Yellow',
  'Write-Host "=================================================================" -ForegroundColor Yellow',
  '',
];

const outPs1 = path.join(rootDir, 'sync-secrets-and-deploy.ps1');
// Prepend UTF-8 BOM (\uFEFF) so Windows PowerShell 5.1 always reads quotes cleanly
fs.writeFileSync(outPs1, '\uFEFF' + ps1Lines.join('\r\n'), 'utf8');

console.log('Created ASCII-safe sync-secrets-and-deploy.ps1 for Project ID: ' + PROJECT_ID);
if (detectedKeys.length > 0) {
  console.log('Detected ' + detectedKeys.length + ' .env keys ready to sync: ' + detectedKeys.join(', '));
} else {
  console.log('Note: Make sure your .env file is present in C:\\Users\\sueda\\Downloads\\beauty-app before running the script.');
}
console.log('');
console.log('SUCCESS: Step 3 script generated!');