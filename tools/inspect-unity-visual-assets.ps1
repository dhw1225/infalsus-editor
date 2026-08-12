param(
  [Parameter(Mandatory = $true)]
  [string]$Source,
  [Parameter(Mandatory = $true)]
  [string]$Output,
  [string]$UnityPyPath = "$env:TEMP\infalsus-unitypy",
  [string]$Pattern = "",
  [switch]$Export
)

$env:PYTHONPATH = (Resolve-Path -LiteralPath $UnityPyPath).Path
$arguments = @(
  (Join-Path $PSScriptRoot "inspect-unity-visual-assets.py"),
  $Source,
  $Output
)
if ($Export) {
  $arguments += "--export"
}
if ($Pattern) {
  $arguments += @("--pattern", $Pattern)
}

python @arguments
if ($LASTEXITCODE -ne 0) {
  throw "Unity visual-asset inspection failed with exit code $LASTEXITCODE"
}
