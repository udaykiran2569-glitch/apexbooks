# Push the API to GitHub and deploy it to LeafCloud.
# Usage:  .\deploy.ps1 -RepoUrl https://github.com/<you>/apexbooks-api.git
param(
  [Parameter(Mandatory = $true)][string]$RepoUrl,
  [string]$App = 'apexbooks-api',
  [string]$Size = 'nano'
)

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

$remotes = git remote
if ($remotes -match '^origin$') { git remote set-url origin $RepoUrl } else { git remote add origin $RepoUrl }
git push -u origin main

# Link the repo so every push deploys, then build and deploy.
leaf github connect --name $App --branch main --yes
leaf launch --name $App --size $Size --port 8080 --health /healthz --yes

Write-Host ''
Write-Host 'Now set these on the app (dashboard -> app -> environment):' -ForegroundColor Cyan
Write-Host '  DATABASE_URL      ' (leaf db url apexbooks --show)
Write-Host '  APP_SECRET        ' (node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
Write-Host '  ALLOW_ORIGIN      https://apexbooks-finance.leafcloud.app'
Write-Host '  GOOGLE_CLIENT_ID  <your OAuth web client id>'
Write-Host ''
leaf app list --wide
