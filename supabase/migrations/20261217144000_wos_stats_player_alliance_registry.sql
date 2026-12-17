create table if not exists public.wos_stats_player_alliance_registry (
  state_id integer not null,
  chief_id text not null,
  alliance_tag text not null,
  nickname text,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (state_id, chief_id),
  constraint wos_stats_player_alliance_registry_chief_id_check
    check (chief_id ~ '^[0-9]{5,12}$'),
  constraint wos_stats_player_alliance_registry_tag_check
    check (alliance_tag = any (array['ARX','CAT','IDN','VNX','ZXC']))
);

alter table public.wos_stats_player_alliance_registry enable row level security;
revoke all on public.wos_stats_player_alliance_registry from anon, authenticated;
grant all on public.wos_stats_player_alliance_registry to service_role;

-- Backfill the first known alliance for each existing Game ID.
-- Fixed tag order makes legacy duplicates resolve consistently.
insert into public.wos_stats_player_alliance_registry
  (state_id, chief_id, alliance_tag, nickname, first_seen, last_seen)
select distinct on (s.state_id, coalesce(m->>'chief_id', m->>'fid'))
  s.state_id,
  coalesce(m->>'chief_id', m->>'fid'),
  s.resource_key,
  nullif(m->>'nick_name', ''),
  s.synced_at,
  s.synced_at
from public.wos_stats_api_snapshots s
cross join lateral jsonb_array_elements(
  case when jsonb_typeof(s.payload->'members') = 'array'
       then s.payload->'members' else '[]'::jsonb end
) m
where s.resource_type = 'alliance'
  and s.state_id = 3475
  and s.resource_key = any (array['ARX','CAT','IDN','VNX','ZXC'])
  and coalesce(m->>'chief_id', m->>'fid') ~ '^[0-9]{5,12}$'
order by s.state_id, coalesce(m->>'chief_id', m->>'fid'),
  array_position(array['ARX','CAT','IDN','VNX','ZXC'], s.resource_key);
