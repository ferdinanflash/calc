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
