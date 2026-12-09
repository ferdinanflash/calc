-- User-confirmed identity correction for State 3475.
-- Keep packet-derived observations unchanged; this table records owner-provided verification.
create table if not exists wos_intelligence.verified_player_identities (
  id uuid primary key default gen_random_uuid(),
  state_id integer not null,
  player_uid bigint not null,
  nickname text not null,
  alliance_tag text,
  verification_source text not null default 'user_confirmed',
  verified_at timestamptz not null default now(),
  unique (state_id, player_uid)
);
alter table wos_intelligence.verified_player_identities enable row level security;
revoke all on table wos_intelligence.verified_player_identities from public, anon, authenticated;
grant select, insert, update, delete on table wos_intelligence.verified_player_identities to service_role;

create or replace function wos_intelligence.republish_verified_players()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  insert into public.wos_public_players
    (state_id, player_uid, nickname, alliance_tag, evidence_count, evidence_types, first_seen, last_seen)
  select v.state_id, v.player_uid, v.nickname, v.alliance_tag, 1,
    array[v.verification_source], v.verified_at, v.verified_at
  from wos_intelligence.verified_player_identities v
  on conflict (coalesce(state_id,-1), player_uid, coalesce(nickname,''), coalesce(alliance_tag,''))
  do update set evidence_types = array(
    select distinct unnest(public.wos_public_players.evidence_types || excluded.evidence_types)
  ),
  last_seen = greatest(public.wos_public_players.last_seen, excluded.last_seen);
  return null;
end;
$$;

drop trigger if exists republish_verified_players_after_projection_rebuild
  on public.wos_public_players;
create trigger republish_verified_players_after_projection_rebuild
after delete on public.wos_public_players
for each statement execute function wos_intelligence.republish_verified_players();

insert into wos_intelligence.verified_player_identities
  (state_id, player_uid, nickname, alliance_tag, verification_source)
values (3475, 581651105, 'ACĒ', 'IDN', 'user_confirmed')
on conflict (state_id, player_uid) do update
set nickname = excluded.nickname,
    alliance_tag = excluded.alliance_tag,
    verification_source = excluded.verification_source,
    verified_at = now();

insert into public.wos_public_players
  (state_id, player_uid, nickname, alliance_tag, evidence_count, evidence_types, first_seen, last_seen)
values (3475, 581651105, 'ACĒ', 'IDN', 1, array['user_confirmed'], now(), now())
on conflict (coalesce(state_id,-1), player_uid, coalesce(nickname,''), coalesce(alliance_tag,''))
do update set evidence_types = array(
  select distinct unnest(public.wos_public_players.evidence_types || excluded.evidence_types)
),
last_seen = now();
