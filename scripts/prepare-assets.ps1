$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$assets = Join-Path $root "src/AVORERXMLDesktop/assets"
New-Item -ItemType Directory -Force -Path $assets | Out-Null
$iconUrl = "https://raw.githubusercontent.com/Avorer/AVORERXML/main/icons/icon-512.png"
$pngPath = Join-Path $assets "avorerxml.png"
$icoPath = Join-Path $assets "avorerxml.ico"
Invoke-WebRequest -Uri $iconUrl -OutFile $pngPath
$png = [System.IO.File]::ReadAllBytes($pngPath)
$stream = [System.IO.File]::Create($icoPath)
$writer = [System.IO.BinaryWriter]::new($stream)
try {
    $writer.Write([UInt16]0)
    $writer.Write([UInt16]1)
    $writer.Write([UInt16]1)
    $writer.Write([Byte]0)
    $writer.Write([Byte]0)
    $writer.Write([Byte]0)
    $writer.Write([Byte]0)
    $writer.Write([UInt16]1)
    $writer.Write([UInt16]32)
    $writer.Write([UInt32]$png.Length)
    $writer.Write([UInt32]22)
    $writer.Write($png)
}
finally {
    $writer.Dispose()
    $stream.Dispose()
}
Write-Host "Prepared app icon: $icoPath"
