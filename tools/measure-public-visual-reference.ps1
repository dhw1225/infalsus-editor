param(
  [Parameter(Mandatory = $true)]
  [string]$ImagePath
)

Add-Type -AssemblyName System.Drawing

$bitmap = [System.Drawing.Bitmap]::new((Resolve-Path -LiteralPath $ImagePath).Path)
$regions = [ordered]@{
  background = @(0.43, 0.04, 0.49, 0.10)
  floorNear = @(0.62, 0.69, 0.70, 0.84)
  floorFar = @(0.51, 0.17, 0.56, 0.27)
  leftSideNear = @(0.13, 0.76, 0.22, 0.90)
  leftSideFar = @(0.39, 0.23, 0.43, 0.34)
  rightSideNear = @(0.80, 0.76, 0.89, 0.90)
  rightSideFar = @(0.61, 0.23, 0.67, 0.34)
  skySurface = @(0.34, 0.39, 0.47, 0.56)
  cyanEdge = @(0.49, 0.60, 0.57, 0.90)
  lavenderEdge = @(0.46, 0.24, 0.51, 0.58)
  roseEdge = @(0.70, 0.42, 0.84, 0.72)
}

function Get-Median([int[]]$Values) {
  if ($Values.Count -eq 0) { return 0 }
  $sorted = $Values | Sort-Object
  return $sorted[[Math]::Floor($sorted.Count / 2)]
}

try {
  $result = [ordered]@{}
  foreach ($entry in $regions.GetEnumerator()) {
    $rect = $entry.Value
    $left = [Math]::Floor($rect[0] * $bitmap.Width)
    $top = [Math]::Floor($rect[1] * $bitmap.Height)
    $right = [Math]::Ceiling($rect[2] * $bitmap.Width)
    $bottom = [Math]::Ceiling($rect[3] * $bitmap.Height)
    $samples = [System.Collections.Generic.List[object]]::new()
    for ($y = $top; $y -lt $bottom; $y += 2) {
      for ($x = $left; $x -lt $right; $x += 2) {
        $color = $bitmap.GetPixel($x, $y)
        $luma = 0.2126 * $color.R + 0.7152 * $color.G + 0.0722 * $color.B
        $maximum = [Math]::Max($color.R, [Math]::Max($color.G, $color.B))
        $minimum = [Math]::Min($color.R, [Math]::Min($color.G, $color.B))
        $chroma = if ($maximum -eq 0) { 0 } else { ($maximum - $minimum) / $maximum }
        $samples.Add([pscustomobject]@{ R = $color.R; G = $color.G; B = $color.B; Luma = $luma; Chroma = $chroma })
      }
    }
    $bright = $samples | Sort-Object Luma | Select-Object -Last ([Math]::Max(1, [Math]::Floor($samples.Count * 0.1)))
    $chromaticSamples = @($samples | Where-Object Chroma -ge 0.18)
    $chromaticBright = $chromaticSamples | Sort-Object Luma | Select-Object -Last ([Math]::Max(1, [Math]::Floor($chromaticSamples.Count * 0.1)))
    $median = @(
      Get-Median @($samples.R)
      Get-Median @($samples.G)
      Get-Median @($samples.B)
    )
    $emissive = @(
      Get-Median @($chromaticBright.R)
      Get-Median @($chromaticBright.G)
      Get-Median @($chromaticBright.B)
    )
    $result[$entry.Key] = [ordered]@{
      region = $rect
      median = ('#{0:x2}{1:x2}{2:x2}' -f $median[0], $median[1], $median[2])
      brightDecileMedian = ('#{0:x2}{1:x2}{2:x2}' -f (Get-Median @($bright.R)), (Get-Median @($bright.G)), (Get-Median @($bright.B)))
      chromaticEmissiveMedian = ('#{0:x2}{1:x2}{2:x2}' -f $emissive[0], $emissive[1], $emissive[2])
      sampleCount = $samples.Count
    }
  }
  $result | ConvertTo-Json -Depth 4
}
finally {
  $bitmap.Dispose()
}
