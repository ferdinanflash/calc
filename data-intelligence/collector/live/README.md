# Live PCAPdroid collector — State 3475

This Windows bridge uses PCAPdroid TCP Exporter and writes only IPv4/TCP packets involving port 30101. Other packets are discarded before disk write, including TCP/13321. It does not decrypt TLS, inspect credentials, or decode chat.

## Requirements

- Windows PC and Android phone on the same trusted LAN/Wi-Fi.
- Python 3, Android Platform Tools (`adb`), and PCAPdroid 1.8.6 or newer (TCP Exporter support).
- USB debugging enabled and phone authorized by ADB.
- Allow inbound TCP 5124 in Windows Firewall for the private network only.

## One-time PCAPdroid setup

1. Find the Windows PC LAN IPv4 address.
2. In PCAPdroid settings, choose TCP Exporter and configure the collector host to the Windows LAN IP and port `5124`. PCAPdroid requires the collector host to be configured in its UI before a third-party API can select it.
3. Keep both devices on the same trusted LAN. Never expose this receiver to the public internet.

## Start

From the repository root in PowerShell:

```powershell
.\data-intelligence\collector\live\start-live-capture.ps1 -CollectorHost 192.168.1.20
```

Approve the capture request on the phone if prompted. Use WoS normally, then stop capture in PCAPdroid. The receiver finalizes `captures\wos-30101-live.pcap`; its log is `captures\pcap-receiver.log`.

## Data minimization and current limitation

Only classic PCAP IPv4/TCP packets involving port 30101 are persisted. Port 13321, other ports, UDP, DNS, and unrelated traffic are discarded. The filtered PCAP stays local and still contains protocol payload from port 30101; do not publish it. This script does not upload anything to Supabase.

For now, open CALC → Extras → WoS Data Intelligence, select the filtered PCAP, review observations, and use the existing secure ingestion flow. A local parser/ingest worker is the next implementation step. This capture path does not prove that complete player profiles or Alliance rosters exist on port 30101.
