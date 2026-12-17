-- TAL's existing roster is the authoritative first-registration source.
-- Keep the oldest recorded alliance for each Game ID; later cross-alliance
-- rows are treated as temporary transfer duplicates and must not take ownership.
with canonical as (
  select distinct on (game_id)
    game_id, alliance, nickname
  from public.troops_power
  where game_id ~ '^[0-9]{5,12}$'
    and alliance = any (array['ARX','CAT','IDN','VNX','ZXC'])
  order by game_id, created_at asc, id asc
)
insert into public.wos_stats_player_alliance_registry
  (state_id, chief_id, alliance_tag, nickname, first_seen, last_seen)
select 3475, game_id, alliance, nickname, now(), now()
from canonical
on conflict (state_id, chief_id) do update
set alliance_tag = excluded.alliance_tag,
    nickname = coalesce(excluded.nickname, public.wos_stats_player_alliance_registry.nickname);

with cleaned as (
  select s.state_id, s.resource_type, s.resource_key,
    jsonb_agg(m.value order by m.ordinality) filter (
      where m.value is not null and (
        coalesce(m.value->>'chief_id',m.value->>'fid') !~ '^[0-9]{5,12}$'
        or exists (
          select 1 from public.wos_stats_player_alliance_registry r
          where r.state_id=s.state_id
            and r.chief_id=coalesce(m.value->>'chief_id',m.value->>'fid')
            and r.alliance_tag=s.resource_key
        )
      )
    ) as members
  from public.wos_stats_api_snapshots s
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(s.payload->'members')='array' then s.payload->'members' else '[]'::jsonb end
  ) with ordinality as m(value,ordinality)
  where s.state_id=3475 and s.resource_type='alliance'
  group by s.state_id,s.resource_type,s.resource_key
)
update public.wos_stats_api_snapshots s
set payload=jsonb_set(
  jsonb_set(s.payload,'{members}',coalesce(c.members,'[]'::jsonb),true),
  '{member_count}',to_jsonb(jsonb_array_length(coalesce(c.members,'[]'::jsonb))),true
)
from cleaned c
where s.state_id=c.state_id and s.resource_type=c.resource_type and s.resource_key=c.resource_key;
