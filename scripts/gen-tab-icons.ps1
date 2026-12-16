Add-Type -AssemblyName System.Drawing

$size = 81
$scale = $size / 24
$outDir = Join-Path $PSScriptRoot '..\miniprogram\assets\tab'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

function New-Pen([string]$hex) {
  $color = [System.Drawing.ColorTranslator]::FromHtml($hex)
  $pen = New-Object System.Drawing.Pen $color, (1.5 * $scale)
  $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  return $pen
}

function Pt([double]$x, [double]$y) {
  return New-Object System.Drawing.PointF ([float]($x * $scale)), ([float]($y * $scale))
}

function Draw-Cook($pen) {
  $rim = @((Pt 4.5 11), (Pt 17 11))
  $g.DrawLine($pen, $rim[0], $rim[1])

  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $path.AddBezier((Pt 4.5 11), (Pt 5.5 18.6), (Pt 16 18.6), (Pt 17 11))
  $g.DrawPath($pen, $path)
  $path.Dispose()

  $g.DrawLine($pen, (Pt 17 11.2), (Pt 21.4 8.8))
}

function Draw-Tip($pen) {
  $g.DrawEllipse($pen, [float](7.5 * $scale), [float](4.2 * $scale), [float](9 * $scale), [float](9 * $scale))

  $g.DrawArc($pen, [float](9.2 * $scale), [float](6.4 * $scale), [float](2.6 * $scale), [float](4.2 * $scale), 180, 180)
  $g.DrawArc($pen, [float](12.2 * $scale), [float](6.4 * $scale), [float](2.6 * $scale), [float](4.2 * $scale), 180, 180)

  $g.DrawLine($pen, (Pt 9.4 15.6), (Pt 14.6 15.6))
  $g.DrawLine($pen, (Pt 10.4 18.2), (Pt 13.6 18.2))
}

function Draw-Mine($pen) {
  $g.DrawEllipse($pen, [float](8.9 * $scale), [float](4.6 * $scale), [float](6.2 * $scale), [float](6.2 * $scale))

  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $path.AddBezier((Pt 5 19.4), (Pt 5.6 14.2), (Pt 18.4 14.2), (Pt 19 19.4))
  $g.DrawPath($pen, $path)
  $path.Dispose()
}

$icons = @(
  @{ name = 'cook'; draw = 'Cook' },
  @{ name = 'tip'; draw = 'Tip' },
  @{ name = 'mine'; draw = 'Mine' }
)
$colors = @{ gray = '#8C857C'; clay = '#C4532E' }

foreach ($icon in $icons) {
  foreach ($tone in @('gray', 'clay')) {
    $bitmap = New-Object System.Drawing.Bitmap ($size, $size)
    $script:g = [System.Drawing.Graphics]::FromImage($bitmap)
    $script:g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $script:g.Clear([System.Drawing.Color]::Transparent)
    $pen = New-Pen $colors[$tone]
    & ("Draw-$($icon.draw)") $pen
    $pen.Dispose()
    $file = Join-Path $outDir ("{0}-{1}.png" -f $icon.name, $tone)
    $bitmap.Save($file, [System.Drawing.Imaging.ImageFormat]::Png)
    $script:g.Dispose()
    $bitmap.Dispose()
    Write-Output $file
  }
}
