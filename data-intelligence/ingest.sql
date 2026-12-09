-- Canonical cross-capture battle facts; private evidence only.
alter table wos_intelligence.capture_sessions
  add column if not exists safe_messagepack_key_counts jsonb not null default '{}'::jsonb,
  add column if not exists safe_messagepack_map_shapes jsonb not null default '{}'::jsonb;

create table if not exists wos_intelligence.battle_record_facts (
  record_key text primary key check (record_key ~ '^[0-9a-f]{32}$'),
  record_fingerprint text not null,
  battlefield_id text, battle_type integer, result integer, side integer,
  attacker_uid bigint, defender_uid bigint, attacker_state_id integer, defender_state_id integer,
  attacker_nickname text, defender_nickname text, attacker_alliance text, defender_alliance text,
  field_coverage jsonb not null default '[]'::jsonb,
  record_class text not null default 'battle_candidate' check (record_class in ('battle_candidate','unknown')),
  identity_status text not null default 'unknown' check (identity_status in ('complete','partial','unknown')),
  source_capture_ids uuid[] not null default '{}',
  source_capture_count integer not null default 0 check (source_capture_count >= 0),
  evidence_count integer not null default 0 check (evidence_count >= 0),
  first_seen timestamptz, last_seen timestamptz, created_at timestamptz not null default now()
);
create index if not exists battle_record_facts_players_idx
  on wos_intelligence.battle_record_facts (attacker_state_id,attacker_uid,defender_state_id,defender_uid);
create index if not exists battle_record_facts_type_idx
  on wos_intelligence.battle_record_facts (battle_type,first_seen desc);
alter table wos_intelligence.battle_record_facts enable row level security;
revoke all on table wos_intelligence.battle_record_facts from public,anon,authenticated;
grant select,insert,update,delete on table wos_intelligence.battle_record_facts to service_role;

-- Backfill all historical capture evidence.
with fact_rows as (
 select md5(concat_ws('|',coalesce(battlefield_id,'~'),coalesce(battle_type::text,'~'),
   coalesce(result::text,'~'),coalesce(side::text,'~'),coalesce(attacker_state_id::text,'~'),
   coalesce(attacker_uid::text,'~'),coalesce(defender_state_id::text,'~'),coalesce(defender_uid::text,'~'))) record_key,
   (array_agg(record_fingerprint order by observed_at desc))[1] record_fingerprint,
   max(battlefield_id) battlefield_id,max(battle_type) battle_type,max(result) result,max(side) side,
   max(attacker_uid) attacker_uid,max(defender_uid) defender_uid,max(attacker_state_id) attacker_state_id,
   max(defender_state_id) defender_state_id,
   (array_agg(attacker_nickname order by observed_at desc) filter(where attacker_nickname is not null))[1] attacker_nickname,
   (array_agg(defender_nickname order by observed_at desc) filter(where defender_nickname is not null))[1] defender_nickname,
   (array_agg(attacker_alliance order by observed_at desc) filter(where attacker_alliance is not null))[1] attacker_alliance,
   (array_agg(defender_alliance order by observed_at desc) filter(where defender_alliance is not null))[1] defender_alliance,
   (array_agg(field_coverage order by observed_at desc))[1] field_coverage,
   array_agg(distinct capture_id order by capture_id) source_capture_ids,
   min(observed_at) first_seen,max(observed_at) last_seen
 from wos_intelligence.battle_record_candidates
 group by md5(concat_ws('|',coalesce(battlefield_id,'~'),coalesce(battle_type::text,'~'),
   coalesce(result::text,'~'),coalesce(side::text,'~'),coalesce(attacker_state_id::text,'~'),
   coalesce(attacker_uid::text,'~'),coalesce(defender_state_id::text,'~'),coalesce(defender_uid::text,'~')))
)
insert into wos_intelligence.battle_record_facts
 (record_key,record_fingerprint,battlefield_id,battle_type,result,side,attacker_uid,defender_uid,
  attacker_state_id,defender_state_id,attacker_nickname,defender_nickname,attacker_alliance,
  defender_alliance,field_coverage,record_class,identity_status,source_capture_ids,
  source_capture_count,evidence_count,first_seen,last_seen)
select record_key,record_fingerprint,battlefield_id,battle_type,result,side,attacker_uid,defender_uid,
 attacker_state_id,defender_state_id,attacker_nickname,defender_nickname,attacker_alliance,
 defender_alliance,coalesce(field_coverage,'[]'::jsonb),'battle_candidate',
 case when attacker_uid is not null and defender_uid is not null and attacker_state_id is not null and defender_state_id is not null then 'complete'
      when attacker_uid is not null or defender_uid is not null then 'partial' else 'unknown' end,
 source_capture_ids,cardinality(source_capture_ids),cardinality(source_capture_ids),first_seen,last_seen
from fact_rows on conflict(record_key) do nothing;

CREATE OR REPLACE FUNCTION public.wos_ingest_capture(p_capture jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_capture_id uuid;
  v_records integer := 0;
  v_players integer := 0;
  v_alliances integer := 0;
  v_fact_count integer := 0;
  v_sha text;
  v_file_name text;
  v_parser_version text;
begin
  if jsonb_typeof(p_capture) <> 'object' then
    raise exception 'Capture payload must be a JSON object';
  end if;
  v_sha := p_capture->>'fileSha256';
  v_file_name := p_capture->>'fileName';
  v_parser_version := p_capture->>'parserVersion';
  if v_sha is null or v_sha !~ '^[0-9a-f]{64}$' then
    raise exception 'A valid lowercase SHA-256 file fingerprint is required';
  end if;
  if v_file_name is null or length(v_file_name) > 180 then
    raise exception 'Invalid capture file name';
  end if;
  if v_parser_version is null or v_parser_version not in ('1.2.0','1.3.0','1.4.0') then
    raise exception 'Unsupported parser version';
  end if;
  if jsonb_typeof(coalesce(p_capture->'records','[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_capture->'records','[]'::jsonb)) > 1000 then
    raise exception 'Invalid or oversized record array';
  end if;
  if jsonb_typeof(coalesce(p_capture->'playerObservations','[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_capture->'playerObservations','[]'::jsonb)) > 2000 then
    raise exception 'Invalid or oversized player observation array';
  end if;
  if jsonb_typeof(coalesce(p_capture->'allianceObservations','[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_capture->'allianceObservations','[]'::jsonb)) > 500 then
    raise exception 'Invalid or oversized alliance observation array';
  end if;

  insert into wos_intelligence.capture_sessions
    (state_id,source_file_name,file_sha256,packet_count,tcp_flow_count,
     port_30101_payload_bytes,candidate_record_count,field_counts,
     safe_messagepack_key_counts,safe_messagepack_map_shapes,parser_version)
  values
    (3475,v_file_name,v_sha,
     greatest(0,coalesce((p_capture->>'packets')::integer,0)),
     greatest(0,coalesce((p_capture->>'tcpFlowCount')::integer,0)),
     greatest(0,coalesce((p_capture->>'port30101PayloadBytes')::bigint,0)),
     jsonb_array_length(coalesce(p_capture->'records','[]'::jsonb)),
     coalesce(p_capture->'fieldCounts','{}'::jsonb),
     coalesce(p_capture->'safeMessagePackKeyCounts','{}'::jsonb),
     coalesce(p_capture->'safeMessagePackMapShapes','{}'::jsonb),v_parser_version)
  on conflict (file_sha256) where file_sha256 is not null
  do update set source_file_name=excluded.source_file_name,
    packet_count=excluded.packet_count,tcp_flow_count=excluded.tcp_flow_count,
    port_30101_payload_bytes=excluded.port_30101_payload_bytes,
    candidate_record_count=excluded.candidate_record_count,
    field_counts=excluded.field_counts,
    safe_messagepack_key_counts=excluded.safe_messagepack_key_counts,
    safe_messagepack_map_shapes=excluded.safe_messagepack_map_shapes,
    parser_version=excluded.parser_version
  returning id into v_capture_id;

  delete from wos_intelligence.battle_record_candidates where capture_id=v_capture_id;
  delete from wos_intelligence.player_observations where capture_id=v_capture_id;
  delete from wos_intelligence.alliance_observations where capture_id=v_capture_id;

  insert into wos_intelligence.battle_record_candidates
    (capture_id,record_fingerprint,battlefield_id,battle_type,result,side,
     attacker_uid,defender_uid,attacker_state_id,defender_state_id,
     attacker_nickname,defender_nickname,attacker_alliance,defender_alliance,
     field_coverage,source_offset)
  select v_capture_id,r.record_fingerprint,r.battlefield_id,r.battle_type,r.result,r.side,
    r.attacker_uid,r.defender_uid,r.attacker_state_id,r.defender_state_id,
    r.attacker_nickname,r.defender_nickname,r.attacker_alliance,r.defender_alliance,
    coalesce(r.field_coverage,'[]'::jsonb),r.source_offset
  from jsonb_to_recordset(coalesce(p_capture->'records','[]'::jsonb)) as r(
    record_fingerprint text,battlefield_id text,battle_type integer,result integer,side integer,
    attacker_uid bigint,defender_uid bigint,attacker_state_id integer,defender_state_id integer,
    attacker_nickname text,defender_nickname text,attacker_alliance text,defender_alliance text,
    field_coverage jsonb,source_offset bigint
  ) where r.record_fingerprint is not null;
  get diagnostics v_records = row_count;

  insert into wos_intelligence.battle_record_facts
    (record_key,record_fingerprint,battlefield_id,battle_type,result,side,attacker_uid,defender_uid,
     attacker_state_id,defender_state_id,attacker_nickname,defender_nickname,attacker_alliance,
     defender_alliance,field_coverage,record_class,identity_status,source_capture_ids,
     source_capture_count,evidence_count,first_seen,last_seen)
  with fact_rows as (
    select md5(concat_ws('|',coalesce(battlefield_id,'~'),coalesce(battle_type::text,'~'),
      coalesce(result::text,'~'),coalesce(side::text,'~'),coalesce(attacker_state_id::text,'~'),
      coalesce(attacker_uid::text,'~'),coalesce(defender_state_id::text,'~'),coalesce(defender_uid::text,'~'))) as record_key,
      (array_agg(record_fingerprint order by observed_at desc))[1] as record_fingerprint,
      max(battlefield_id) as battlefield_id,max(battle_type) as battle_type,max(result) as result,
      max(side) as side,max(attacker_uid) as attacker_uid,max(defender_uid) as defender_uid,
      max(attacker_state_id) as attacker_state_id,max(defender_state_id) as defender_state_id,
      (array_agg(attacker_nickname order by observed_at desc) filter (where attacker_nickname is not null))[1] as attacker_nickname,
      (array_agg(defender_nickname order by observed_at desc) filter (where defender_nickname is not null))[1] as defender_nickname,
      (array_agg(attacker_alliance order by observed_at desc) filter (where attacker_alliance is not null))[1] as attacker_alliance,
      (array_agg(defender_alliance order by observed_at desc) filter (where defender_alliance is not null))[1] as defender_alliance,
      (array_agg(field_coverage order by observed_at desc))[1] as field_coverage,
      array_agg(distinct capture_id order by capture_id) as source_capture_ids,
      min(observed_at) as first_seen,max(observed_at) as last_seen
    from wos_intelligence.battle_record_candidates where capture_id=v_capture_id
    group by md5(concat_ws('|',coalesce(battlefield_id,'~'),coalesce(battle_type::text,'~'),
      coalesce(result::text,'~'),coalesce(side::text,'~'),coalesce(attacker_state_id::text,'~'),
      coalesce(attacker_uid::text,'~'),coalesce(defender_state_id::text,'~'),coalesce(defender_uid::text,'~')))
  )
  select record_key,record_fingerprint,battlefield_id,battle_type,result,side,attacker_uid,defender_uid,
    attacker_state_id,defender_state_id,attacker_nickname,defender_nickname,attacker_alliance,
    defender_alliance,coalesce(field_coverage,'[]'::jsonb),'battle_candidate',
    case when attacker_uid is not null and defender_uid is not null
              and attacker_state_id is not null and defender_state_id is not null then 'complete'
         when attacker_uid is not null or defender_uid is not null then 'partial' else 'unknown' end,
    source_capture_ids,cardinality(source_capture_ids),cardinality(source_capture_ids),first_seen,last_seen
  from fact_rows
  on conflict (record_key) do update set
    record_fingerprint=excluded.record_fingerprint,
    attacker_nickname=coalesce(excluded.attacker_nickname,wos_intelligence.battle_record_facts.attacker_nickname),
    defender_nickname=coalesce(excluded.defender_nickname,wos_intelligence.battle_record_facts.defender_nickname),
    attacker_alliance=coalesce(excluded.attacker_alliance,wos_intelligence.battle_record_facts.attacker_alliance),
    defender_alliance=coalesce(excluded.defender_alliance,wos_intelligence.battle_record_facts.defender_alliance),
    field_coverage=excluded.field_coverage,
    source_capture_ids=(select array_agg(distinct source_id order by source_id) from unnest(wos_intelligence.battle_record_facts.source_capture_ids || excluded.source_capture_ids) as source_id),
    source_capture_count=(select count(distinct source_id)::integer from unnest(wos_intelligence.battle_record_facts.source_capture_ids || excluded.source_capture_ids) as source_id),
    evidence_count=(select count(distinct source_id)::integer from unnest(wos_intelligence.battle_record_facts.source_capture_ids || excluded.source_capture_ids) as source_id),
    first_seen=least(wos_intelligence.battle_record_facts.first_seen,excluded.first_seen),
    last_seen=greatest(wos_intelligence.battle_record_facts.last_seen,excluded.last_seen),
    identity_status=excluded.identity_status;
  get diagnostics v_fact_count = row_count;

  insert into wos_intelligence.player_observations
    (capture_id,state_id,player_uid,nickname,alliance_tag,evidence_type,source_offset,observation_fingerprint)
  select v_capture_id,p.state_id,p.player_uid,p.nickname,p.alliance_tag,
    case when p.evidence_type in ('battle_participant','map_object') then p.evidence_type else 'battle_participant' end,
    p.source_offset,
    md5(concat_ws('|',coalesce(p.state_id::text,''),p.player_uid::text,coalesce(p.nickname,''),coalesce(p.alliance_tag,'')))
  from jsonb_to_recordset(coalesce(p_capture->'playerObservations','[]'::jsonb)) as p(
    state_id integer,player_uid bigint,nickname text,alliance_tag text,evidence_type text,source_offset bigint
  ) where p.player_uid is not null
  on conflict (capture_id,observation_fingerprint) do nothing;
  get diagnostics v_players = row_count;

  insert into wos_intelligence.alliance_observations
    (capture_id,state_id,alliance_tag,evidence_type,source_offset,observation_fingerprint)
  select v_capture_id,a.state_id,a.alliance_tag,'battle_participant',a.source_offset,
    md5(concat_ws('|',a.state_id::text,a.alliance_tag))
  from jsonb_to_recordset(coalesce(p_capture->'allianceObservations','[]'::jsonb)) as a(
    state_id integer,alliance_tag text,evidence_type text,source_offset bigint
  ) where a.state_id is not null and a.alliance_tag is not null
  on conflict (capture_id,observation_fingerprint) do nothing;
  get diagnostics v_alliances = row_count;

  delete from public.wos_public_players where true;
  insert into public.wos_public_players
    (state_id,player_uid,nickname,alliance_tag,evidence_count,evidence_types,first_seen,last_seen)
  select state_id,player_uid,nickname,alliance_tag,count(*)::integer,
    array_agg(distinct evidence_type),min(observed_at),max(observed_at)
  from wos_intelligence.player_observations
  group by state_id,player_uid,nickname,alliance_tag;

  delete from public.wos_public_alliances where true;
  insert into public.wos_public_alliances
    (state_id,alliance_tag,evidence_count,first_seen,last_seen)
  select state_id,alliance_tag,count(*)::integer,min(observed_at),max(observed_at)
  from wos_intelligence.alliance_observations
  group by state_id,alliance_tag;

  perform wos_intelligence.refresh_public_player_profiles();

  return jsonb_build_object('captureId',v_capture_id,'fileSha256',v_sha,
    'battleRecordsInserted',v_records,'playerObservationsInserted',v_players,
    'allianceObservationsInserted',v_alliances,
    'battleFactsUpserted',v_fact_count);
end;
$function$



-- Stable read models for the WoS Data Intelligence catalogue.
-- Statistics not present in verified capture evidence remain NULL.

create or replace view public.wos_public_player_directory
with (security_invoker = true)
as
with observation_totals as (
  select state_id, player_uid,
    coalesce(sum(evidence_count) filter (
      where evidence_types @> array['battle_participant']::text[]
    ), 0)::integer as battle_participant_observations,
    coalesce(sum(evidence_count) filter (
      where evidence_types @> array['map_object']::text[]
    ), 0)::integer as map_object_observations,
    coalesce(sum(evidence_count), 0)::integer as total_observations
  from public.wos_public_players
  where state_id is not null
  group by state_id, player_uid
)
select
  p.state_id, p.player_uid, p.display_nickname, p.nicknames,
  p.observed_alliances, p.verified_aliases, p.verified_alliances,
  p.is_user_verified, p.evidence_count, p.first_seen, p.last_seen,
  coalesce(o.battle_participant_observations, 0) as battle_participant_observations,
  coalesce(o.map_object_observations, 0) as map_object_observations,
  coalesce(o.total_observations, 0) as total_observations,
  null::integer as player_rank,
  null::bigint as hero_power,
  null::bigint as total_hero_power,
  null::integer as furnace_level,
  'not_observed'::text as profile_stats_status
from public.wos_public_player_profiles p
left join observation_totals o using (state_id, player_uid);

create or replace view public.wos_public_alliance_directory
with (security_invoker = true)
as
with membership as (
  select state_id, alliance_tag,
    count(distinct player_uid)::integer as known_player_count,
    count(distinct player_uid) filter (where is_observed)::integer as observed_player_count,
    count(distinct player_uid) filter (where is_user_verified)::integer as verified_player_count,
    coalesce(sum(evidence_count), 0)::integer as membership_observations
  from public.wos_public_player_alliances
  group by state_id, alliance_tag
)
select
  a.state_id, a.alliance_tag,
  coalesce(m.known_player_count, 0) as known_player_count,
  coalesce(m.observed_player_count, 0) as observed_player_count,
  coalesce(m.verified_player_count, 0) as verified_player_count,
  coalesce(m.membership_observations, 0) as membership_observations,
  a.evidence_count as alliance_observations,
  a.first_seen, a.last_seen,
  null::integer as alliance_rank,
  null::bigint as alliance_power,
  'not_observed'::text as alliance_stats_status
from public.wos_public_alliances a
left join membership m using (state_id, alliance_tag);

grant select on public.wos_public_player_directory to anon, authenticated;
grant select on public.wos_public_alliance_directory to anon, authenticated;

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

-- Public, sanitized projections of latest profile and leaderboard metrics.
create or replace view public.wos_public_player_profile_stats
with (security_barrier = true)
as
select distinct on (state_id,player_uid)
  state_id,player_uid,player_rank,hero_power,total_hero_power,furnace_level,observed_at
from wos_intelligence.player_profile_snapshots
order by state_id,player_uid,observed_at desc,id desc;
create or replace view public.wos_public_alliance_profile_stats
with (security_barrier = true)
as
select distinct on (state_id,alliance_tag)
  state_id,alliance_tag,alliance_rank,alliance_power,observed_at
from wos_intelligence.alliance_profile_snapshots
order by state_id,alliance_tag,observed_at desc,id desc;
grant select on public.wos_public_player_profile_stats,public.wos_public_alliance_profile_stats to anon,authenticated;

create or replace view public.wos_public_player_directory
with (security_invoker = true)
as
with observation_totals as (
  select state_id,player_uid,
    coalesce(sum(evidence_count) filter(where evidence_types @> array['battle_participant']::text[]),0)::integer as battle_participant_observations,
    coalesce(sum(evidence_count) filter(where evidence_types @> array['map_object']::text[]),0)::integer as map_object_observations,
    coalesce(sum(evidence_count),0)::integer as total_observations
  from public.wos_public_players where state_id is not null group by state_id,player_uid
)
select p.state_id,p.player_uid,p.display_nickname,p.nicknames,p.observed_alliances,
  p.verified_aliases,p.verified_alliances,p.is_user_verified,p.evidence_count,p.first_seen,p.last_seen,
  coalesce(o.battle_participant_observations,0) as battle_participant_observations,
  coalesce(o.map_object_observations,0) as map_object_observations,
  coalesce(o.total_observations,0) as total_observations,
  s.player_rank,s.hero_power,s.total_hero_power,s.furnace_level,
  case when s.player_uid is null then 'not_observed' else 'observed' end as profile_stats_status
from public.wos_public_player_profiles p
left join observation_totals o using(state_id,player_uid)
left join public.wos_public_player_profile_stats s using(state_id,player_uid);

create or replace view public.wos_public_alliance_directory
with (security_invoker = true)
as
with membership as (
  select state_id,alliance_tag,count(distinct player_uid)::integer as known_player_count,
    count(distinct player_uid) filter(where is_observed)::integer as observed_player_count,
    count(distinct player_uid) filter(where is_user_verified)::integer as verified_player_count,
    coalesce(sum(evidence_count),0)::integer as membership_observations
  from public.wos_public_player_alliances group by state_id,alliance_tag
)
select a.state_id,a.alliance_tag,coalesce(m.known_player_count,0) as known_player_count,
  coalesce(m.observed_player_count,0) as observed_player_count,
  coalesce(m.verified_player_count,0) as verified_player_count,
  coalesce(m.membership_observations,0) as membership_observations,
  a.evidence_count as alliance_observations,a.first_seen,a.last_seen,
  s.alliance_rank,s.alliance_power,
  case when s.alliance_tag is null then 'not_observed' else 'observed' end as alliance_stats_status
from public.wos_public_alliances a
left join membership m using(state_id,alliance_tag)
left join public.wos_public_alliance_profile_stats s using(state_id,alliance_tag);
grant select on public.wos_public_player_directory,public.wos_public_alliance_directory to anon,authenticated;

-- The stat views run as invokers. Only approved metric columns are selectable;
-- capture IDs, offsets, fingerprints, and raw field diagnostics remain private.
alter view public.wos_public_player_profile_stats set (security_invoker = true);
alter view public.wos_public_alliance_profile_stats set (security_invoker = true);
grant usage on schema wos_intelligence to anon,authenticated;
grant select (state_id,player_uid,player_rank,hero_power,total_hero_power,furnace_level,observed_at,id)
  on wos_intelligence.player_profile_snapshots to anon,authenticated;
grant select (state_id,alliance_tag,alliance_rank,alliance_power,observed_at,id)
  on wos_intelligence.alliance_profile_snapshots to anon,authenticated;
drop policy if exists public_read_player_profile_stats on wos_intelligence.player_profile_snapshots;
create policy public_read_player_profile_stats on wos_intelligence.player_profile_snapshots for select to anon,authenticated using (true);
drop policy if exists public_read_alliance_profile_stats on wos_intelligence.alliance_profile_snapshots;
create policy public_read_alliance_profile_stats on wos_intelligence.alliance_profile_snapshots for select to anon,authenticated using (true);
