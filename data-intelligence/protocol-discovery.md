# WoS Data Intelligence — Protocol Discovery

Pilot scope: State 3475  
Frontend: CALC / GitHub Pages  
Parser: browser-local PCAP analyzer v1.2.0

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

The two captures contain repeated MessagePack-compatible battle participant maps. The parser's current heuristic found 17 deduplicated candidate maps in each capture (34 stored rows across both captures). These are evidence records, not confirmed unique battle events.

The same 30101 streams also expose limited player identity observations. Across both captures, the current extraction produced 20 distinct player identity observations and 9 distinct state/alliance-tag pairs. It also found a map object with `mapobj_type=1`, player UID `156940095`, and nickname `춤추는하멜`. The player identity set includes incomplete and conflicting name variants; observations are retained separately rather than forcing one canonical profile. Of the extracted data, State 3475 has 6 player observation variants and 2 alliance tags (`ARX`, `IDN`); the remaining observations belong to other states or have no state ID. UID `144877615` appears with multiple nickname/alliance combinations, so these rows must not be treated as verified canonical player profiles.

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

The captures do **not** provide a complete profile response or a complete alliance page response in the currently parsed 30101 stream. The user interactions included opening player and alliance pages, but the fields extracted from 30101 are limited to participant identity and alliance tags. The 13321 stream remains excluded from content decoding because it may contain authentication or private conversation data. Metadata shows 77,698 server-to-client payload bytes in the first capture and 79,470 in the second; these bytes are not decoded or stored.

The captures do **not** prove availability of:

- Complete player profile fields (furnace, power, hero power, avatar, etc.)
- Full alliance member rosters or alliance statistics
- Player power or power history
- State-wide leaderboard endpoints

The current analyzer does not claim to extract those datasets. It is an evidence tool for the first protocol-discovery stage.

PCAPNG is not supported by parser v1.2.0; export classic PCAP from PCAPdroid.

## Database

The private schema in `schema.sql` has been applied to the connected Supabase project. It now stores capture summaries, battle-record candidates, player identity observations, and state/alliance-tag observations. The two captures have been seeded with 34 battle candidate rows, 40 per-capture player observation rows (20 distinct observations across both captures), and 18 per-capture alliance observation rows (9 distinct state/tag pairs).

All four tables are in the private `wos_intelligence` schema. RLS is enabled; database checks confirm that `anon` and `authenticated` have no SELECT access, while `service_role` can read. No raw PCAP, credentials, or private conversation content was stored.

A sanitized public read-only projection is now available through `public.wos_public_players` and `public.wos_public_alliances`. RLS allows SELECT only; direct INSERT/UPDATE access for `anon` and `authenticated` is revoked. The CALC module reads these tables using the Supabase publishable key. Future ingestion must update the private evidence tables and then refresh these projections through a server-side process.

Secure ingestion is now implemented as the Supabase Edge Function `wos-intelligence-ingest` (JWT verification enabled). It accepts only validated parsed capture JSON, requires a service-role JWT, and calls the restricted `public.wos_ingest_capture(jsonb)` database function. The publishable key in the website is read-only and cannot invoke ingestion. Do not place the service-role key in the website. Do not place a Supabase service-role/secret key in this static GitHub Pages frontend.
