# Draws the app icons (a simple dartboard) with .NET System.Drawing.
Add-Type -AssemblyName System.Drawing
$out = Join-Path $PSScriptRoot '..\icons'
New-Item -ItemType Directory -Force $out | Out-Null

function New-Icon([int]$size, [double]$boardScale, [string]$path) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.Clear([System.Drawing.Color]::FromArgb(15, 17, 21))
  $c = $size / 2
  $R = $size * $boardScale / 2
  $black = [System.Drawing.Color]::FromArgb(28, 30, 36)
  $cream = [System.Drawing.Color]::FromArgb(236, 226, 200)
  $red = [System.Drawing.Color]::FromArgb(229, 72, 77)
  $green = [System.Drawing.Color]::FromArgb(47, 191, 113)

  # rings from outside in: [radius fraction, colour A, colour B]  (A/B alternate per segment)
  $rings = @(
    @(1.00, $red, $green),    # double ring
    @(0.90, $black, $cream),  # outer single
    @(0.62, $red, $green),    # treble ring
    @(0.53, $black, $cream)   # inner single
  )
  foreach ($ring in $rings) {
    $r = $R * $ring[0]
    for ($i = 0; $i -lt 20; $i++) {
      $col = if ($i % 2 -eq 0) { $ring[1] } else { $ring[2] }
      $brush = New-Object System.Drawing.SolidBrush $col
      $g.FillPie($brush, [float]($c - $r), [float]($c - $r), [float](2 * $r), [float](2 * $r), [float](-99 + $i * 18), [float]18)
      $brush.Dispose()
    }
  }
  $gb = New-Object System.Drawing.SolidBrush $green
  $rb = New-Object System.Drawing.SolidBrush $red
  $r1 = $R * 0.16; $g.FillEllipse($gb, [float]($c - $r1), [float]($c - $r1), [float](2 * $r1), [float](2 * $r1))
  $r2 = $R * 0.07; $g.FillEllipse($rb, [float]($c - $r2), [float]($c - $r2), [float](2 * $r2), [float](2 * $r2))
  $g.Dispose()
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

New-Icon 192 0.86 (Join-Path $out 'icon-192.png')
New-Icon 512 0.86 (Join-Path $out 'icon-512.png')
New-Icon 512 0.62 (Join-Path $out 'maskable-512.png')   # smaller board for the safe zone
"Icons written to $out"
