param(
  [Parameter(Mandatory = $true)][string]$BeforeDirectory,
  [Parameter(Mandatory = $true)][string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
$repoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$destination = [IO.Path]::GetFullPath($OutputDirectory)
if ($destination -eq $repoRoot -or $destination.StartsWith($repoRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
  throw 'Comparison artifacts must be outside the repository.'
}
$before = (Resolve-Path -LiteralPath $BeforeDirectory).Path
$snapshots = Join-Path $repoRoot 'e2e/note-materials.spec.ts-snapshots'
New-Item -ItemType Directory -Path $destination -Force | Out-Null
$sections = @()
foreach ($renderer in @('webgl', 'canvas')) {
  foreach ($kind in @('taps', 'holds', 'flicks')) {
    $key = "$renderer-$kind"
    Copy-Item -LiteralPath (Join-Path $before "$key.png") -Destination (Join-Path $destination "$key-before.png") -Force
    Copy-Item -LiteralPath (Join-Path $snapshots "$key-chromium-win32.png") -Destination (Join-Path $destination "$key-after.png") -Force
    $sections += @"
<section data-renderer="$renderer"><h2>$renderer / $kind</h2><div class="pair"><figure><figcaption>修改前</figcaption><a href="$key-before.png"><img src="$key-before.png"></a></figure><figure><figcaption>修改后</figcaption><a href="$key-after.png"><img src="$key-after.png"></a></figure></div></section>
"@
  }
}
$html = @"
<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>音符外观前后对照</title>
<style>body{margin:28px;background:#101520;color:#e5eef8;font:15px/1.6 system-ui}main{max-width:1600px;margin:auto}h1{font-size:25px}h2{font-size:18px;margin-top:30px}.pair{display:grid;grid-template-columns:1fr 1fr;gap:20px}figure{margin:0}img{width:100%;display:block}figcaption{margin:8px 0;color:#a6b8ce}button{padding:8px 16px;background:#23354b;color:white;border:1px solid #58708e;border-radius:6px;cursor:pointer}section[hidden]{display:none}@media(max-width:800px){.pair{grid-template-columns:1fr}}</style>
<main><h1>Tap / Hold / Flick · 前后对照</h1><p>相同合成谱面、相同时间与视角。左为修改前，右为最终视觉基线。点击图片查看原始尺寸。</p><p>Flick 左黄右绿，扩大展开高度与端条；Tap 保留独立端帽；Hold 采用连续亮芯，并加入少量原创纹理。</p>
<button onclick="show('webgl')">WebGL</button> <button onclick="show('canvas')">Canvas</button>
$($sections -join [Environment]::NewLine)
</main><script>function show(renderer){document.querySelectorAll('section').forEach(s=>s.hidden=s.dataset.renderer!==renderer)}show('webgl')</script></html>
"@
[IO.File]::WriteAllText((Join-Path $destination 'index.html'), $html, [Text.UTF8Encoding]::new($false))
Write-Output (Join-Path $destination 'index.html')
