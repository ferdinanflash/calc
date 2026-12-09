-- Allow public directory views to run as invokers without exposing private capture metadata.
alter view public.wos_public_player_profile_stats set (security_invoker = true);
alter view public.wos_public_alliance_profile_stats set (security_invoker = true);
grant usage on schema wos_intelligence to anon,authenticated;
grant select (state_id,player_uid,player_rank,hero_power,total_hero_power,furnace_level,observed_at,id)
  on wos_intelligence.player_profile_snapshots to anon,authenticated;
grant select (state_id,alliance_tag,alliance_rank,alliance_power,observed_at,id)
  on wos_intelligence.alliance_profile_snapshots to anon,authenticated;
drop policy if exists public_read_player_profile_stats on wos_intelligence.player_profile_snapshots;
create policy public_read_player_profile_stats on wos_intelligence.player_profile_snapshots
  for select to anon,authenticated using (true);
drop policy if exists public_read_alliance_profile_stats on wos_intelligence.alliance_profile_snapshots;
create policy public_read_alliance_profile_stats on wos_intelligence.alliance_profile_snapshots
  for select to anon,authenticated using (true);
