# Live PCAPdroid collector — State 3475

This Windows pipeline uses PCAPdroid TCP Exporter, persists only IPv4/TCP packets involving port 30101, parses them locally, and can send only sanitized observations to the existing Supabase ingestion endpoint. Other packets are discarded before disk write, including TCP/13321.

## Requirements

- Windows PC and Android phone on the same trusted LAN/Wi-Fi.
- Python 3.10+, pip, Android Platform Tools (adb), and PCAPdroid 1.8.6 or newer.
- USB debugging enabled and phone authorized by ADB.
- Allow inbound TCP 5124 in Windows Firewall for the private network only.

## One-time PCAPdroid setup

1. Find the Windows PC LAN IPv4 address.
2. In PCAPdroid settings, choose TCP Exporter and configure the collector host to the Windows LAN IP and port 5124. PCAPdroid requires the collector host to be configured in its UI before a third-party API can select it.
3. Keep both devices on the same trusted LAN. Never expose this receiver to the public internet.

## Start the automatic pipeline

From the repository root in PowerShell:

~~~powershell
.\data-intelligence\collector\live\start-live-capture.ps1 -CollectorHost 192.168.1.20
~~~

The script installs the pinned Python parser dependency if missing, starts the filtered receiver, and requests capture for com.gof.global. Approve the capture request on the phone if prompted. Use WoS normally, then stop capture in PCAPdroid.

After PCAPdroid disconnects, the receiver closes the filtered PCAP and the local worker:
1. Parses only port 30101 TCP server-to-client payloads.
2. Builds a sanitized JSON file next to the PCAP (*.analysis.json).
3. On first run only, prompts for the Supabase legacy service_role JWT using hidden input and stores it encrypted with Windows DPAPI under the current Windows user profile.
4. Posts validated observations to wos-intelligence-ingest. Later runs reuse the DPAPI-protected credential without prompting.

The credential is never stored in plaintext, browser code, or the repository. It can be reset by deleting the local DPAPI file and rerunning the pipeline. Re-importing the same PCAP SHA-256 replaces that capture's observations instead of duplicating them.

## Data minimization and limitations

- Only classic PCAP IPv4/TCP packets involving port 30101 are persisted.
- Port 13321, other ports, UDP, DNS, and unrelated traffic are discarded by the receiver.
- The parser reads only server-to-client TCP/30101 payloads. It does not decrypt TLS or inspect credentials/chat.
- Raw PCAP remains local; only parsed observations are uploaded.
- Filtered PCAP still contains protocol payload from port 30101; do not publish it.
- Current evidence supports player identity observations and Alliance tags, not complete player profiles, power values, or full Alliance rosters.
- This is automatic collection of data observed while using an authorized game client, not direct access to private game APIs or an authentication bypass.

## Manual parse only

~~~powershell
python .\data-intelligence\collector\live\parse_and_ingest.py --pcap .\captures\wos-30101-live.pcap --no-ingest
~~~
