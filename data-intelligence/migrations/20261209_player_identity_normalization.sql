-- Normalize player identities by stable (state_id, player_uid).
-- Keep raw observations unchanged; aliases and alliance memberships remain evidence records.

create table if not exists wos_intelligence.verified_player_aliases (
  id uuid primary key default gen_random_uuid(),
  state_id integer not null,
  player_uid bigint not null,
  nickname text not null,
  verification_source text not null default 'user_confirmed',
  verified_at timestamptz not null default now(),
  unique (state_id, player_uid, nickname)
);
create index if not exists verified_player_aliases_uid_idx
  on wos_intelligence.verified_player_aliases (state_id, player_uid);

create table if not exists wos_intelligence.verified_player_alliances (
  id uuid primary key default gen_random_uuid(),
  state_id integer not null,
  player_uid bigint not null,
  alliance_tag text not null,
  verification_source text not null default 'user_confirmed',
  verified_at timestamptz not null default now(),
  unique (state_id, player_uid, alliance_tag)
);
create index if not exists verified_player_alliances_uid_idx
  on wos_intelligence.verified_player_alliances (state_id, player_uid);

alter table wos_intelligence.verified_player_aliases enable row level security;
alter table wos_intelligence.verified_player_alliances enable row level security;
revoke all on table wos_intelligence.verified_player_aliases,
  wos_intelligence.verified_player_alliances from public, anon, authenticated;
grant select, insert, update, delete on table wos_intelligence.verified_player_aliases,
  wos_intelligence.verified_player_alliances to service_role;

create table if not exists public.wos_public_player_profiles (
  state_id integer not null,
  player_uid bigint not null,
  display_nickname text,
  nicknames text[] not null default '{}',
  observed_alliances text[] not null default '{}',
  verified_aliases text[] not null default '{}',
  verified_alliances text[] not null default '{}',
  is_user_verified boolean not null default false,
  evidence_count integer not null default 0 check (evidence_count >= 0),
  first_seen timestamptz,
  last_seen timestamptz,
  primary key (state_id, player_uid)
);
create index if not exists wos_public_player_profiles_search_idx
  on public.wos_public_player_profiles (state_id, display_nickname);

create table if not exists public.wos_public_player_alliances (
  state_id integer not null,
  player_uid bigint not null,
  alliance_tag text not null,
  is_observed boolean not null default false,
  is_user_verified boolean not null default false,
  evidence_count integer not null default 0 check (evidence_count >= 0),
  first_seen timestamptz,
  last_seen timestamptz,
  primary key (state_id, player_uid, alliance_tag)
);
create index if not exists wos_public_player_alliances_tag_idx
  on public.wos_public_player_alliances (state_id, alliance_tag);

alter table public.wos_public_player_profiles enable row level security;
alter table public.wos_public_player_alliances enable row level security;
drop policy if exists "Public can read normalized WoS player profiles" on public.wos_public_player_profiles;
create policy "Public can read normalized WoS player profiles"
  on public.wos_public_player_profiles for select to anon, authenticated using (true);
drop policy if exists "Public can read normalized WoS player alliances" on public.wos_public_player_alliances;
create policy "Public can read normalized WoS player alliances"
  on public.wos_public_player_alliances for select to anon, authenticated using (true);
revoke all on table public.wos_public_player_profiles,
  public.wos_public_player_alliances from public, anon, authenticated;
grant select on table public.wos_public_player_profiles,
  public.wos_public_player_alliances to anon, authenticated;
grant select, insert, update, delete on table public.wos_public_player_profiles,
  public.wos_public_player_alliances to service_role;

insert into wos_intelligence.verified_player_identities
  (state_id, player_uid, nickname, alliance_tag, verification_source)
values (3475, 144877615, 'ACĒ', null, 'user_confirmed')
on conflict (state_id, player_uid) do update
set nickname = excluded.nickname,
    verification_source = excluded.verification_source,
    verified_at = now();

insert into wos_intelligence.verified_player_aliases
  (state_id, player_uid, nickname, verification_source)
values
  (3475, 144877615, 'ACE MART', 'user_confirmed'),
  (3475, 144877615, 'Kukuruyuk', 'user_confirmed'),
  (3475, 144877615, 'ACĒ', 'user_confirmed'),
  (3475, 144877615, 'ACĒ #JOIN 3475', 'user_confirmed'),
  (3475, 581651105, 'ACĒ', 'user_confirmed')
on conflict (state_id, player_uid, nickname) do update
set verification_source = excluded.verification_source,
    verified_at = now();

insert into wos_intelligence.verified_player_alliances
  (state_id, player_uid, alliance_tag, verification_source)
values
  (3475, 144877615, 'ARX', 'user_confirmed'),
  (3475, 144877615, 'IDN', 'user_confirmed'),
  (3475, 581651105, 'IDN', 'user_confirmed')
on conflict (state_id, player_uid, alliance_tag) do update
set verification_source = excluded.verification_source,
    verified_at = now();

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
      array_agg(distinct nickname order by nickname) filter (where nickname is not null) as nicknames,
      array_agg(distinct alliance_tag order by alliance_tag) filter (where alliance_tag is not null) as alliances,
      count(*)::integer as evidence_count,
      min(observed_at) as first_seen,
      max(observed_at) as last_seen
    from wos_intelligence.player_observations
    where state_id is not null
    group by state_id, player_uid
  ),
  identities as (
    select state_id, player_uid, nickname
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
          select array_agg(a.nickname order by a.nickname)
          from wos_intelligence.verified_player_aliases a
          where a.state_id = k.state_id and a.player_uid = k.player_uid
        ), '{}'::text[])
      ) as n
      where n is not null order by n
    ) as nicknames,
    coalesce(o.alliances, '{}'::text[]) as observed_alliances,
    coalesce((
      select array_agg(a.nickname order by a.nickname)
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
