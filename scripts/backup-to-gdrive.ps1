<#
.SYNOPSIS
  Respaldo cifrado (AES-256-CBC + HMAC-SHA256) de Cloudflare D1 (odontosalud-db) e imágenes hacia Google Drive.
  Requiere configuración en .backup.env (ignorado por Git) o variables de entorno:
    BACKUP_GDRIVE_FOLDER_D1
    BACKUP_GDRIVE_FOLDER_IMAGENES
    BACKUP_GDRIVE_FOLDER_MANIFEST
    BACKUP_ENCRYPTION_PASSPHRASE
#>
param(
  [switch]$LocalOnly,
  [string]$DecryptFile,
  [string]$OutputFile
)

$ErrorActionPreference = 'Stop'

# Cargar variables desde .backup.env en la raíz del proyecto (si existe)
$RepoRoot = Split-Path -Parent $PSScriptRoot
$EnvFile = Join-Path $RepoRoot '.backup.env'
if (Test-Path $EnvFile) {
  Get-Content $EnvFile | ForEach-Object {
    $line = $_.Trim()
    if ($line -and -not $line.StartsWith('#') -and $line.Contains('=')) {
      $idx = $line.IndexOf('=')
      $k = $line.Substring(0, $idx).Trim()
      $v = $line.Substring($idx + 1).Trim().Trim('"').Trim("'")
      if ($k -and -not [Environment]::GetEnvironmentVariable($k)) {
        [Environment]::SetEnvironmentVariable($k, $v, 'Process')
      }
    }
  }
}

function Protect-FileAes256 {
  param(
    [Parameter(Mandatory)] [string]$InputPath,
    [Parameter(Mandatory)] [string]$OutputPath,
    [Parameter(Mandatory)] [string]$Passphrase
  )
  $magic = [Text.Encoding]::ASCII.GetBytes('OSLV4ENC')
  $salt = New-Object byte[] 16
  $iv   = New-Object byte[] 16
  $rng  = [Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($salt)
  $rng.GetBytes($iv)
  $rng.Dispose()

  $kdf = New-Object Security.Cryptography.Rfc2898DeriveBytes(
    $Passphrase, $salt, 100000, [Security.Cryptography.HashAlgorithmName]::SHA256
  )
  $encKey = $kdf.GetBytes(32)
  $macKey = $kdf.GetBytes(32)
  $kdf.Dispose()

  $plainBytes = [IO.File]::ReadAllBytes($InputPath)
  $aes = [Security.Cryptography.Aes]::Create()
  $aes.KeySize = 256
  $aes.Mode = [Security.Cryptography.CipherMode]::CBC
  $aes.Padding = [Security.Cryptography.PaddingMode]::PKCS7
  $aes.Key = $encKey
  $aes.IV  = $iv
  $encryptor = $aes.CreateEncryptor()
  $cipherBytes = $encryptor.TransformFinalBlock($plainBytes, 0, $plainBytes.Length)
  $encryptor.Dispose()
  $aes.Dispose()

  # Formato: MAGIC(8) || SALT(16) || IV(16) || CIPHERTEXT || HMAC-SHA256(32)
  $headerAndCipher = New-Object byte[] ($magic.Length + $salt.Length + $iv.Length + $cipherBytes.Length)
  [Buffer]::BlockCopy($magic, 0, $headerAndCipher, 0, $magic.Length)
  [Buffer]::BlockCopy($salt, 0, $headerAndCipher, 8, 16)
  [Buffer]::BlockCopy($iv, 0, $headerAndCipher, 24, 16)
  [Buffer]::BlockCopy($cipherBytes, 0, $headerAndCipher, 40, $cipherBytes.Length)

  $hmac = New-Object Security.Cryptography.HMACSHA256(,$macKey)
  $tag = $hmac.ComputeHash($headerAndCipher)
  $hmac.Dispose()

  $outStream = [IO.File]::Create($OutputPath)
  try {
    $outStream.Write($headerAndCipher, 0, $headerAndCipher.Length)
    $outStream.Write($tag, 0, $tag.Length)
  } finally {
    $outStream.Dispose()
  }
}

function Unprotect-FileAes256 {
  param(
    [Parameter(Mandatory)] [string]$InputPath,
    [Parameter(Mandatory)] [string]$OutputPath,
    [Parameter(Mandatory)] [string]$Passphrase
  )
  $all = [IO.File]::ReadAllBytes($InputPath)
  if ($all.Length -lt 73) { throw 'Archivo cifrado inválido o truncado.' }
  $magicStr = [Text.Encoding]::ASCII.GetString($all, 0, 8)
  if ($magicStr -ne 'OSLV4ENC') { throw 'Cabecera de archivo cifrado no reconocida.' }

  $salt = New-Object byte[] 16
  $iv   = New-Object byte[] 16
  $tag  = New-Object byte[] 32
  $payloadLen = $all.Length - 32
  $cipherLen  = $payloadLen - 40
  $headerAndCipher = New-Object byte[] $payloadLen
  $cipherBytes = New-Object byte[] $cipherLen

  [Buffer]::BlockCopy($all, 8, $salt, 0, 16)
  [Buffer]::BlockCopy($all, 24, $iv, 0, 16)
  [Buffer]::BlockCopy($all, 0, $headerAndCipher, 0, $payloadLen)
  [Buffer]::BlockCopy($all, 40, $cipherBytes, 0, $cipherLen)
  [Buffer]::BlockCopy($all, $payloadLen, $tag, 0, 32)

  $kdf = New-Object Security.Cryptography.Rfc2898DeriveBytes(
    $Passphrase, $salt, 100000, [Security.Cryptography.HashAlgorithmName]::SHA256
  )
  $encKey = $kdf.GetBytes(32)
  $macKey = $kdf.GetBytes(32)
  $kdf.Dispose()

  $hmac = New-Object Security.Cryptography.HMACSHA256(,$macKey)
  $expectedTag = $hmac.ComputeHash($headerAndCipher)
  $hmac.Dispose()

  $diff = 0
  for ($i = 0; $i -lt 32; $i++) { $diff = $diff -bor ($tag[$i] -bxor $expectedTag[$i]) }
  if ($diff -ne 0) { throw 'Integridad HMAC inválida o frase de cifrado incorrecta.' }

  $aes = [Security.Cryptography.Aes]::Create()
  $aes.KeySize = 256
  $aes.Mode = [Security.Cryptography.CipherMode]::CBC
  $aes.Padding = [Security.Cryptography.PaddingMode]::PKCS7
  $aes.Key = $encKey
  $aes.IV  = $iv
  $decryptor = $aes.CreateDecryptor()
  $plainBytes = $decryptor.TransformFinalBlock($cipherBytes, 0, $cipherBytes.Length)
  $decryptor.Dispose()
  $aes.Dispose()

  [IO.File]::WriteAllBytes($OutputPath, $plainBytes)
}

$Passphrase = $env:BACKUP_ENCRYPTION_PASSPHRASE
if (-not $Passphrase -or $Passphrase.Length -lt 16) {
  throw 'Falta BACKUP_ENCRYPTION_PASSPHRASE (>= 16 caracteres) en .backup.env o variables de entorno.'
}

if ($DecryptFile) {
  if (-not $OutputFile) { throw 'Especifica -OutputFile para descifrar.' }
  Unprotect-FileAes256 -InputPath $DecryptFile -OutputPath $OutputFile -Passphrase $Passphrase
  Write-Host "Archivo descifrado correctamente en: $OutputFile" -ForegroundColor Green
  exit 0
}

$FolderD1       = $env:BACKUP_GDRIVE_FOLDER_D1
$FolderImagenes = $env:BACKUP_GDRIVE_FOLDER_IMAGENES
$FolderManifest = $env:BACKUP_GDRIVE_FOLDER_MANIFEST
if (-not $FolderD1 -or -not $FolderImagenes -or -not $FolderManifest) {
  throw 'Faltan IDs de carpeta Google Drive en .backup.env (BACKUP_GDRIVE_FOLDER_D1/IMAGENES/MANIFEST).'
}

$Stamp = Get-Date -Format 'yyyy-MM-dd_HHmm'
$WorkDir = Join-Path $env:TEMP "odontosalud_backup_$Stamp"
$ImgDir  = Join-Path $WorkDir 'imagenes'
New-Item -ItemType Directory -Force -Path $ImgDir | Out-Null

try {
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

  $SqlEncFile = "$SqlFile.enc"
  Protect-FileAes256 -InputPath $SqlFile -OutputPath $SqlEncFile -Passphrase $Passphrase
  $SqlEncHash = (Get-FileHash $SqlEncFile -Algorithm SHA256).Hash

  $ZipEncFile = $null
  $ZipEncHash = $null
  if ($ImgManifest.Count -gt 0) {
    $ZipFile = Join-Path $WorkDir "imagenes_odontosalud_$Stamp.zip"
    Compress-Archive -Path "$ImgDir\*" -DestinationPath $ZipFile -Force
    $ZipEncFile = "$ZipFile.enc"
    Protect-FileAes256 -InputPath $ZipFile -OutputPath $ZipEncFile -Passphrase $Passphrase
    $ZipEncHash = (Get-FileHash $ZipEncFile -Algorithm SHA256).Hash
  }

  $ManifestPath = Join-Path $WorkDir "manifest_$Stamp.json"
  [ordered]@{
    fecha_utc             = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    origen                = if ($LocalOnly) { 'd1_local' } else { 'd1_remote_produccion' }
    base_datos_d1         = 'odontosalud-db'
    cifrado               = 'AES-256-CBC+HMAC-SHA256-PBKDF2-100K'
    archivo_sql_cifrado   = (Split-Path -Leaf $SqlEncFile)
    tamano_sql_bytes      = $SqlInfo.Length
    sha256_sql_plano      = $SqlHash
    sha256_sql_cifrado    = $SqlEncHash
    sha256_zip_cifrado    = $ZipEncHash
    total_tablas          = $Tables.Count
    tablas_respaldadas    = $Tables
    total_imagenes        = $ImgManifest.Count
  } | ConvertTo-Json -Depth 5 | Set-Content -Path $ManifestPath -Encoding UTF8

  Write-Host "Subiendo respaldo cifrado E2EE a Google Drive..." -ForegroundColor Green
  gdrive mutate upload $SqlEncFile --parent $FolderD1
  gdrive mutate upload $ManifestPath --parent $FolderManifest
  if ($ZipEncFile) {
    gdrive mutate upload $ZipEncFile --parent $FolderImagenes
  }

  Write-Host "Respaldo cifrado completado: $($Tables.Count) tablas, $($ImgManifest.Count) imágenes." -ForegroundColor Green
} finally {
  if (Test-Path $WorkDir) {
    Remove-Item -Recurse -Force $WorkDir -ErrorAction SilentlyContinue
  }
}
