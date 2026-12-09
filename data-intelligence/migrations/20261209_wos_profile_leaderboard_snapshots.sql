-- Profile and leaderboard snapshots are stored only when explicit, validated
-- fields are present in an authorized TCP/30101 observation.
create table if not exists wos_intelligence.player_profile_snapshots (
  id uuid primary key default gen_random_uuid(),
  capture_id uuid not null references wos_intelligence.capture_sessions(id) on delete cascade,
  state_id integer not null,
  player_uid bigint not null check (player_uid > 0),
  player_rank integer check (player_rank is null or player_rank >= 0),
  hero_power bigint check (hero_power is null or hero_power >= 0),
  total_hero_power bigint check (total_hero_power is null or total_hero_power >= 0),
  furnace_level integer check (furnace_level is null or furnace_level >= 0),
  source_field_names text[] not null default '{}',
  source_offset bigint,
  observed_at timestamptz not null default now(),
  observation_fingerprint text not null,
  constraint player_profile_snapshot_has_metric check (
    player_rank is not null or hero_power is not null or
    total_hero_power is not null or furnace_level is not null
  ),
  unique (capture_id, observation_fingerprint)
);
create index if not exists player_profile_snapshots_identity_idx
  on wos_intelligence.player_profile_snapshots(state_id, player_uid, observed_at desc);
alter table wos_intelligence.player_profile_snapshots enable row level security;
revoke all on table wos_intelligence.player_profile_snapshots from public, anon, authenticated;
grant select, insert, update, delete on table wos_intelligence.player_profile_snapshots to service_role;

create table if not exists wos_intelligence.alliance_profile_snapshots (
  id uuid primary key default gen_random_uuid(),
  capture_id uuid not null references wos_intelligence.capture_sessions(id) on delete cascade,
  state_id integer not null,
  alliance_tag text not null check (length(alliance_tag) between 1 and 24),
  alliance_rank integer check (alliance_rank is null or alliance_rank >= 0),
  alliance_power bigint check (alliance_power is null or alliance_power >= 0),
  source_field_names text[] not null default '{}',
  source_offset bigint,
  observed_at timestamptz not null default now(),
  observation_fingerprint text not null,
  constraint alliance_profile_snapshot_has_metric check (
    alliance_rank is not null or alliance_power is not null
  ),
  unique (capture_id, observation_fingerprint)
);
create index if not exists alliance_profile_snapshots_identity_idx
  on wos_intelligence.alliance_profile_snapshots(state_id, alliance_tag, observed_at desc);
alter table wos_intelligence.alliance_profile_snapshots enable row level security;
revoke all on table wos_intelligence.alliance_profile_snapshots from public, anon, authenticated;
grant select, insert, update, delete on table wos_intelligence.alliance_profile_snapshots to service_role;

create or replace function wos_intelligence.ingest_profile_snapshots(
  p_capture_id uuid,
  p_players jsonb default '[]'::jsonb,
  p_alliances jsonb default '[]'::jsonb
) returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  v_players integer := 0;
  v_alliances integer := 0;
begin
  if p_capture_id is null then raise exception 'Capture ID is required'; end if;
  if jsonb_typeof(coalesce(p_players,'[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_players,'[]'::jsonb)) > 2000 then
    raise exception 'Invalid player profile snapshot array';
  end if;
  if jsonb_typeof(coalesce(p_alliances,'[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_alliances,'[]'::jsonb)) > 500 then
    raise exception 'Invalid alliance profile snapshot array';
  end if;
  insert into wos_intelligence.player_profile_snapshots
    (capture_id,state_id,player_uid,player_rank,hero_power,total_hero_power,
     furnace_level,source_field_names,source_offset,observation_fingerprint)
  select p_capture_id,x.state_id,x.player_uid,x.player_rank,x.hero_power,
    x.total_hero_power,x.furnace_level,coalesce(x.source_field_names,'{}'),
    x.source_offset,md5(concat_ws('|',x.state_id::text,x.player_uid::text,
      coalesce(x.player_rank::text,''),coalesce(x.hero_power::text,''),
      coalesce(x.total_hero_power::text,''),coalesce(x.furnace_level::text,''),
      coalesce(x.source_offset::text,'')))
  from jsonb_to_recordset(coalesce(p_players,'[]'::jsonb)) as x(
    state_id integer,player_uid bigint,player_rank integer,hero_power bigint,
    total_hero_power bigint,furnace_level integer,source_field_names text[],source_offset bigint
  )
  where x.state_id is not null and x.player_uid > 0
    and (x.player_rank is not null or x.hero_power is not null
      or x.total_hero_power is not null or x.furnace_level is not null)
    and coalesce(x.player_rank,-1) >= -1 and coalesce(x.hero_power,-1) >= -1
    and coalesce(x.total_hero_power,-1) >= -1 and coalesce(x.furnace_level,-1) >= -1
  on conflict (capture_id,observation_fingerprint) do nothing;
  get diagnostics v_players = row_count;
  insert into wos_intelligence.alliance_profile_snapshots
    (capture_id,state_id,alliance_tag,alliance_rank,alliance_power,
     source_field_names,source_offset,observation_fingerprint)
  select p_capture_id,x.state_id,x.alliance_tag,x.alliance_rank,x.alliance_power,
    coalesce(x.source_field_names,'{}'),x.source_offset,
    md5(concat_ws('|',x.state_id::text,x.alliance_tag,
      coalesce(x.alliance_rank::text,''),coalesce(x.alliance_power::text,''),
      coalesce(x.source_offset::text,'')))
  from jsonb_to_recordset(coalesce(p_alliances,'[]'::jsonb)) as x(
    state_id integer,alliance_tag text,alliance_rank integer,alliance_power bigint,
    source_field_names text[],source_offset bigint
  )
  where x.state_id is not null and length(x.alliance_tag) between 1 and 24
    and (x.alliance_rank is not null or x.alliance_power is not null)
    and coalesce(x.alliance_rank,-1) >= -1 and coalesce(x.alliance_power,-1) >= -1
  on conflict (capture_id,observation_fingerprint) do nothing;
  get diagnostics v_alliances = row_count;
  return jsonb_build_object('playerProfileSnapshotsInserted',v_players,
    'allianceProfileSnapshotsInserted',v_alliances);
end;
$function$;
revoke all on function wos_intelligence.ingest_profile_snapshots(uuid,jsonb,jsonb) from public, anon, authenticated;
grant execute on function wos_intelligence.ingest_profile_snapshots(uuid,jsonb,jsonb) to service_role;

-- Public RPC gateway; only service_role may execute it.
create or replace function public.wos_ingest_profile_snapshots(
  p_capture_id uuid,
  p_players jsonb default '[]'::jsonb,
  p_alliances jsonb default '[]'::jsonb
) returns jsonb
language sql
set search_path = ''
as $function$
  select wos_intelligence.ingest_profile_snapshots(p_capture_id,p_players,p_alliances);
$function$;
revoke all on function public.wos_ingest_profile_snapshots(uuid,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.wos_ingest_profile_snapshots(uuid,jsonb,jsonb) to service_role;
