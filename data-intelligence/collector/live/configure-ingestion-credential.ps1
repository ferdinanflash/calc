$ErrorActionPreference = "Stop"
$credentialDirectory = Join-Path $env:APPDATA "State3475WoS"
$credentialPath = Join-Path $credentialDirectory "service-role.dpapi"
New-Item -ItemType Directory -Force -Path $credentialDirectory | Out-Null
$secureKey = Read-Host "Paste the Supabase legacy service_role JWT (input stays hidden)" -AsSecureString
if ($secureKey.Length -lt 100) { throw "The supplied value does not look like a service-role JWT." }
$encrypted = ConvertFrom-SecureString -SecureString $secureKey
Set-Content -LiteralPath $credentialPath -Value $encrypted -NoNewline -Encoding ascii
Write-Host "Credential saved encrypted with Windows DPAPI for this Windows user."
Write-Host "Encrypted credential location: $credentialPath"
