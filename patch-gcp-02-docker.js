#!/usr/bin/env node
/**
 * patch-gcp-02-docker.js
 * Step 2 of Google Cloud Run Migration for Project:
 *   Project ID:     project-568d0f9f-7c89-4b65-99c
 *   Project Number: 18705569247
 *
 * Creates:
 * 1. Dockerfile (multi-stage Node 20 Alpine build: compiles React client/build
 *    and bundles production Express backend listening on Cloud Run's PORT=8080)
 * 2. .dockerignore (excludes node_modules, .env, .git, and large local artifacts)
 * 3. deploy-gcp.ps1 (one-command PowerShell deployment script for Cloud Run)
 */

const fs = require('fs');
const path = require('path');

const rootDir = process.cwd();
const PROJECT_ID = 'project-568d0f9f-7c89-4b65-99c';
const REGION = 'us-central1'; // Iowa — closest GCP region to Salina, KS
const SERVICE_NAME = 'susans-beauty-consulting';

const hasClientDir = fs.existsSync(path.join(rootDir, 'client', 'package.json'));

// 1. Create production multi-stage Dockerfile
const dockerfileLines = hasClientDir
  ? [
      '# Stage 1: Build the React frontend in client/',
      'FROM node:20-alpine AS client-builder',
      'WORKDIR /app/client',
      'COPY client/package*.json ./',
      'RUN npm ci --legacy-peer-deps || npm install --legacy-peer-deps',
      'COPY client/ ./',
      'ENV GENERATE_SOURCEMAP=false',
      'RUN npm run build',
      '',
      '# Stage 2: Production Express server + compiled React static bundle',
      'FROM node:20-alpine AS runner',
      'WORKDIR /app',
      'ENV NODE_ENV=production',
      'ENV PORT=8080',
      'COPY package*.json ./',
      'RUN npm ci --omit=dev --legacy-peer-deps || npm install --omit=dev --legacy-peer-deps',
      'COPY . .',
      'COPY --from=client-builder /app/client/build ./client/build',
      'EXPOSE 8080',
      'CMD ["node", "server.js"]',
      '',
    ]
  : [
      'FROM node:20-alpine',
      'WORKDIR /app',
      'ENV NODE_ENV=production',
      'ENV PORT=8080',
      'COPY package*.json ./',
      'RUN npm ci --omit=dev --legacy-peer-deps || npm install --omit=dev --legacy-peer-deps',
      'COPY . .',
      'EXPOSE 8080',
      'CMD ["node", "server.js"]',
      '',
    ];

fs.writeFileSync(path.join(rootDir, 'Dockerfile'), dockerfileLines.join('\n'), 'utf8');
console.log('Created production Dockerfile (Region: ' + REGION + ', Port: 8080).');

// 2. Create .dockerignore so .env and local node_modules are never uploaded into the image
const dockerignoreLines = [
  'node_modules',
  'client/node_modules',
  'client/build',
  '.git',
  '.gitignore',
  '.env',
  '.env.*',
  '*.log',
  'npm-debug.log*',
  '.DS_Store',
  'Thumbs.db',
  'patch-*.js',
  'fix-*.js',
  '',
];

fs.writeFileSync(path.join(rootDir, '.dockerignore'), dockerignoreLines.join('\n'), 'utf8');
console.log('Created .dockerignore (protects .env secrets & speeds up Cloud Build).');

// 3. Create PowerShell deployment script customized for project-568d0f9f-7c89-4b65-99c
const deployPs1Lines = [
  '# deploy-gcp.ps1 — Build & Deploy Susan\'s Beauty Consulting to Google Cloud Run',
  '$ErrorActionPreference = "Stop"',
  '',
  '$PROJECT_ID = "' + PROJECT_ID + '"',
  '$REGION = "' + REGION + '"',
  '$SERVICE_NAME = "' + SERVICE_NAME + '"',
  '',
  'Write-Host "Setting active Google Cloud project to $PROJECT_ID..." -ForegroundColor Cyan',
  'gcloud config set project $PROJECT_ID',
  '',
  'Write-Host "Enabling Cloud Run, Cloud Build & Artifact Registry APIs..." -ForegroundColor Cyan',
  'gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com',
  '',
  'Write-Host "Deploying container to Cloud Run ($REGION)..." -ForegroundColor Green',
  'gcloud run deploy $SERVICE_NAME `',
  '  --source . `',
  '  --region $REGION `',
  '  --platform managed `',
  '  --allow-unauthenticated `',
  '  --port 8080 `',
  '  --memory 1Gi `',
  '  --cpu 1 `',
  '  --min-instances 1 `',
  '  --max-instances 5',
  '',
  'Write-Host "Deployment finished! Copy the Service URL printed above." -ForegroundColor Yellow',
  '',
];

fs.writeFileSync(path.join(rootDir, 'deploy-gcp.ps1'), deployPs1Lines.join('\n'), 'utf8');
console.log('Created deploy-gcp.ps1 for Project ID: ' + PROJECT_ID);
console.log('');
console.log('SUCCESS: Step 2 complete!');
console.log('Next: In MongoDB Atlas -> Network Access -> Add IP Address -> 0.0.0.0/0 (Allow Access from Anywhere), then say "start step 3"!');