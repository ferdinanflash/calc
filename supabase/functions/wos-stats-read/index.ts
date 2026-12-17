import { createClient } from "npm:@supabase/supabase-js@2.95.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};
const headers = { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" };

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers });
}
const OWNER_USER_ID = "eba42ef2-d510-4fd5-b64f-15a4498a925a";
function jwtClaims(token: string): { role?: string; sub?: string } | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(normalized + "=".repeat((4 - normalized.length % 4) % 4)));
  } catch { return null; }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "GET") return reply(405, { error: "GET only" });

  const bearer = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const claims = bearer ? jwtClaims(bearer) : null;
  if (!claims || !["anon", "authenticated"].includes(String(claims.role))) {
    return reply(403, { error: "Valid Supabase public or authenticated session required" });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return reply(500, { error: "Supabase server credentials unavailable" });

  const admin = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await admin.from("wos_stats_api_snapshots")
    .select("resource_type,resource_key,payload,provider_fresh,provider_refresh,provider_cached_at,synced_at")
    .eq("state_id",  3475)
    .order("resource_type", { ascending: true });

  if (error) return reply(500, { error: "Could not read WoS snapshots", detail: error.message });

  const byType = new Map<string, Record<string, unknown>>();
  const heroesByChiefId = new Map<string, Record<string, unknown>[]>();
  let statePowerGain7d: number | null = null;
  const allianceRows: Record<string, unknown>[] = [];
  const expeditionByChiefId = new Map<string, Record<string, unknown>>();
  // Prime this lookup before mapping alliances: the query sorts alliance rows before player rows.
  for (const row of data || []) {
    const payload = row.payload && typeof row.payload === "object" ? row.payload as Record<string, unknown> : {};
    if (row.resource_type === "player_heroes" || row.resource_type === "player") {
      const key = String(row.resource_key || "");
      const player = payload.player && typeof payload.player === "object"
        ? payload.player as Record<string, unknown> : {};
      const chiefId = key.startsWith("chief:") ? key.slice(6) : String(player.chief_id ?? player.fid ?? "");
      const heroes = Array.isArray(payload.heroes) ? payload.heroes as Record<string, unknown>[] : [];
      if (/^\d{5,12}$/.test(chiefId) && heroes.length) heroesByChiefId.set(chiefId, heroes);
    }
    if (row.resource_type === "state") {
      const state = payload.state && typeof payload.state === "object" ? payload.state as Record<string, unknown> : {};
      const value = Number(state.power_gain_7d);
      statePowerGain7d = Number.isFinite(value) ? value : null;
    }
    if (row.resource_type === "player") {
      const key = String(row.resource_key);
      if (key.startsWith("chief:")) {
        expeditionByChiefId.set(key.slice(6), payload);
      } else {
        const player = payload.player && typeof payload.player === "object" ? payload.player as Record<string, unknown> : {};
        const chiefId = String(player.chief_id ?? player.fid ?? "");
        // The single owner profile is also indexed by its in-game Chief ID,
        // while a dedicated chief:<id> snapshot takes precedence when present.
        if (chiefId && !expeditionByChiefId.has(chiefId)) expeditionByChiefId.set(chiefId, payload);
      }
    }
  }
  for (const row of data || []) {
    const payload = row.payload && typeof row.payload === "object" ? row.payload as Record<string, unknown> : {};
    if (row.resource_type === "player" && String(row.resource_key).startsWith("chief:")) {
      expeditionByChiefId.set(String(row.resource_key).slice(6), payload);
    } else if (row.resource_type === "alliance") {
      const alliance = payload.alliance && typeof payload.alliance === "object" ? payload.alliance as Record<string, unknown> : {};
      const members = Array.isArray(payload.members) ? payload.members as Record<string, unknown>[] : [];
      allianceRows.push({
        tag: row.resource_key,
        name: alliance.name ?? row.resource_key,
        power: Number(alliance.power) || 0,
        memberCount: Number(payload.member_count ?? alliance.count ?? members.length) || members.length,
        powerRank: alliance.power_rank ?? null,
        leaderName: alliance.leader_name ?? null,
        fresh: row.provider_fresh,
        refresh: row.provider_refresh,
        syncedAt: row.synced_at,
        members: members.slice().sort((a, b) => (Number(b.power) || 0) - (Number(a.power) || 0)).map((m, index) => {
          const chiefId = String(m.chief_id ?? m.fid ?? "");
          const expedition = expeditionByChiefId.get(chiefId);
          const troops = Array.isArray(expedition?.troops) ? expedition!.troops as Record<string, unknown>[] : [];
          return {
            rank: index + 1,
            uid: claims.role === "authenticated" ? (m.uid ?? null) : null,
            chiefId: chiefId || null,
            nickname: m.nick_name ?? null,
            power: claims.role === "authenticated" ? (() => {
              const profilePlayer = expedition?.player && typeof expedition.player === "object"
                ? expedition.player as Record<string, unknown> : {};
              const profilePower = profilePlayer.power;
              if (profilePower !== null && profilePower !== undefined && Number.isFinite(Number(profilePower))) {
                return Number(profilePower);
              }
              return m.power !== null && m.power !== undefined && Number.isFinite(Number(m.power))
                ? Number(m.power) : null;
            })() : null,
            furnaceLevel: m.furnace_level ?? null,
            allianceRank: m.alliance_rank_label ?? m.alliance_rank ?? null,
            avatarUrl: m.avatar_url ?? null,
            expeditionTroops: troops.map((t) => ({
              type: t.type ?? null,
              tier: t.tier ?? null,
              fireCrystalLevel: t.fire_crystal_level ?? 0,
              icon: t.icon ?? null,
            })),
            troopsCheckedAt: expedition?.troops_checked_at ?? null,
            troopsFresh: expedition?.fresh ?? null,
          };
        }),
      });
    } else if (row.resource_type === "personal_power_ranks" || row.resource_type === "alliance_power_ranks") {
      byType.set(String(row.resource_type), { payload, syncedAt: row.synced_at, fresh: row.provider_fresh });
    }
  }

  const rowsFor = (type: string) => {
    const entry = byType.get(type);
    const payload = entry?.payload as Record<string, unknown> | undefined;
    const boards = Array.isArray(payload?.boards) ? payload!.boards as Record<string, unknown>[] : [];
    const rows = boards.length && Array.isArray(boards[0].rows) ? boards[0].rows as Record<string, unknown>[] : [];
    return rows;
  };
  // Build a complete personal-power index. The state leaderboard is capped
  // (currently Top 100), so individual player snapshots supplement it for
  // roster members outside that leaderboard.
  const personalPowerByChiefId = new Map<string, Record<string, unknown>>();
  for (const r of rowsFor("personal_power_ranks")) {
    const chiefId = String(r.chief_id ?? "").trim();
    if (!/^\d{5,12}$/.test(chiefId)) continue;
    const expedition = expeditionByChiefId.get(chiefId);
    const profilePlayer = expedition?.player && typeof expedition.player === "object"
      ? expedition.player as Record<string, unknown> : {};
    const profilePower = profilePlayer.power;
    const hasProfilePower = profilePower !== null && profilePower !== undefined && Number.isFinite(Number(profilePower));
    const rankPower = r.score;
    const power = hasProfilePower ? Number(profilePower)
      : (rankPower !== null && rankPower !== undefined && Number.isFinite(Number(rankPower)) ? Number(rankPower) : null);
    const troops = Array.isArray(expedition?.troops) ? expedition!.troops as Record<string, unknown>[] : [];
    personalPowerByChiefId.set(chiefId, {
      rank: r.rank ?? null,
      uid: claims.role === "authenticated" ? (profilePlayer.uid ?? r.uid ?? null) : null,
      chiefId,
      nickname: profilePlayer.nick_name ?? r.nick_name ?? null,
      alliance: (profilePlayer.alliance && typeof profilePlayer.alliance === "object"
        ? ((profilePlayer.alliance as Record<string, unknown>).abbr ?? (profilePlayer.alliance as Record<string, unknown>).name)
        : null) ?? r.alliance_abbr ?? null,
      furnaceLevel: profilePlayer.furnace_level ?? null,
      allianceRank: profilePlayer.alliance_rank_label ?? profilePlayer.alliance_rank ?? null,
      power: claims.role === "authenticated" ? power : null,
      powerSource: hasProfilePower ? "player_profile" : "personal_power_ranks",
      avatarUrl: profilePlayer.avatar_url ?? r.avatar_url ?? null,
      expeditionTroops: troops.map((t) => ({
        type: t.type ?? null,
        tier: t.tier ?? null,
        fireCrystalLevel: t.fire_crystal_level ?? 0,
        icon: t.icon ?? null,
      })),
      troopsCheckedAt: expedition?.troops_checked_at ?? null,
      troopsFresh: expedition?.fresh ?? null,
    });
  }

  // Individual /players snapshots provide Personal Power for chiefs who are
  // absent from the Top-100 rank board. Prefer player.power when both exist.
  for (const [chiefId, expedition] of expeditionByChiefId.entries()) {
    if (!/^\d{5,12}$/.test(chiefId)) continue;
    const profilePlayer = expedition.player && typeof expedition.player === "object"
      ? expedition.player as Record<string, unknown> : {};
    const existing = personalPowerByChiefId.get(chiefId) || {};
    const profilePower = profilePlayer.power;
    const hasProfilePower = profilePower !== null && profilePower !== undefined && Number.isFinite(Number(profilePower));
    const existingPower = existing.power;
    const power = hasProfilePower ? Number(profilePower)
      : (existingPower !== null && existingPower !== undefined && Number.isFinite(Number(existingPower)) ? Number(existingPower) : null);
    const troops = Array.isArray(expedition.troops) ? expedition.troops as Record<string, unknown>[] : [];
    personalPowerByChiefId.set(chiefId, {
      ...existing,
      rank: existing.rank ?? null,
      uid: claims.role === "authenticated" ? (profilePlayer.uid ?? existing.uid ?? null) : null,
      chiefId,
      nickname: profilePlayer.nick_name ?? existing.nickname ?? null,
      alliance: (profilePlayer.alliance && typeof profilePlayer.alliance === "object"
        ? ((profilePlayer.alliance as Record<string, unknown>).abbr ?? (profilePlayer.alliance as Record<string, unknown>).name)
        : null) ?? existing.alliance ?? null,
      furnaceLevel: profilePlayer.furnace_level ?? existing.furnaceLevel ?? null,
      allianceRank: profilePlayer.alliance_rank_label ?? profilePlayer.alliance_rank ?? existing.allianceRank ?? null,
      power: claims.role === "authenticated" ? power : null,
      powerSource: hasProfilePower ? "player_profile" : (existing.powerSource ?? "personal_power_ranks"),
      avatarUrl: profilePlayer.avatar_url ?? existing.avatarUrl ?? null,
      expeditionTroops: troops.map((t) => ({
        type: t.type ?? null,
        tier: t.tier ?? null,
        fireCrystalLevel: t.fire_crystal_level ?? 0,
        icon: t.icon ?? null,
      })),
      troopsCheckedAt: expedition.troops_checked_at ?? existing.troopsCheckedAt ?? null,
      troopsFresh: expedition.fresh ?? existing.troopsFresh ?? null,
    });
  }
  const personalPower = Array.from(personalPowerByChiefId.values()).sort((a, b) =>
    (Number(b.power) || 0) - (Number(a.power) || 0)
  );
  const alliancePower = rowsFor("alliance_power_ranks").map((r) => ({
    rank: r.rank ?? null,
    aid: r.aid ?? null,
    tag: r.abbr ?? null,
    name: r.name ?? r.abbr ?? null,
    power: Number(r.score) || 0,
    memberCount: r.member_count ?? null,
  }));

  const responseBody: Record<string, unknown> = {
    ok: true,
    stateId: 3475,
    statePowerGain7d,
    alliances: allianceRows.sort((a, b) => String(a.tag).localeCompare(String(b.tag))),
    alliancePower,
    personalPower,
    heroesByChiefId: Object.fromEntries(heroesByChiefId.entries()),
    heroesCount: Array.from(heroesByChiefId.values()).reduce((sum, heroes) => sum + heroes.length, 0),
    expeditionByChiefId: Object.fromEntries(Array.from(expeditionByChiefId.entries()).map(([chiefId, payload]) => {
      const troops = Array.isArray(payload.troops) ? payload.troops as Record<string, unknown>[] : [];
      return [chiefId, {
        troops: troops.map((t) => ({
          type: t.type ?? null,
          tier: t.tier ?? null,
          fireCrystalLevel: t.fire_crystal_level ?? 0,
          icon: t.icon ?? null,
        })),
        checkedAt: payload.troops_checked_at ?? null,
        fresh: payload.fresh ?? null,
        refresh: payload.refresh ?? null,
      }];
    })),
    expeditionCount: expeditionByChiefId.size,
    updatedAt: (data || []).reduce((latest: string | null, row: Record<string, unknown>) => {
      const value = String(row.synced_at || "");
      return value > (latest || "") ? value : latest;
    }, null),
  };
  // Keep the original detailed dashboard contract available only to the project owner.
  // TAL visitors receive only the curated, role-filtered leaderboard response above.
  if (claims.role === "authenticated" && claims.sub === OWNER_USER_ID) {
    const dashboardRows = (data || []).filter((row: Record<string, unknown>) =>
      !(row.resource_type === "player" && String(row.resource_key).startsWith("chief:")));
    responseBody.count = dashboardRows.length;
    responseBody.expeditionCount = expeditionByChiefId.size;
    responseBody.resources = dashboardRows.map((row: Record<string, unknown>) => ({
      type: row.resource_type,
      key: row.resource_key,
      payload: row.payload,
      fresh: row.provider_fresh,
      refresh: row.provider_refresh,
      cachedAt: row.provider_cached_at,
      syncedAt: row.synced_at,
    }));
  }
  return reply(200, responseBody);
});