$ErrorActionPreference = "Stop"
$repositoryRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repositoryRoot
try {
  node scripts/check-release.mjs
  if ($LASTEXITCODE -ne 0) { throw "Release checks failed." }
  corepack pnpm tauri build --target x86_64-pc-windows-msvc --bundles nsis
  if ($LASTEXITCODE -ne 0) { throw "NSIS build failed." }
  pwsh -File scripts/hash-release.ps1
  if ($LASTEXITCODE -ne 0) { throw "Release hash generation failed." }
} finally {
  Pop-Location
}
