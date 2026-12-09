# WoS Data Intelligence — Protocol Discovery

Pilot scope: State 3475  
Frontend: CALC / GitHub Pages  
Parser: browser-local PCAP analyzer v1.0.0

## Evidence reviewed

Two PCAPdroid captures were inspected:

- `PCAPdroid_09_Dec_11_35_46.pcap`
- `PCAPdroid_09_Dec_11_41_09.pcap`

Both contain TCP communication with server port `30101`.

| Capture | Packets | TCP flows | Port 30101 payload (both directions) | Server → client payload | Heuristic candidate maps |
|---|---:|---:|---:|---:|---:|
| `11_35_46` | 1,569 | 76 | 229,633 bytes | 224,523 bytes | 17 deduplicated candidates |
| `11_41_09` | 2,056 | 80 | 367,292 bytes | 361,429 bytes | 17 deduplicated candidates |

The candidate count is deduplicated by the currently observed field fingerprint. It is not a count of confirmed unique battles.

The payload includes MessagePack-compatible maps with recurring field names such as:

- `battle_type`, `battlefield_id`, `result`, `side`
- `atk_uid`, `def_uid`, `atk_kid`, `def_kid`
- `atk_nickName`, `def_nickName`
- `atk_abbr`, `def_abbr`

These field names indicate battle/player/state/alliance-related records. The parser reports **candidate maps**, not verified unique battle events. Repeated or nested maps may overlap and need protocol-level validation before treating them as canonical events.

## Protocol handling

### TCP/30101

The browser analyzer:

1. Reads classic PCAP (raw IPv4 or Ethernet link type).
2. Extracts IPv4/TCP payloads.
3. Reassembles server-to-client TCP streams for port 30101.
4. Scans for MessagePack map structures.
5. Reports observed field coverage and heuristic battle-record candidates.
6. Exports only parsed candidate fields and capture summary; raw packet bytes are not exported.

### TCP/13321

This flow was observed to use FPNN and contains authentication/chat-related traffic. The analyzer deliberately does not retain, decode, or export this stream. No token, cookie, authentication payload, or chat content is collected.

## Known limits

The two captures do **not** prove availability of:

- Complete player profile endpoints
- Full alliance member rosters
- Player power or power history
- State-wide leaderboard endpoints

The current analyzer does not claim to extract those datasets. It is an evidence tool for the first protocol-discovery stage.

PCAPNG is not supported by parser v1.0.0; export classic PCAP from PCAPdroid.

## Database

The initial private schema is in `schema.sql` and has been applied to the connected Supabase project. It stores capture summaries and normalized battle-record candidates only. The schema is not exposed through the public Data API; RLS is enabled and access is reserved for service-side ingestion.

Secure authenticated ingestion is a separate step. Do not place a Supabase service-role/secret key in this static GitHub Pages frontend.
