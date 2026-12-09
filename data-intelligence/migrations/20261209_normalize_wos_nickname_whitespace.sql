-- Normalize whitespace variants in player nicknames while preserving raw observations.
create or replace function wos_intelligence.refresh_public_player_profiles()
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  delete from public.wos_public_player_profiles where true;
  insert into public.wos_public_player_profiles
    (state_id, player_uid, display_nickname, nicknames, observed_alliances,
     verified_aliases, verified_alliances, is_user_verified, evidence_count,
     first_seen, last_seen)
  with observed as (
    select state_id, player_uid,
      array_agg(
        distinct regexp_replace(btrim(replace(nickname, chr(160), ' ')), '[[:space:]]+', ' ', 'g')
        order by regexp_replace(btrim(replace(nickname, chr(160), ' ')), '[[:space:]]+', ' ', 'g')
      ) filter (where nickname is not null and btrim(nickname) <> '') as nicknames,
      array_agg(distinct alliance_tag order by alliance_tag) filter (where alliance_tag is not null) as alliances,
      count(*)::integer as evidence_count,
      min(observed_at) as first_seen,
      max(observed_at) as last_seen
    from wos_intelligence.player_observations
    where state_id is not null
    group by state_id, player_uid
  ),
  identities as (
    select state_id, player_uid,
      regexp_replace(btrim(replace(nickname, chr(160), ' ')), '[[:space:]]+', ' ', 'g') as nickname
    from wos_intelligence.verified_player_identities
  ),
  keys as (
    select state_id, player_uid from observed
    union
    select state_id, player_uid from identities
  )
  select k.state_id, k.player_uid,
    coalesce(i.nickname, o.nicknames[1]) as display_nickname,
    array(
      select distinct n
      from unnest(
        coalesce(o.nicknames, '{}'::text[]) ||
        coalesce((
          select array_agg(
            distinct regexp_replace(btrim(replace(a.nickname, chr(160), ' ')), '[[:space:]]+', ' ', 'g')
            order by regexp_replace(btrim(replace(a.nickname, chr(160), ' ')), '[[:space:]]+', ' ', 'g')
          )
          from wos_intelligence.verified_player_aliases a
          where a.state_id = k.state_id and a.player_uid = k.player_uid
        ), '{}'::text[])
      ) as n
      where n is not null order by n
    ) as nicknames,
    coalesce(o.alliances, '{}'::text[]) as observed_alliances,
    coalesce((
      select array_agg(
        distinct regexp_replace(btrim(replace(a.nickname, chr(160), ' ')), '[[:space:]]+', ' ', 'g')
        order by regexp_replace(btrim(replace(a.nickname, chr(160), ' ')), '[[:space:]]+', ' ', 'g')
      )
      from wos_intelligence.verified_player_aliases a
      where a.state_id = k.state_id and a.player_uid = k.player_uid
    ), '{}'::text[]) as verified_aliases,
    coalesce((
      select array_agg(a.alliance_tag order by a.alliance_tag)
      from wos_intelligence.verified_player_alliances a
      where a.state_id = k.state_id and a.player_uid = k.player_uid
    ), '{}'::text[]) as verified_alliances,
    (i.player_uid is not null) as is_user_verified,
    coalesce(o.evidence_count, 0),
    o.first_seen, o.last_seen
  from keys k
  left join observed o using (state_id, player_uid)
  left join identities i using (state_id, player_uid);

  delete from public.wos_public_player_alliances where true;
  insert into public.wos_public_player_alliances
    (state_id, player_uid, alliance_tag, is_observed, is_user_verified,
     evidence_count, first_seen, last_seen)
  with observed as (
    select state_id, player_uid, alliance_tag, count(*)::integer as evidence_count,
      min(observed_at) as first_seen, max(observed_at) as last_seen
    from wos_intelligence.player_observations
    where state_id is not null and alliance_tag is not null
    group by state_id, player_uid, alliance_tag
  ),
  combined as (
    select state_id, player_uid, alliance_tag, true as is_observed,
      false as is_user_verified, evidence_count, first_seen, last_seen
    from observed
    union all
    select state_id, player_uid, alliance_tag, false, true, 0, verified_at, verified_at
    from wos_intelligence.verified_player_alliances
  )
  select state_id, player_uid, alliance_tag,
    bool_or(is_observed), bool_or(is_user_verified),
    sum(evidence_count)::integer, min(first_seen), max(last_seen)
  from combined
  group by state_id, player_uid, alliance_tag;
end;
$$;

revoke all on function wos_intelligence.refresh_public_player_profiles() from public, anon, authenticated;
grant execute on function wos_intelligence.refresh_public_player_profiles() to service_role;
select wos_intelligence.refresh_public_player_profiles();
