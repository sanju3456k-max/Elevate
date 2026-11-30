param(
  [Parameter(Mandatory = $true)]
  [string]$ProjectId
)

$WebRepo = Join-Path $PSScriptRoot "..\..\Remix-Remix-Remix-Remix-Remix-Remix-Math-Mock-Test-Practice-2026-10-20-0d7ca"
if (-not (Test-Path $WebRepo)) {
  Write-Error "Web repo not found at $WebRepo"
  exit 1
}

Push-Location $WebRepo
try {
  Write-Host "Deploying Firestore rules & indexes to Firebase project: $ProjectId" -ForegroundColor Cyan
  firebase deploy --only firestore:rules,firestore:indexes --project $ProjectId
} finally {
  Pop-Location
}
