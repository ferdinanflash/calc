# Live PCAPdroid collector — State 3475

This Windows pipeline uses PCAPdroid TCP Exporter. It persists only IPv4/TCP packets involving port 30101, parses those locally, and can send sanitized observations to the existing Supabase ingestion endpoint. TCP/13321 is measured in memory only; its payload is never persisted, decoded, or uploaded.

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

Replace the example IP with the PC's current LAN IPv4 address. The script starts the receiver and requests capture for `com.gof.global`. Approve the capture request on the phone if prompted. Use WoS normally, then stop capture in PCAPdroid.

After PCAPdroid disconnects:
1. Only packets involving TCP/30101 are written to the filtered PCAP.
2. TCP/13321 packet counts and payload-byte counts are measured in memory, split by source/destination port direction. No 13321 payload bytes are written to disk.
3. A metadata-only `*.traffic-summary.json` file is written next to the PCAP.
4. The local parser processes TCP/30101 and creates a sanitized `*.analysis.json`.
5. The parser may upload only validated observations to `wos-intelligence-ingest`.

The existing DPAPI-protected credential is reused by the automatic pipeline. Do not paste credentials into chat or put them in the repository.

## Data minimization and limitations

- Only classic PCAP IPv4/TCP packets involving port 30101 are persisted.
- TCP/13321 payload is discarded immediately after its packet metadata is counted. It is not decoded, decrypted, logged, stored, or uploaded.
- The traffic summary contains counters only; it does not contain IP addresses, packet payload, tokens, cookies, credentials, session data, or chat.
- The parser reads only server-to-client TCP/30101 payloads. It does not decrypt TLS or inspect credentials/chat.
- Filtered PCAP still contains protocol payload from port 30101; keep it local and do not publish it.
- Counters for port 13321 only establish whether traffic exists. They do not establish that leaderboard or Hero Power fields are present.
- If the relevant game data is encrypted or compressed, do not attempt broad decryption or export. Any later parser must first demonstrate a narrowly scoped, locally filtered game-data structure before extracting allowlisted fields.
- Current evidence supports player identity observations and Alliance tags, not complete player profiles, power values, or full Alliance rosters.
- This is collection of traffic observed while using an authorized game client, not direct access to private game APIs or an authentication bypass.

## Manual parse only

~~~powershell
python .\data-intelligence\collector\live\parse_and_ingest.py --pcap .\captures\wos-30101-live.pcap --no-ingest
~~~
