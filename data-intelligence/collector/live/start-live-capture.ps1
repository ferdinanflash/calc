param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^(?:\d{1,3}\.){3}\d{1,3}$')]
    [string]$CollectorHost,
    [int]$CollectorPort = 5124,
    [string]$OutputPath = ".\captures\wos-30101-live.pcap"
)

$ErrorActionPreference = "Stop"
$receiver = Join-Path $PSScriptRoot "pcap_tcp_receiver.py"
$worker = Join-Path $PSScriptRoot "parse_and_ingest.py"
$requirements = Join-Path $PSScriptRoot "requirements.txt"
if (-not (Test-Path $receiver) -or -not (Test-Path $worker)) { throw "Collector or parser worker script is missing." }
$pythonCmd = Get-Command python -ErrorAction SilentlyContinue
if (-not $pythonCmd) { throw "Python 3 is required and must be on PATH." }
$adbCmd = Get-Command adb -ErrorAction SilentlyContinue
if (-not $adbCmd) { throw "ADB not found. Install Android platform-tools and add adb to PATH." }

& $pythonCmd.Source -c "import msgpack" 2>$null
if ($LASTEXITCODE -ne 0) {
    Write-Host "Installing the pinned local parser dependency..."
    & $pythonCmd.Source -m pip install -r $requirements
    if ($LASTEXITCODE -ne 0) { throw "Could not install parser dependency." }
}

$resolvedOutput = [System.IO.Path]::GetFullPath($OutputPath)
$outputDir = Split-Path $resolvedOutput -Parent
New-Item -ItemType Directory -Force -Path $outputDir | Out-Null
$logPath = Join-Path $outputDir "pcap-receiver.log"
$q = [char]34
$receiverArgs = "$q$receiver$q --host 0.0.0.0 --port $CollectorPort --output $q$resolvedOutput$q --idle-timeout 0 --max-mb 128"
$proc = Start-Process -FilePath $pythonCmd.Source -ArgumentList $receiverArgs -WorkingDirectory $PSScriptRoot -PassThru -WindowStyle Hidden -RedirectStandardOutput $logPath -RedirectStandardError ($logPath + ".err")
Start-Sleep -Seconds 2
if ($proc.HasExited) {
    Get-Content $logPath -ErrorAction SilentlyContinue
    Get-Content ($logPath + ".err") -ErrorAction SilentlyContinue
    throw "PCAP receiver failed to start."
}

Write-Host "Receiver PID: $($proc.Id)"
Write-Host "Output: $resolvedOutput"
Write-Host "Starting PCAPdroid capture for com.gof.global ..."
Write-Host "Approve the capture request on the phone if prompted."
& $adbCmd.Source shell am start -n "com.emanuelef.remote_capture/.activities.CaptureCtrl" -e action start -e pcap_dump_mode tcp_exporter -e collector_host $CollectorHost -e collector_port "$CollectorPort" -e pcapng_format false -e app_filter "com.gof.global"
if ($LASTEXITCODE -ne 0) {
    Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
    throw "Could not send the capture command to PCAPdroid."
}

Write-Host "Capture is active. Stop it from PCAPdroid when finished."
Write-Host "Waiting for PCAPdroid to disconnect and finalize the filtered capture..."
Wait-Process -Id $proc.Id
$proc.Refresh()

# Validate the capture by its contents and receiver summary.
# Do not fail solely because Start-Process/Wait-Process reports a stale or
# unavailable ExitCode after the receiver has already finalized a valid file.
$receiverExitCode = $null
try {
    $proc.Refresh()
    $receiverExitCode = $proc.ExitCode
} catch { }

$validPcap = $false
$validationReason = "output file is missing"
$summaryPath = [System.IO.Path]::ChangeExtension($resolvedOutput, ".traffic-summary.json")
$savedPackets = 0

if (Test-Path -LiteralPath $resolvedOutput) {
    $file = Get-Item -LiteralPath $resolvedOutput
    if ($file.Length -lt 24) {
        $validationReason = "file is smaller than a PCAP global header ($($file.Length) bytes)"
    } else {
        $stream = [System.IO.File]::OpenRead($resolvedOutput)
        try {
            $magic = New-Object byte[] 4
            $read = $stream.Read($magic, 0, 4)
            $hex = [BitConverter]::ToString($magic)
            $validPcap = ($read -eq 4 -and @(
                "D4-C3-B2-A1", "A1-B2-C3-D4",
                "4D-3C-B2-A1", "A1-B2-3C-4D"
            ) -contains $hex)
            if (-not $validPcap) {
                $validationReason = "unsupported PCAP header magic: $hex"
            } else {
                $validationReason = "PCAP header is valid"
            }
        }
        finally { $stream.Dispose() }
    }
}

if (Test-Path -LiteralPath $summaryPath) {
    try {
        $summary = Get-Content -LiteralPath $summaryPath -Raw | ConvertFrom-Json
        $savedPackets = [int]$summary.port30101PacketsPersisted
    } catch {
        Write-Warning "Traffic summary could not be parsed; continuing with PCAP validation."
    }
}

if (-not $validPcap) {
    Write-Host "Receiver exit code: $receiverExitCode"
    Write-Host "Validation detail: $validationReason"
    Get-Content $logPath -ErrorAction SilentlyContinue
    Get-Content ($logPath + ".err") -ErrorAction SilentlyContinue
    throw "Filtered PCAP validation failed: $validationReason"
}
if ($savedPackets -gt 0) {
    Write-Host "Validated filtered PCAP: $savedPackets port-30101 packets."
} else {
    Write-Warning "PCAP header is valid, but the traffic summary did not confirm saved packet count. Continuing to the parser for a definitive check."
}

Write-Host "Capture complete. Starting local parse and secure Supabase ingestion..."
$credentialSetup = Join-Path $PSScriptRoot "configure-ingestion-credential.ps1"
$credentialPath = Join-Path $env:APPDATA "State3475WoS\service-role.dpapi"
if (-not (Test-Path -LiteralPath $credentialPath)) {
    Write-Host "One-time secure credential setup is required."
    & $credentialSetup
}
$encryptedCredential = Get-Content -LiteralPath $credentialPath -Raw
$secureCredential = ConvertTo-SecureString -String $encryptedCredential
$credentialPtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureCredential)
try {
    $env:WOS_SERVICE_ROLE_JWT = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($credentialPtr)
    & $pythonCmd.Source $worker --pcap $resolvedOutput
    if ($LASTEXITCODE -ne 0) {
        throw "Local parsing or ingestion failed. The sanitized JSON is retained next to the PCAP for retry."
    }
}
finally {
    if ($credentialPtr -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($credentialPtr)
    }
    $env:WOS_SERVICE_ROLE_JWT = $null
}
Write-Host "Live capture pipeline completed."
