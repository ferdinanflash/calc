create unique index if not exists capture_sessions_file_sha256_uidx
  on wos_intelligence.capture_sessions (file_sha256)
  where file_sha256 is not null;

create or replace function public.wos_ingest_capture(p_capture jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_capture_id uuid;
  v_records integer := 0;
  v_players integer := 0;
  v_alliances integer := 0;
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
  if v_parser_version is null or v_parser_version <> '1.2.0' then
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
     port_30101_payload_bytes,candidate_record_count,field_counts,parser_version)
  values
    (3475,v_file_name,v_sha,
     greatest(0,coalesce((p_capture->>'packets')::integer,0)),
     greatest(0,coalesce((p_capture->>'tcpFlowCount')::integer,0)),
     greatest(0,coalesce((p_capture->>'port30101PayloadBytes')::bigint,0)),
     jsonb_array_length(coalesce(p_capture->'records','[]'::jsonb)),
     coalesce(p_capture->'fieldCounts','{}'::jsonb),v_parser_version)
  on conflict (file_sha256) where file_sha256 is not null
  do update set source_file_name=excluded.source_file_name,
    packet_count=excluded.packet_count,tcp_flow_count=excluded.tcp_flow_count,
    port_30101_payload_bytes=excluded.port_30101_payload_bytes,
    candidate_record_count=excluded.candidate_record_count,
    field_counts=excluded.field_counts,parser_version=excluded.parser_version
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
    'allianceObservationsInserted',v_alliances);
end;
$$;

revoke all on function public.wos_ingest_capture(jsonb) from public, anon, authenticated;
grant execute on function public.wos_ingest_capture(jsonb) to service_role;
