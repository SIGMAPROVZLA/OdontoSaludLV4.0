<#
.SYNOPSIS
  Respaldo gratuito de Cloudflare D1 (odontosalud-db) e imágenes hacia Google Drive
  Cuenta destino: raimondpsuv@gmail.com -> OdontoSalud 2026 / Respaldos_OdontoSaludLV4.0
#>
param(
  [switch]$LocalOnly
)

$ErrorActionPreference = 'Stop'

$FolderD1       = '1GX4B6QG8NZ-a15HsTLsco8X5bVzvR7nr'
$FolderImagenes = '1WHHYkIksOoINtQyvuqcQYAqWXqqbthKt'
$FolderManifest = '1aLQ3oJtViVJXAYteeJaoc5F-_TqUe-av'

$Stamp = Get-Date -Format 'yyyy-MM-dd_HHmm'
$WorkDir = Join-Path $env:TEMP "odontosalud_backup_$Stamp"
$ImgDir  = Join-Path $WorkDir 'imagenes'
New-Item -ItemType Directory -Force -Path $ImgDir | Out-Null

$SqlFile = Join-Path $WorkDir "d1_odontosalud_$Stamp.sql"
Write-Host "Exportando Cloudflare D1 (odontosalud-db)..." -ForegroundColor Cyan
if ($LocalOnly) {
  npx wrangler d1 export odontosalud-db --local --output $SqlFile
} else {
  npx wrangler d1 export odontosalud-db --remote --output $SqlFile
}

$SqlInfo = Get-Item $SqlFile
$SqlHash = (Get-FileHash $SqlFile -Algorithm SHA256).Hash
$SqlText = Get-Content $SqlFile -Raw
$Tables  = ([regex]::Matches($SqlText, 'CREATE TABLE\s+(?:IF NOT EXISTS\s+)?"?([a-zA-Z0-9_]+)"?')).ForEach({ $_.Groups[1].Value }) | Select-Object -Unique

$ImgMatches = [regex]::Matches($SqlText, 'data:image/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)')
$ImgManifest = @()
$Idx = 0
foreach ($m in $ImgMatches) {
  $Idx++
  $Ext = if ($m.Groups[1].Value -eq 'jpeg') { 'jpg' } else { $m.Groups[1].Value }
  $Bytes = [Convert]::FromBase64String($m.Groups[2].Value)
  $FileName = "d1_img_${Idx}_$Stamp.$Ext"
  $OutFile = Join-Path $ImgDir $FileName
  [IO.File]::WriteAllBytes($OutFile, $Bytes)
  $ImgManifest += [ordered]@{
    file   = $FileName
    bytes  = $Bytes.Length
    sha256 = (Get-FileHash $OutFile -Algorithm SHA256).Hash
  }
}

$ManifestPath = Join-Path $WorkDir "manifest_$Stamp.json"
[ordered]@{
  fecha_utc            = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  origen               = if ($LocalOnly) { 'd1_local' } else { 'd1_remote_produccion' }
  base_datos_d1        = 'odontosalud-db'
  archivo_sql          = $SqlInfo.Name
  tamano_sql_bytes     = $SqlInfo.Length
  sha256_sql           = $SqlHash
  total_tablas         = $Tables.Count
  tablas_respaldadas   = $Tables
  total_imagenes       = $ImgManifest.Count
  imagenes             = $ImgManifest
} | ConvertTo-Json -Depth 5 | Set-Content -Path $ManifestPath -Encoding UTF8

Write-Host "Empaquetando y subiendo respaldo a Google Drive..." -ForegroundColor Green
gdrive mutate upload $SqlFile --parent $FolderD1
gdrive mutate upload $ManifestPath --parent $FolderManifest
if ($ImgManifest.Count -gt 0) {
  $ZipFile = Join-Path $WorkDir "imagenes_odontosalud_$Stamp.zip"
  Compress-Archive -Path "$ImgDir\*" -DestinationPath $ZipFile -Force
  gdrive mutate upload $ZipFile --parent $FolderImagenes
}

Write-Host "Respaldo completado: $($Tables.Count) tablas, $($ImgManifest.Count) imágenes." -ForegroundColor Green
