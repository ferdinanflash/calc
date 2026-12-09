param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^(?:\d{1,3}\.){3}\d{1,3}$')]
    [string]$CollectorHost,
    [int]$CollectorPort = 5124,
    [string]$OutputPath = ".\captures\wos-30101-live.pcap"
)

$ErrorActionPreference = "Stop"
$receiver = Join-Path $PSScriptRoot "pcap_tcp_receiver.py"
if (-not (Test-Path $receiver)) { throw "Receiver script not found: $receiver" }
$pythonCmd = Get-Command python -ErrorAction SilentlyContinue
if (-not $pythonCmd) { throw "Python 3 is required and must be on PATH." }
$adbCmd = Get-Command adb -ErrorAction SilentlyContinue
if (-not $adbCmd) { throw "ADB not found. Install Android platform-tools and add adb to PATH." }

$resolvedOutput = [System.IO.Path]::GetFullPath($OutputPath)
$outputDir = Split-Path $resolvedOutput -Parent
New-Item -ItemType Directory -Force -Path $outputDir | Out-Null
$logPath = Join-Path $outputDir "pcap-receiver.log"
$receiverArgs = @("`"$receiver`"", "--host", "0.0.0.0", "--port", "$CollectorPort", "--output", "`"$resolvedOutput`"", "--idle-timeout", "20", "--max-mb", "128") -join " "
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
Write-Host "Capture requested. Stop it from PCAPdroid when finished."
Write-Host "The receiver finalizes the capture after PCAPdroid disconnects."
Write-Host "Only IPv4/TCP port 30101 packets are written; all other packets are discarded."
