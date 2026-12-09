import { createClient } from "npm:@supabase/supabase-js@2.95.0";

const jsonHeaders = { "Content-Type": "application/json", "Cache-Control": "no-store" };

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: jsonHeaders });
}

function readJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function validCapture(c: Record<string, unknown>): boolean {
  const allowed = new Set([
    "fileName", "fileSize", "fileSha256", "packets", "tcpFlowCount", "targetPackets",
    "port30101PayloadBytes", "port30101ServerPayloadBytes", "port13321PayloadBytes",
    "candidateRecordCount", "msgpackFlows", "scannedOffsets", "fieldCounts",
    "records", "playerObservations", "allianceObservations", "parserVersion",
    "safeMessagePackKeyCounts", "safeMessagePackMapShapes",
    "playerProfileObservations", "allianceProfileObservations"
  ]);
  if (Object.keys(c).some((key) => !allowed.has(key))) return false;
  if (typeof c.fileName !== "string" || c.fileName.length > 180 || !/\.(pcap|cap)$/i.test(c.fileName)) return false;
  if (typeof c.fileSha256 !== "string" || !/^[a-f0-9]{64}$/.test(c.fileSha256)) return false;
  if (!["1.2.0", "1.3.0", "1.4.0", "1.5.0"].includes(String(c.parserVersion))) return false;
  if (!Number.isSafeInteger(c.fileSize) || Number(c.fileSize) < 24) return false;
  if (!Number.isSafeInteger(c.packets) || Number(c.packets) < 0) return false;
  if (!isObject(c.fieldCounts)) return false;
  const safeCountMap = (value: unknown, maxEntries: number, allowShapes: boolean) => {
    if (value == null) return true;
    if (!isObject(value) || Object.keys(value).length > maxEntries) return false;
    return Object.entries(value).every(([key, count]) => {
      const parts = allowShapes ? key.split("|") : [key];
      return key.length <= 1024 && parts.length > 0 &&
        parts.every((part) => /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(part) &&
          !/(token|auth|password|passwd|secret|cookie|credential|chat|message|session|ticket|signature|sign|private|phone|email)/i.test(part)) &&
        Number.isSafeInteger(count) && Number(count) >= 0 && Number(count) <= 1000000;
    });
  };
  if (!safeCountMap(c.safeMessagePackKeyCounts, 250, false) ||
      !safeCountMap(c.safeMessagePackMapShapes, 80, true)) return false;
  if (!Array.isArray(c.records) || c.records.length > 1000) return false;
  if (!Array.isArray(c.playerObservations) || c.playerObservations.length > 2000) return false;
  if (!Array.isArray(c.allianceObservations) || c.allianceObservations.length > 500) return false;
  if (c.playerProfileObservations != null && (!Array.isArray(c.playerProfileObservations) || c.playerProfileObservations.length > 2000)) return false;
  if (c.allianceProfileObservations != null && (!Array.isArray(c.allianceProfileObservations) || c.allianceProfileObservations.length > 500)) return false;
  const profileKeys = new Set(["state_id","player_uid","player_rank","hero_power","total_hero_power","furnace_level","source_field_names","source_offset"]);
  for (const p of (c.playerProfileObservations || [])) {
    if (!isObject(p) || Object.keys(p).some((key) => !profileKeys.has(key))) return false;
    if (!Number.isSafeInteger(p.state_id) || !Number.isSafeInteger(p.player_uid) || Number(p.player_uid) <= 0) return false;
    for (const key of ["player_rank","hero_power","total_hero_power","furnace_level"]) {
      if (p[key] != null && (!Number.isSafeInteger(p[key]) || Number(p[key]) < 0)) return false;
    }
    if (["player_rank","hero_power","total_hero_power","furnace_level"].every((key) => p[key] == null)) return false;
    if (p.source_field_names != null && (!Array.isArray(p.source_field_names) || p.source_field_names.length > 20 ||
      !p.source_field_names.every((key) => typeof key === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(key) && !/(token|auth|password|passwd|secret|cookie|credential|chat|message|session|ticket|signature|sign|private|phone|email)/i.test(key)))) return false;
  }
  const allianceProfileKeys = new Set(["state_id","alliance_tag","alliance_rank","alliance_power","source_field_names","source_offset"]);
  for (const a of (c.allianceProfileObservations || [])) {
    if (!isObject(a) || Object.keys(a).some((key) => !allianceProfileKeys.has(key))) return false;
    if (!Number.isSafeInteger(a.state_id) || typeof a.alliance_tag !== "string" || a.alliance_tag.length < 1 || a.alliance_tag.length > 24) return false;
    for (const key of ["alliance_rank","alliance_power"]) {
      if (a[key] != null && (!Number.isSafeInteger(a[key]) || Number(a[key]) < 0)) return false;
    }
    if (a.alliance_rank == null && a.alliance_power == null) return false;
    if (a.source_field_names != null && (!Array.isArray(a.source_field_names) || a.source_field_names.length > 20 ||
      !a.source_field_names.every((key) => typeof key === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(key)))) return false;
  }
  const recordKeys = new Set([
    "record_fingerprint", "battlefield_id", "battle_type", "result", "side",
    "attacker_uid", "defender_uid", "attacker_state_id", "defender_state_id",
    "attacker_nickname", "defender_nickname", "attacker_alliance", "defender_alliance",
    "field_coverage", "source_offset"
  ]);
  const playerKeys = new Set(["player_uid", "state_id", "nickname", "alliance_tag", "evidence_type", "source_offset"]);
  const allianceKeys = new Set(["state_id", "alliance_tag", "evidence_type", "source_offset"]);
  for (const record of c.records) {
    if (!isObject(record) || Object.keys(record).some((key) => !recordKeys.has(key))) return false;
    if (typeof record.record_fingerprint !== "string" || record.record_fingerprint.length > 128) return false;
    if (record.attacker_nickname != null && (typeof record.attacker_nickname !== "string" || record.attacker_nickname.length > 96)) return false;
    if (record.defender_nickname != null && (typeof record.defender_nickname !== "string" || record.defender_nickname.length > 96)) return false;
    if (record.field_coverage != null && (!Array.isArray(record.field_coverage) || record.field_coverage.length > 32)) return false;
  }
  for (const player of c.playerObservations) {
    if (!isObject(player) || Object.keys(player).some((key) => !playerKeys.has(key))) return false;
    if (!Number.isSafeInteger(player.player_uid) || Number(player.player_uid) <= 0) return false;
    if (player.state_id != null && !Number.isSafeInteger(player.state_id)) return false;
    if (player.nickname != null && (typeof player.nickname !== "string" || player.nickname.length > 96)) return false;
    if (player.alliance_tag != null && (typeof player.alliance_tag !== "string" || player.alliance_tag.length > 24)) return false;
    if (!["battle_participant", "map_object"].includes(String(player.evidence_type))) return false;
  }
  for (const alliance of c.allianceObservations) {
    if (!isObject(alliance) || Object.keys(alliance).some((key) => !allianceKeys.has(key))) return false;
    if (!Number.isSafeInteger(alliance.state_id) || typeof alliance.alliance_tag !== "string" ||
        alliance.alliance_tag.length < 1 || alliance.alliance_tag.length > 24) return false;
  }
  return true;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return reply(405, { error: "POST only" });

  const auth = req.headers.get("Authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const claims = token ? readJwtPayload(token) : null;
  // verify_jwt is enabled at the Edge gateway; this additional role check
  // ensures only a trusted service_role caller can write observations.
  if (!claims || claims.role !== "service_role") {
    return reply(403, { error: "Service-role authorization required" });
  }

  const raw = await req.text();
  if (raw.length > 5_000_000) return reply(413, { error: "Payload exceeds 5 MB limit" });

  let body: unknown;
  try { body = JSON.parse(raw); } catch { return reply(400, { error: "Invalid JSON" }); }
  if (!isObject(body)) return reply(400, { error: "Invalid request body" });
  const allowedBody = new Set(["product", "parserVersion", "generatedAt", "privacy", "captures"]);
  if (Object.keys(body).some((key) => !allowedBody.has(key))) return reply(400, { error: "Unexpected request field" });
  if (body.product !== "State 3475 WoS Data Intelligence" ||
      !["1.2.0", "1.3.0", "1.4.0", "1.5.0"].includes(String(body.parserVersion))) {
    return reply(400, { error: "Unsupported product or parser version" });
  }
  if (!isObject(body.privacy) || body.privacy.rawPacketsStored !== false ||
      body.privacy.fpnnPort13321Decoded !== false || body.privacy.chatOrAuthExported !== false) {
    return reply(400, { error: "Privacy declaration is missing or invalid" });
  }
  if (!Array.isArray(body.captures) || body.captures.length < 1 || body.captures.length > 10) {
    return reply(400, { error: "Provide between 1 and 10 analyzed captures" });
  }
  if (!body.captures.every((c) => isObject(c) && c.parserVersion === body.parserVersion && validCapture(c))) {
    return reply(400, { error: "One or more capture objects failed validation" });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return reply(500, { error: "Server database credentials are unavailable" });

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });

  const imported = [];
  for (const capture of body.captures as Record<string, unknown>[]) {
    const { data, error } = await admin.rpc("wos_ingest_capture", { p_capture: capture });
    if (error) return reply(500, { error: "Database ingestion failed", detail: error.message });
    const captureId = isObject(data) ? data.captureId : null;
    const { data: profileData, error: profileError } = await admin.rpc(
      "wos_ingest_profile_snapshots",
      { p_capture_id: captureId, p_players: capture.playerProfileObservations || [], p_alliances: capture.allianceProfileObservations || [] }
    );
    if (profileError) return reply(500, { error: "Profile snapshot ingestion failed", detail: profileError.message });
    imported.push({ ...data, ...(isObject(profileData) ? profileData : {}) });
  }

  return reply(200, {
    ok: true,
    imported: imported.length,
    results: imported,
    note: "Only validated parsed observations were stored. Raw PCAP, TCP/13321 payload, credentials, and chat were not stored."
  });
});