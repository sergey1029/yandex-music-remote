#requires -Version 5.1
<#
  Создаёт локальный корневой CA и сертификат сервера для адреса в локальной сети.
  Нужно, чтобы Chrome на телефоне считал пульт «безопасным» источником —
  без этого service worker и установка PWA не работают.
#>
param(
  [string]$Ip = ""
)

$ErrorActionPreference = 'Stop'

$root  = Split-Path -Parent $PSScriptRoot
$certs = Join-Path $root 'certs'
New-Item -ItemType Directory -Force -Path $certs | Out-Null

if (-not $Ip) {
  $cand = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
    Select-Object -First 1
  if (-not $cand) { throw "Не удалось определить локальный IP. Укажите вручную: -Ip 192.168.1.17" }
  $Ip = $cand.IPAddress
}

$hostName = $env:COMPUTERNAME
$pass = -join ((48..57) + (97..102) | Get-Random -Count 16 | ForEach-Object { [char]$_ })

Write-Host ""
Write-Host "  IP этого компьютера: $Ip"
Write-Host ""

# 1. Корневой CA (его ставим на телефон как доверенный)
$rootCert = New-SelfSignedCertificate `
  -Subject "CN=Pult Local CA ($hostName)" `
  -KeyUsage CertSign, CRLSign, DigitalSignature `
  -TextExtension @('2.5.29.19={text}CA=true&pathlength=1') `
  -KeyExportPolicy Exportable `
  -KeyLength 2048 `
  -HashAlgorithm sha256 `
  -CertStoreLocation 'Cert:\CurrentUser\My' `
  -NotAfter (Get-Date).AddYears(10)

# 2. Сертификат сервера, подписанный CA
$san = "2.5.29.17={text}IPAddress=$Ip&DNS=$hostName"
$eku = '2.5.29.37={text}1.3.6.1.5.5.7.3.1'

$leaf = New-SelfSignedCertificate `
  -Subject "CN=$Ip" `
  -Signer $rootCert `
  -KeyUsage DigitalSignature, KeyEncipherment `
  -TextExtension @($san, $eku) `
  -KeyExportPolicy Exportable `
  -KeyLength 2048 `
  -HashAlgorithm sha256 `
  -CertStoreLocation 'Cert:\CurrentUser\My' `
  -NotAfter (Get-Date).AddYears(5)

$secure = ConvertTo-SecureString -String $pass -AsPlainText -Force

Export-PfxCertificate -Cert $leaf -FilePath (Join-Path $certs 'server.pfx') -Password $secure | Out-Null
Export-Certificate -Cert $rootCert -FilePath (Join-Path $certs 'pult-ca.cer') -Type CERT | Out-Null
Set-Content -Path (Join-Path $certs 'pass.txt') -Value $pass -NoNewline -Encoding ascii

# убираем приватные ключи из хранилища — они больше не нужны
Remove-Item -Path $leaf.PSPath -Force -ErrorAction SilentlyContinue
Remove-Item -Path $rootCert.PSPath -Force -ErrorAction SilentlyContinue

Write-Host "  ✓ Сертификаты созданы: certs\server.pfx, certs\pult-ca.cer"
Write-Host ""
Write-Host "  Дальше:"
Write-Host "   1) Перезапустите start.bat"
Write-Host "   2) На телефоне откройте  http://$($Ip):8080/ca.cer  и установите сертификат"
Write-Host "      (Android: Настройки → Безопасность → Шифрование и учётные данные"
Write-Host "       → Установить сертификат → Сертификат CA)"
Write-Host "   3) Откройте  https://$($Ip):8443  и выберите «Установить приложение»"
Write-Host ""
