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
