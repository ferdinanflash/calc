-- Applied to Supabase as migration: wos_intelligence_initial_schema
-- Internal-only schema. Never expose service_role or secret keys in the static frontend.
create schema if not exists wos_intelligence;
revoke all on schema wos_intelligence from public, anon, authenticated;
grant usage on schema wos_intelligence to service_role;

create table if not exists wos_intelligence.capture_sessions (
  id uuid primary key default gen_random_uuid(),
  state_id integer,
  source_file_name text not null,
  file_sha256 text,
  captured_at timestamptz,
  packet_count integer not null default 0 check (packet_count >= 0),
  tcp_flow_count integer not null default 0 check (tcp_flow_count >= 0),
  port_30101_payload_bytes bigint not null default 0 check (port_30101_payload_bytes >= 0),
  candidate_record_count integer not null default 0 check (candidate_record_count >= 0),
  field_counts jsonb not null default '{}'::jsonb,
  parser_version text not null,
  created_at timestamptz not null default now()
);

create table if not exists wos_intelligence.battle_record_candidates (
  id uuid primary key default gen_random_uuid(),
  capture_id uuid not null references wos_intelligence.capture_sessions(id) on delete cascade,
  record_fingerprint text not null,
  battlefield_id text,
  battle_type integer,
  result integer,
  side integer,
  attacker_uid bigint,
  defender_uid bigint,
  attacker_state_id integer,
  defender_state_id integer,
  attacker_nickname text,
  defender_nickname text,
  attacker_alliance text,
  defender_alliance text,
  field_coverage jsonb not null default '[]'::jsonb,
  source_offset bigint,
  observed_at timestamptz not null default now(),
  unique (capture_id, record_fingerprint)
);

create index if not exists battle_record_candidates_capture_idx
  on wos_intelligence.battle_record_candidates (capture_id);
create index if not exists battle_record_candidates_players_idx
  on wos_intelligence.battle_record_candidates (attacker_uid, defender_uid);
create index if not exists battle_record_candidates_battlefield_idx
  on wos_intelligence.battle_record_candidates (battlefield_id);

alter table wos_intelligence.capture_sessions enable row level security;
alter table wos_intelligence.battle_record_candidates enable row level security;
revoke all on all tables in schema wos_intelligence from public, anon, authenticated;
grant select, insert, update, delete on all tables in schema wos_intelligence to service_role;
alter default privileges in schema wos_intelligence
  grant select, insert, update, delete on tables to service_role;


-- Limited identity evidence extracted from parsed game maps.
-- These are observations, not canonical profiles or complete alliance rosters.
create table if not exists wos_intelligence.player_observations (
  id uuid primary key default gen_random_uuid(),
  capture_id uuid not null references wos_intelligence.capture_sessions(id) on delete cascade,
  state_id integer,
  player_uid bigint not null,
  nickname text,
  alliance_tag text,
  evidence_type text not null check (evidence_type in ('battle_participant','map_object')),
  source_offset bigint,
  observed_at timestamptz not null default now(),
  observation_fingerprint text not null,
  unique (capture_id, observation_fingerprint)
);
create index if not exists player_observations_uid_idx
  on wos_intelligence.player_observations (player_uid, state_id);
create index if not exists player_observations_alliance_idx
  on wos_intelligence.player_observations (state_id, alliance_tag);

create table if not exists wos_intelligence.alliance_observations (
  id uuid primary key default gen_random_uuid(),
  capture_id uuid not null references wos_intelligence.capture_sessions(id) on delete cascade,
  state_id integer not null,
  alliance_tag text not null,
  evidence_type text not null default 'battle_participant',
  source_offset bigint,
  observed_at timestamptz not null default now(),
  observation_fingerprint text not null,
  unique (capture_id, observation_fingerprint)
);
create index if not exists alliance_observations_state_idx
  on wos_intelligence.alliance_observations (state_id, alliance_tag);

alter table wos_intelligence.player_observations enable row level security;
alter table wos_intelligence.alliance_observations enable row level security;
revoke all on all tables in schema wos_intelligence from public, anon, authenticated;
grant select, insert, update, delete on all tables in schema wos_intelligence to service_role;
alter default privileges in schema wos_intelligence
  grant select, insert, update, delete on tables to service_role;


-- Sanitized public read-only projection for the static CALC frontend.
-- Only observed game identity fields are published; no capture IDs or packet offsets.
create table if not exists public.wos_public_players (
  id uuid primary key default gen_random_uuid(),
  state_id integer,
  player_uid bigint not null,
  nickname text,
  alliance_tag text,
  evidence_count integer not null default 1 check (evidence_count > 0),
  evidence_types text[] not null default '{}',
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create unique index if not exists wos_public_players_identity_uidx
  on public.wos_public_players
  (coalesce(state_id,-1), player_uid, coalesce(nickname,''), coalesce(alliance_tag,''));
create index if not exists wos_public_players_search_idx
  on public.wos_public_players (state_id, alliance_tag, nickname);

create table if not exists public.wos_public_alliances (
  id uuid primary key default gen_random_uuid(),
  state_id integer not null,
  alliance_tag text not null,
  evidence_count integer not null default 1 check (evidence_count > 0),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  unique (state_id, alliance_tag)
);

alter table public.wos_public_players enable row level security;
alter table public.wos_public_alliances enable row level security;
drop policy if exists "Public can read WoS player observations" on public.wos_public_players;
create policy "Public can read WoS player observations"
  on public.wos_public_players for select to anon, authenticated using (true);
drop policy if exists "Public can read WoS alliance observations" on public.wos_public_alliances;
create policy "Public can read WoS alliance observations"
  on public.wos_public_alliances for select to anon, authenticated using (true);
revoke all on table public.wos_public_players, public.wos_public_alliances from public, anon, authenticated;
grant select on table public.wos_public_players, public.wos_public_alliances to anon, authenticated;
grant select, insert, update, delete on table public.wos_public_players, public.wos_public_alliances to service_role;
