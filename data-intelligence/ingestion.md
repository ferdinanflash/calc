# Secure ingestion

The `wos-intelligence-ingest` Supabase Edge Function is deployed with JWT verification enabled.

## Authorization boundary

- The Edge Function requires a valid JWT whose `role` claim is `service_role`.
- The function additionally validates the payload and accepts parser versions `1.2.0`, `1.3.0`, and `1.4.0`.
- It calls `public.wos_ingest_capture(jsonb)`, which is executable only by `service_role`.
- The static CALC website uses only the Supabase publishable key for read-only access to `public.wos_public_players` and `public.wos_public_alliances`.
- Never place a service-role JWT/key in `index.html`, browser JavaScript, a downloadable JSON file, or a public repository.

## Request

The body is the JSON produced by the local analyzer's **Export JSON** action. It must include the privacy declaration emitted by the analyzer and SHA-256 fingerprints for every capture.

Endpoint:

`https://pwqkpeykjyujhnreleax.supabase.co/functions/v1/wos-intelligence-ingest`

For a Windows PC, the repository includes `collector/ingest/ingest-wos-intelligence.ps1`. Run it from PowerShell with the exported JSON file; it prompts for the service-role JWT as a hidden secure-string input:

```powershell
.\data-intelligence\collector\ingest\ingest-wos-intelligence.ps1 -JsonPath .\state-3475-wos-intelligence-analysis.json
```

Trusted backend example (use a secret manager or environment variables; do not paste real keys into source control):

```bash
curl --fail-with-body \
  -X POST "$SUPABASE_URL/functions/v1/wos-intelligence-ingest" \
  -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
  -H "Content-Type: application/json" \
  --data-binary @state-3475-wos-intelligence-analysis.json
```

The service-role credential must remain on a trusted server or a local machine controlled by the owner. The browser module intentionally does not offer an import button because it does not possess this credential.

## Data handling

- Only validated parsed candidate records, player identity observations, alliance tags, and safe field-name diagnostics are stored.
- The raw PCAP bytes are never sent to this endpoint.
- TCP/13321 content is excluded from the parser and payload.
- Re-importing the same file SHA-256 replaces that capture's parsed observations instead of duplicating them.
- The public player projection is rebuilt from private evidence after a successful import. Canonical battle facts are deduplicated across captures by battlefield, battle type, result, side, and both participants' `(state_id, player_uid)` identities; nicknames and alliance labels are mutable attributes, not identity keys. Safe MessagePack field-name counts and map shapes are stored as diagnostics.


## Normalized CALC directory read models

The database now exposes two read-only, security-invoker views for the CALC WoS Data Intelligence explorer:

- `public.wos_public_player_directory`: one row per canonical `(state_id, player_uid)`, with normalized nickname aliases, observed and user-confirmed alliance history, observation totals, and reserved statistic columns (`player_rank`, `hero_power`, `total_hero_power`, `furnace_level`).
- `public.wos_public_alliance_directory`: one row per `(state_id, alliance_tag)`, with known/observed/verified player counts and reserved `alliance_rank` / `alliance_power` columns.

Reserved statistic columns are SQL NULL and status is `not_observed` until a trusted parser source actually provides the corresponding values. The explorer must display these as **Not observed**, never as zero or a guessed rank.

Both views use `security_invoker = true`, are granted read access to `anon` and `authenticated`, and rely on the existing RLS-protected source tables. The browser continues to use only the publishable key and read-only requests. No service-role key is exposed.

The CALC WoS Data Intelligence explorer now reads these directory views and displays battle-participant observation counts, aliases, alliance history, known alliance membership counts, and the explicit pending-stat fields. This is an identity/evidence catalogue, not an official game leaderboard or complete roster.

## Profile & leaderboard snapshot pipeline

The private `wos_intelligence.player_profile_snapshots` and `alliance_profile_snapshots` tables retain explicit player profile and alliance leaderboard values, including rank, Hero Power, Total Hero Power, Furnace Level, and Alliance Power. Each row is linked to its capture, canonical player identity (State ID + UID) or alliance identity (State ID + tag), source field names, packet offset, and observation time.

The ingestion Edge Function validates these allowlisted numeric fields and writes them through a service-role-only RPC. Empty arrays are accepted, so existing captures continue to ingest without fabricating metrics. The current parser emits empty profile arrays because the supplied captures do not contain a verified profile-stat schema. These columns must remain unpopulated until an isolated permitted capture exposes and validates the corresponding field names and semantics. Public directory metrics therefore continue to show “Not observed”.

The public directory views now read only the latest approved values from sanitized profile-stat projections. The underlying snapshot tables remain private; only the narrow metric columns are exposed to the public explorer. The read models preserve the explicit `not_observed` state until a real snapshot is ingested.

Only the latest metric columns are selectable by public directory readers. Capture identifiers, source offsets, observation fingerprints, and source field diagnostics remain private. The public stat views use invoker permissions; the underlying snapshot tables retain RLS and service-role-only write access.
