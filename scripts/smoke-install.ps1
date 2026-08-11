$ErrorActionPreference = "Stop"

$repositoryRoot = Split-Path -Parent $PSScriptRoot
$bundleDirectory = Join-Path $repositoryRoot "src-tauri\target\x86_64-pc-windows-msvc\release\bundle\nsis"
$installers = @(Get-ChildItem -LiteralPath $bundleDirectory -File -Filter "*-setup.exe")
if ($installers.Count -ne 1) {
  throw "Expected exactly one NSIS setup.exe in $bundleDirectory, found $($installers.Count)."
}
$installer = $installers[0].FullName
$smokeRoot = Join-Path $repositoryRoot ".release-smoke"
$installDirectory = Join-Path $smokeRoot "install"
$userProjectDirectory = Join-Path $smokeRoot "user-project"
$userProjectMarker = Join-Path $userProjectDirectory "must-survive-uninstall.txt"
$roamingAppData = Join-Path ([Environment]::GetFolderPath("ApplicationData")) "studio.infalsus.chart"
$localAppData = Join-Path ([Environment]::GetFolderPath("LocalApplicationData")) "studio.infalsus.chart"
$roamingExisted = Test-Path -LiteralPath $roamingAppData
$localExisted = Test-Path -LiteralPath $localAppData
$markerName = ".install-smoke-$([Guid]::NewGuid().ToString("N"))"
$roamingMarker = Join-Path $roamingAppData $markerName
$localMarker = Join-Path $localAppData $markerName
$uninstallRegistryKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\In Falsus Chart Studio"
$productRegistryKey = "HKCU:\Software\studio.infalsus.chart\In Falsus Chart Studio"
$productRegistryKeyExisted = Test-Path -LiteralPath $productRegistryKey
$appProcess = $null

function Assert-RepositoryChild([string]$Path) {
  $fullPath = [System.IO.Path]::GetFullPath($Path)
  $rootPrefix = [System.IO.Path]::GetFullPath($repositoryRoot) + [System.IO.Path]::DirectorySeparatorChar
  if (-not $fullPath.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing to use a smoke-test path outside the repository: $fullPath"
  }
}

function Stop-SmokeApp {
  if ($null -eq $script:appProcess) { return }
  $script:appProcess.Refresh()
  if (-not $script:appProcess.HasExited) {
    [void]$script:appProcess.CloseMainWindow()
    Wait-Process -Id $script:appProcess.Id -Timeout 5 -ErrorAction SilentlyContinue
    $script:appProcess.Refresh()
    if (-not $script:appProcess.HasExited) {
      Stop-Process -Id $script:appProcess.Id -Force
      Wait-Process -Id $script:appProcess.Id -Timeout 5 -ErrorAction SilentlyContinue
    }
  }
  $script:appProcess = $null
}

Assert-RepositoryChild $smokeRoot
Assert-RepositoryChild $installDirectory
Assert-RepositoryChild $userProjectDirectory
if (-not (Test-Path -LiteralPath $installer -PathType Leaf)) {
  throw "NSIS installer not found: $installer"
}
if (Test-Path -LiteralPath $smokeRoot) {
  throw "Smoke-test directory already exists; inspect it before retrying: $smokeRoot"
}
if (Test-Path -LiteralPath $uninstallRegistryKey) {
  throw "An installed copy is already registered; the smoke test will not replace it."
}

New-Item -ItemType Directory -Path $userProjectDirectory | Out-Null
[System.IO.File]::WriteAllText($userProjectMarker, "user project sentinel", [System.Text.UTF8Encoding]::new($false))

try {
  $installResult = Start-Process -FilePath $installer -ArgumentList @("/S", "/D=$installDirectory") -Wait -PassThru
  if ($installResult.ExitCode -ne 0) { throw "NSIS install failed with exit code $($installResult.ExitCode)." }

  $application = Join-Path $installDirectory "infalsus-editor.exe"
  $uninstaller = Join-Path $installDirectory "uninstall.exe"
  if (-not (Test-Path -LiteralPath $application -PathType Leaf)) { throw "Installed application is missing." }
  if (-not (Test-Path -LiteralPath $uninstaller -PathType Leaf)) { throw "Installed uninstaller is missing." }
  $installedFiles = @(Get-ChildItem -LiteralPath $installDirectory -File)
  if ($installedFiles.Count -ne 2) { throw "Expected exactly the application and uninstaller, found $($installedFiles.Count) files." }

  $appProcess = Start-Process -FilePath $application -PassThru
  Start-Sleep -Seconds 5
  $appProcess.Refresh()
  if ($appProcess.HasExited) { throw "Installed application exited before the launch smoke check completed." }

  Stop-SmokeApp

  New-Item -ItemType Directory -Path $roamingAppData -Force | Out-Null
  New-Item -ItemType Directory -Path $localAppData -Force | Out-Null
  [System.IO.File]::WriteAllText($roamingMarker, "preserve roaming app data", [System.Text.UTF8Encoding]::new($false))
  [System.IO.File]::WriteAllText($localMarker, "preserve local app data", [System.Text.UTF8Encoding]::new($false))

  $overlayResult = Start-Process -FilePath $installer -ArgumentList @("/S", "/D=$installDirectory") -Wait -PassThru
  if ($overlayResult.ExitCode -ne 0) { throw "NSIS overlay install failed with exit code $($overlayResult.ExitCode)." }
  if (-not (Test-Path -LiteralPath $roamingMarker -PathType Leaf) -or -not (Test-Path -LiteralPath $localMarker -PathType Leaf)) {
    throw "Overlay installation removed application data."
  }

  $uninstallResult = Start-Process -FilePath $uninstaller -ArgumentList "/S" -Wait -PassThru
  if ($uninstallResult.ExitCode -ne 0) { throw "NSIS uninstall failed with exit code $($uninstallResult.ExitCode)." }
  Start-Sleep -Seconds 1
  if (-not (Test-Path -LiteralPath $userProjectMarker -PathType Leaf)) { throw "Uninstall touched the user-project sentinel." }
  if (-not (Test-Path -LiteralPath $roamingMarker -PathType Leaf) -or -not (Test-Path -LiteralPath $localMarker -PathType Leaf)) {
    throw "Default uninstall removed application data."
  }
  if (Test-Path -LiteralPath $uninstallRegistryKey) { throw "Uninstall registration remains after uninstall." }

  Write-Output "install smoke passed: fresh install, launch, overlay preservation, and safe uninstall"
} finally {
  Stop-SmokeApp
  $uninstaller = Join-Path $installDirectory "uninstall.exe"
  if (Test-Path -LiteralPath $uninstaller -PathType Leaf) {
    $cleanupUninstall = Start-Process -FilePath $uninstaller -ArgumentList "/S" -Wait -PassThru
    if ($cleanupUninstall.ExitCode -ne 0) { Write-Warning "Cleanup uninstaller exited with $($cleanupUninstall.ExitCode)." }
    Start-Sleep -Seconds 1
  }
  Remove-Item -LiteralPath $roamingMarker -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $localMarker -Force -ErrorAction SilentlyContinue
  if (-not $roamingExisted -and (Test-Path -LiteralPath $roamingAppData)) {
    Remove-Item -LiteralPath $roamingAppData -Recurse -Force
  }
  if (-not $localExisted -and (Test-Path -LiteralPath $localAppData)) {
    Remove-Item -LiteralPath $localAppData -Recurse -Force
  }
  if (-not $productRegistryKeyExisted -and (Test-Path -LiteralPath $productRegistryKey)) {
    $rememberedInstallDirectory = (Get-Item -LiteralPath $productRegistryKey).GetValue("")
    if ($rememberedInstallDirectory -eq $installDirectory) {
      Remove-Item -LiteralPath $productRegistryKey -Force
    } else {
      Write-Warning "Preserving an unexpected product registry key value: $rememberedInstallDirectory"
    }
  }
  $manufacturerRegistryKey = "HKCU:\Software\studio.infalsus.chart"
  if (Test-Path -LiteralPath $manufacturerRegistryKey) {
    $manufacturerKey = Get-Item -LiteralPath $manufacturerRegistryKey
    if ($manufacturerKey.SubKeyCount -eq 0 -and $manufacturerKey.ValueCount -eq 0) {
      Remove-Item -LiteralPath $manufacturerRegistryKey -Force
    }
  }
  if (Test-Path -LiteralPath $smokeRoot) {
    Remove-Item -LiteralPath $smokeRoot -Recurse -Force
  }
}
