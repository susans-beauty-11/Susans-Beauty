#!/usr/bin/env node
/**
 * patch-gcp-04-domain-and-cutover.js
 * Step 4 of Google Cloud Run Migration for Project:
 *   Project ID:     project-568d0f9f-7c89-4b65-99c
 *   Project Number: 18705569247
 *
 * Generates `map-domain-and-cutover.ps1` (UTF-8 BOM, ASCII-safe for Windows
 * PowerShell 5.1) to:
 * 1. Locate `gcloud.cmd` automatically.
 * 2. Create Cloud Run domain mappings for `susansbeautyconsulting.com` and
 *    `www.susansbeautyconsulting.com` (with free Google-managed SSL).
 * 3. Display DNS records to verify/add at your registrar (IONOS) and a
 *    cutover checklist for Stripe, Google OAuth, CJ webhooks, and Render.
 */

const fs = require('fs');
const path = require('path');

const rootDir = process.cwd();
const PROJECT_ID = 'project-568d0f9f-7c89-4b65-99c';
const REGION = 'us-central1';
const SERVICE_NAME = 'susans-beauty-consulting';
const DOMAIN = 'susansbeautyconsulting.com';
const WWW_DOMAIN = 'www.susansbeautyconsulting.com';

const ps1Lines = [
  '# map-domain-and-cutover.ps1',
  '# Step 4: Map susansbeautyconsulting.com to Cloud Run and print cutover checklist',
  '$ErrorActionPreference = "Stop"',
  '',
  '$PROJECT_ID = "' + PROJECT_ID + '"',
  '$REGION = "' + REGION + '"',
  '$SERVICE_NAME = "' + SERVICE_NAME + '"',
  '$DOMAIN = "' + DOMAIN + '"',
  '$WWW_DOMAIN = "' + WWW_DOMAIN + '"',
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
  '  Write-Host "ERROR: gcloud CLI not found. Reopen PowerShell after installing or run gcloud auth login." -ForegroundColor Red',
  '  exit 1',
  '}',
  '',
  'Write-Host "1/4 Setting active project to $PROJECT_ID..." -ForegroundColor Cyan',
  '& $GCLOUD config set project $PROJECT_ID',
  '',
  'Write-Host "2/4 Fetching current Cloud Run Service URL..." -ForegroundColor Cyan',
  '$SERVICE_URL = (& $GCLOUD run services describe $SERVICE_NAME --region=$REGION --format="value(status.url)").Trim()',
  'Write-Host "Cloud Run URL: $SERVICE_URL" -ForegroundColor Green',
  '',
  'Write-Host "3/4 Creating domain mappings (if not already mapped)..." -ForegroundColor Cyan',
  'foreach ($d in @($DOMAIN, $WWW_DOMAIN)) {',
  '  try {',
  '    & $GCLOUD beta run domain-mappings describe --domain=$d --region=$REGION --project=$PROJECT_ID 2>$null | Out-Null',
  '    Write-Host "  [OK] Domain mapping already exists for $d" -ForegroundColor Green',
  '  } catch {',
  '    try {',
  '      & $GCLOUD beta run domain-mappings create --service=$SERVICE_NAME --domain=$d --region=$REGION --project=$PROJECT_ID | Out-Null',
  '      Write-Host "  [OK] Created domain mapping for $d" -ForegroundColor Green',
  '    } catch {',
  '      Write-Host "  [WARN] Domain mapping for $d may require Cloud Run Domain Mappings in your region or a Load Balancer." -ForegroundColor Yellow',
  '    }',
  '  }',
  '}',
  '',
  'Write-Host "4/4 Printing DNS records & cutover checklist..." -ForegroundColor Cyan',
  'try {',
  '  & $GCLOUD beta run domain-mappings describe --domain=$DOMAIN --region=$REGION --format="yaml(status.resourceRecords)"',
  '} catch {',
  '  Write-Host "  Check Google Cloud Console -> Cloud Run -> Manage Custom Domains for A/AAAA/CNAME records." -ForegroundColor Yellow',
  '}',
  '',
  'Write-Host ""',
  'Write-Host "=================================================================" -ForegroundColor Yellow',
  'Write-Host "POST-CUTOVER CHECKLIST (Update external dashboards to Cloud Run)" -ForegroundColor Green',
  'Write-Host "=================================================================" -ForegroundColor Yellow',
  '1. DNS (IONOS / Registrar): Point A/AAAA/CNAME records for susansbeautyconsulting.com and www to the records above.',
  '2. Health Check: Verify https://susansbeautyconsulting.com/api/health returns 200 OK.',
  '3. Stripe Webhooks: Point endpoint to https://susansbeautyconsulting.com/webhook/stripe (and /api/webhook).',
  '4. Google OAuth: Add https://susansbeautyconsulting.com/api/auth/google/callback to Authorized redirect URIs.',
  '5. CJ Dropshipping: Point order/tracking webhook to https://susansbeautyconsulting.com/webhook/cj.',
  '6. Render: Once live traffic & webhooks are verified on GCP, pause/suspend or delete the Render service.',
  '',
];

const outPs1 = path.join(rootDir, 'map-domain-and-cutover.ps1');
fs.writeFileSync(outPs1, '\uFEFF' + ps1Lines.join('\r\n'), 'utf8');

console.log('Created ASCII-safe map-domain-and-cutover.ps1 for ' + DOMAIN);
console.log('SUCCESS: Step 4 script generated!');
