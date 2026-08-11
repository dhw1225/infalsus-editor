$ErrorActionPreference = "Stop"
$repositoryRoot = Split-Path -Parent $PSScriptRoot
$bundleDirectory = Join-Path $repositoryRoot "src-tauri\target\x86_64-pc-windows-msvc\release\bundle\nsis"
$installers = @(Get-ChildItem -LiteralPath $bundleDirectory -File -Filter "*-setup.exe")
if ($installers.Count -ne 1) {
  throw "Expected exactly one NSIS setup.exe in $bundleDirectory, found $($installers.Count)."
}
$installer = $installers[0]
$digest = (Get-FileHash -LiteralPath $installer.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
$outputPath = "$($installer.FullName).sha256"
[System.IO.File]::WriteAllText($outputPath, "$digest  $($installer.Name)`n", [System.Text.UTF8Encoding]::new($false))
Write-Output $outputPath
