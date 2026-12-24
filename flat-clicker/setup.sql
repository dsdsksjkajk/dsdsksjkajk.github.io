-- Flat Clicker: run once in Supabase (same project as Idle MMO).
-- SQL Editor -> New query -> paste all of this -> Run. Safe to run again.
-- It only adds things that start with flat_clicker_. Idle MMO and the art wall are not touched.

-- 1) Saves: each player can only read and write their own
create table if not exists public.flat_clicker_saves (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  data       jsonb       not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint flat_clicker_save_size check (pg_column_size(data) < 100000)
);
alter table public.flat_clicker_saves enable row level security;
drop policy if exists "fc own select" on public.flat_clicker_saves;
drop policy if exists "fc own insert" on public.flat_clicker_saves;
drop policy if exists "fc own update" on public.flat_clicker_saves;
create policy "fc own select" on public.flat_clicker_saves for select to authenticated using (auth.uid() = user_id);
create policy "fc own insert" on public.flat_clicker_saves for insert to authenticated with check (auth.uid() = user_id);
create policy "fc own update" on public.flat_clicker_saves for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
revoke all on public.flat_clicker_saves from anon, authenticated;
grant select, insert, update on public.flat_clicker_saves to authenticated;

-- 2) Players (hiscores + who is online), chat and bans: nobody touches these directly, only through the functions below
create table if not exists public.flat_clicker_players (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  username text             not null,
  level    integer          not null default 0,
  coins    double precision not null default 0,
  bosses   integer          not null default 0,
  quests   integer          not null default 0,
  zone     integer          not null default 0,
  pet      integer          not null default -1,
  look     jsonb            not null default '[]'::jsonb,
  seen_at  timestamptz      not null default now()
);
-- best minigame scores (added 24 Dec 2026)
alter table public.flat_clicker_players add column if not exists mine integer not null default 0;
alter table public.flat_clicker_players add column if not exists cook integer not null default 0;
alter table public.flat_clicker_players add column if not exists raids integer not null default 0;
create index if not exists flat_clicker_players_seen_idx on public.flat_clicker_players (seen_at desc);
create table if not exists public.flat_clicker_chat (
  id         bigint generated always as identity primary key,
  user_id    uuid        not null references auth.users(id) on delete cascade,
  username   text        not null,
  body       text        not null check (char_length(body) between 1 and 80),
  created_at timestamptz not null default now()
);
create index if not exists flat_clicker_chat_user_idx on public.flat_clicker_chat (user_id, created_at desc);
create table if not exists public.flat_clicker_bans (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.flat_clicker_players enable row level security;
alter table public.flat_clicker_chat    enable row level security;
alter table public.flat_clicker_bans    enable row level security;
revoke all on public.flat_clicker_players, public.flat_clicker_chat, public.flat_clicker_bans from anon, authenticated;

-- The name comes from the login the site made (u_<name>@dsdsksjkajk.github.io), not from the profile, which players can edit.
-- The profile is only used for upper/lower case, and only when it is the same name.
create or replace function public.flat_clicker_name() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when lower(u.raw_user_meta_data->>'username') = n.name then u.raw_user_meta_data->>'username' else n.name end
    from auth.users u, lateral (select substring(lower(u.email) from '^u_([a-z0-9_]{3,20})@dsdsksjkajk\.github\.io$') as name) n
    where u.id = auth.uid() and n.name is not null), 'player')
$$;

-- Turns anything the browser sends into a safe number
create or replace function public.flat_clicker_num(v jsonb, top double precision) returns double precision
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(v) = 'number' then greatest(0, least(top, (v #>> '{}')::numeric::double precision)) else 0 end
$$;

-- 3) Called every few seconds: "I am here", and get back who else is, plus new chat
create or replace function public.flat_clicker_sync(p jsonb, after_id bigint default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); nm text; lk jsonb; res jsonb;
begin
  if me is null then raise exception 'Not logged in'; end if;
  if exists (select 1 from public.flat_clicker_bans where user_id = me) then raise exception 'You are banned from playing online'; end if;
  nm := public.flat_clicker_name();
  lk := case when jsonb_typeof(p->'look') = 'array' and pg_column_size(p->'look') < 200 then p->'look' else '[]'::jsonb end;
  insert into public.flat_clicker_players as t (user_id, username, level, coins, bosses, quests, mine, cook, raids, zone, pet, look, seen_at)
  values (me, nm,
    public.flat_clicker_num(p->'level', 1000000)::int, public.flat_clicker_num(p->'coins', 1e300),
    public.flat_clicker_num(p->'bosses', 100000000)::int, public.flat_clicker_num(p->'quests', 1000)::int,
    public.flat_clicker_num(p->'mine', 100)::int, public.flat_clicker_num(p->'cook', 200)::int, public.flat_clicker_num(p->'raids', 1000000)::int,
    public.flat_clicker_num(p->'zone', 100)::int,
    case when jsonb_typeof(p->'pet') = 'number' and (p->>'pet')::numeric >= 0 then public.flat_clicker_num(p->'pet', 1000)::int else -1 end,
    lk, now())
  on conflict (user_id) do update set username = excluded.username, level = excluded.level, coins = excluded.coins,
    bosses = excluded.bosses, quests = excluded.quests, mine = excluded.mine, cook = excluded.cook, raids = excluded.raids, zone = excluded.zone, pet = excluded.pet, look = excluded.look, seen_at = now()
    where t.seen_at < now() - interval '2 seconds';
  select jsonb_build_object(
    'online', (select count(*) from public.flat_clicker_players where seen_at > now() - interval '25 seconds'),
    'players', coalesce((select jsonb_agg(jsonb_build_object('id', left(md5(q.user_id::text), 12), 'name', q.username, 'level', q.level, 'look', q.look, 'pet', q.pet))
      from (select * from public.flat_clicker_players where seen_at > now() - interval '25 seconds' and user_id <> me
            order by (zone = public.flat_clicker_num(p->'zone', 100)::int) desc, seen_at desc limit 8) q), '[]'::jsonb),
    'chat', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.username, 'body', c.body) order by c.id)
      from (select * from public.flat_clicker_chat where id > after_id order by id desc limit 15) c), '[]'::jsonb)
  ) into res;
  return res;
end $$;

-- 4) Send a chat line: one every 2 seconds, 80 characters
create or replace function public.flat_clicker_say(body text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); t text := btrim(regexp_replace(coalesce(body, ''), '[[:cntrl:]]+', ' ', 'g'));
begin
  if me is null then raise exception 'Not logged in'; end if;
  if exists (select 1 from public.flat_clicker_bans where user_id = me) then raise exception 'You are banned from playing online'; end if;
  if t = '' then return; end if;
  perform pg_advisory_xact_lock(hashtext('fc' || me::text));
  if exists (select 1 from public.flat_clicker_chat where user_id = me and created_at > now() - interval '2 seconds') then
    raise exception 'Slow down a little';
  end if;
  insert into public.flat_clicker_chat (user_id, username, body) values (me, public.flat_clicker_name(), left(t, 80));
  delete from public.flat_clicker_chat where id < (select max(id) - 500 from public.flat_clicker_chat);
end $$;

-- 5) Hiscores: anyone can look, even without logging in
create or replace function public.flat_clicker_hiscores(kind text default 'level') returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', q.username, 'score', q.score, 'kind', kind) order by q.score desc, q.username), '[]'::jsonb)
  from (select username, case kind when 'coins' then coins when 'bosses' then bosses when 'quests' then quests when 'mine' then mine when 'cook' then cook when 'raids' then raids else level end as score
        from public.flat_clicker_players p
        where not exists (select 1 from public.flat_clicker_bans b where b.user_id = p.user_id)
        order by 2 desc, 1 limit 25) q
  where q.score > 0
$$;

-- 6) World boss: a new one every 15 minutes, for 3 minutes, with health shared by everyone fighting.
--    The time decides which one it is, so nothing has to run in the background.
create table if not exists public.flat_clicker_raid_hits (
  event    bigint      not null,
  user_id  uuid        not null references auth.users(id) on delete cascade,
  username text        not null,
  dmg      integer     not null default 0,
  last_at  timestamptz not null default now(),
  primary key (event, user_id)
);
create table if not exists public.flat_clicker_raids (
  event   bigint primary key,
  dead_at timestamptz not null default now()
);
alter table public.flat_clicker_raid_hits enable row level security;
alter table public.flat_clicker_raids     enable row level security;
revoke all on public.flat_clicker_raid_hits, public.flat_clicker_raids from anon, authenticated;

create or replace function public.flat_clicker_raid(hits integer default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid(); t double precision := extract(epoch from now()); ev bigint := floor(extract(epoch from now()) / 900);
  gone boolean; fighters integer; total bigint; hp_max bigint; n integer := least(greatest(coalesce(hits, 0), 0), 400);
begin
  if me is null then raise exception 'Not logged in'; end if;
  if exists (select 1 from public.flat_clicker_bans where user_id = me) then raise exception 'You are banned from playing online'; end if;
  gone := exists (select 1 from public.flat_clicker_raids where event = ev);
  if n > 0 and not gone and t - ev * 900 < 182 then
    -- nobody can do more than 60 damage a second, whatever their browser says
    insert into public.flat_clicker_raid_hits as h (event, user_id, username, dmg) values (ev, me, public.flat_clicker_name(), least(n, 60))
    on conflict (event, user_id) do update
      set dmg = h.dmg + least(n, (60 * extract(epoch from now() - h.last_at))::integer), last_at = now();
    delete from public.flat_clicker_raid_hits where event < ev - 100;
    delete from public.flat_clicker_raids where event < ev - 100;
  end if;
  -- 900 health for each person who is fighting right now
  select count(*) filter (where last_at > now() - interval '12 seconds'), coalesce(sum(dmg), 0) into fighters, total
    from public.flat_clicker_raid_hits where event = ev;
  hp_max := 900 * greatest(fighters, 1);
  if not gone and total >= hp_max then
    insert into public.flat_clicker_raids (event) values (ev) on conflict do nothing;
    gone := true;
  end if;
  return jsonb_build_object('event', ev, 'clock', t, 'left', greatest(0, 180 - (t - ev * 900)), 'max', hp_max,
    'hp', case when gone then 0 else greatest(0, hp_max - total) end, 'dead', gone, 'count', greatest(fighters, 1),
    'me', coalesce((select dmg from public.flat_clicker_raid_hits where event = ev and user_id = me), 0),
    'top', coalesce((select jsonb_agg(jsonb_build_object('name', q.username, 'dmg', q.dmg, 'me', q.user_id = me) order by q.dmg desc)
      from (select * from public.flat_clicker_raid_hits where event = ev order by dmg desc limit 6) q), '[]'::jsonb));
end $$;

revoke all on function public.flat_clicker_name(), public.flat_clicker_num(jsonb, double precision), public.flat_clicker_sync(jsonb, bigint),
  public.flat_clicker_say(text), public.flat_clicker_hiscores(text), public.flat_clicker_raid(integer) from public, anon, authenticated;
grant usage on schema public to anon, authenticated;
grant execute on function public.flat_clicker_sync(jsonb, bigint), public.flat_clicker_say(text), public.flat_clicker_raid(integer) to authenticated;
grant execute on function public.flat_clicker_hiscores(text) to anon, authenticated;

-- make Supabase's API notice the changes right away
notify pgrst, 'reload schema';
