Add-Type -AssemblyName System.Drawing

function New-Icon([int]$size, [string]$path, [bool]$maskable) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias

    $padFrac = 0.08
    if ($maskable) { $padFrac = 0.14 }
    $pad = [int]($size * $padFrac)
    $cardSize = $size - (2 * $pad)

    # Felt background (gradient, dark green -> lighter green)
    $rect = New-Object System.Drawing.Rectangle(0, 0, $size, $size)
    $grad = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        $rect, [System.Drawing.Color]::FromArgb(14, 110, 62),
        [System.Drawing.Color]::FromArgb(8, 77, 42), 135)
    $g.FillRectangle($grad, $rect)

    # White playing card with gold border
    $cardRect = New-Object System.Drawing.Rectangle($pad, $pad, $cardSize, $cardSize)
    $cardBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(253, 253, 248))
    $g.FillRectangle($cardBrush, $cardRect)
    $goldPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(245, 197, 66), [Math]::Max(2.0, $size / 64.0))
    $g.DrawRectangle($goldPen, $cardRect)

    # Red spade: point + two lobes + stem, centered on the card
    $cx = $size / 2.0
    $cy = $size / 2.0
    $red = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(192, 57, 43))
    $r = $size * 0.16
    $lobey = $cy + ($size * 0.06)
    $half = $r * 2

    $g.FillEllipse($red, ($cx - $r - ($size * 0.13)), ($lobey - $r), $half, $half)
    $g.FillEllipse($red, ($cx + ($size * 0.13) - $r), ($lobey - $r), $half, $half)

    $topY = $cy - ($size * 0.30)
    $baseY = $lobey + ($size * 0.04)
    $halfW = $size * 0.30
    $pts = New-Object 'System.Drawing.PointF[]' 3
    $pts[0] = New-Object System.Drawing.PointF($cx, $topY)
    $pts[1] = New-Object System.Drawing.PointF(($cx - $halfW), $baseY)
    $pts[2] = New-Object System.Drawing.PointF(($cx + $halfW), $baseY)
    $g.FillPolygon($red, $pts)

    $stemTopY = $lobey + ($size * 0.08)
    $stemBotY = $cy + ($size * 0.34)
    $stemHalf = $size * 0.05
    $stemHalfBot = $size * 0.10
    $stem = New-Object 'System.Drawing.PointF[]' 4
    $stem[0] = New-Object System.Drawing.PointF(($cx - $stemHalf), $stemTopY)
    $stem[1] = New-Object System.Drawing.PointF(($cx + $stemHalf), $stemTopY)
    $stem[2] = New-Object System.Drawing.PointF(($cx + $stemHalfBot), $stemBotY)
    $stem[3] = New-Object System.Drawing.PointF(($cx - $stemHalfBot), $stemBotY)
    $g.FillPolygon($red, $stem)

    $g.Dispose()
    $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Host "Wrote $path"
}

New-Item -ItemType Directory -Force -Path "icons" | Out-Null
New-Icon 192 "icons/icon-192.png"          $false
New-Icon 512 "icons/icon-512.png"          $false
New-Icon 512 "icons/icon-maskable-512.png" $true
New-Icon 180 "icons/apple-touch-icon.png"  $false
