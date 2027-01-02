-- Spearo FREE watch sync (Garmin Connect IQ app → Spearo FREE diary).
-- Run once in Supabase → SQL Editor. Safe to run again.
--
-- How pairing works:
--   1. the watch calls watch_pair_start(secret, name) and shows the 6-digit code it gets back;
--   2. the signed-in user types that code on the site → watch_pair_claim(code);
--   3. the watch polls watch_pair_poll(code, secret) and receives its own device token once;
--   4. after each session the watch calls watch_push(token, sid, data) → a new FREE note.
-- The token can only add sessions to its owner's diary. Tokens are stored only as SHA-256 hashes.
-- The watch uses the public anon key, never the service_role key.

create extension if not exists pgcrypto;

create table if not exists public.watch_pairs (
  code        text primary key,
  secret_hash text not null,
  name        text,
  user_id     uuid references auth.users on delete cascade,
  created_at  timestamptz not null default now()
);
alter table public.watch_pairs enable row level security;   -- no policies: reached only through the functions below

create table if not exists public.watch_devices (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users on delete cascade,
  name        text,
  token_hash  text not null unique,
  created_at  timestamptz not null default now(),
  last_seen   timestamptz
);
alter table public.watch_devices enable row level security;
drop policy if exists "own watches read" on public.watch_devices;
create policy "own watches read" on public.watch_devices for select to authenticated using (auth.uid() = user_id);
drop policy if exists "own watches delete" on public.watch_devices;
create policy "own watches delete" on public.watch_devices for delete to authenticated using (auth.uid() = user_id);

create table if not exists public.watch_claim_tries (
  user_id uuid not null references auth.users on delete cascade,
  at      timestamptz not null default now()
);
alter table public.watch_claim_tries enable row level security;
create index if not exists watch_claim_tries_u on public.watch_claim_tries (user_id, at);

-- 1. watch → code
create or replace function public.watch_pair_start(p_secret text, p_name text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare c text;
begin
  if p_secret is null or length(p_secret) < 24 or length(p_secret) > 128 then raise exception 'bad secret'; end if;
  delete from watch_pairs where created_at < now() - interval '15 minutes';
  if (select count(*) from watch_pairs) > 5000 then raise exception 'busy'; end if;
  loop
    c := lpad((floor(random() * 1000000))::int::text, 6, '0');
    exit when not exists (select 1 from watch_pairs where code = c);
  end loop;
  insert into watch_pairs (code, secret_hash, name)
  values (c, encode(digest(p_secret, 'sha256'), 'hex'), left(coalesce(nullif(trim(p_name), ''), 'Garmin'), 40));
  return c;
end $$;

-- 2. signed-in user on the site types the code; returns the watch name, or null for a wrong / expired code
create or replace function public.watch_pair_claim(p_code text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid := auth.uid(); n text;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if (select count(*) from watch_claim_tries where user_id = uid and at > now() - interval '1 hour') >= 10 then
    raise exception 'too many tries';
  end if;
  update watch_pairs set user_id = uid
   where code = trim(p_code) and user_id is null and created_at > now() - interval '15 minutes'
  returning name into n;
  if not found then
    insert into watch_claim_tries (user_id) values (uid);   -- kept: a wrong code returns null instead of raising
    return null;
  end if;
  return n;
end $$;

-- 3. watch polls → its token, exactly once
create or replace function public.watch_pair_poll(p_code text, p_secret text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare p watch_pairs; tok text;
begin
  select * into p from watch_pairs
   where code = p_code and secret_hash = encode(digest(p_secret, 'sha256'), 'hex')
     and created_at > now() - interval '15 minutes';
  if not found then raise exception 'gone'; end if;
  if p.user_id is null then return ''; end if;         -- not typed on the site yet
  tok := encode(gen_random_bytes(32), 'hex');
  insert into watch_devices (user_id, name, token_hash) values (p.user_id, p.name, encode(digest(tok, 'sha256'), 'hex'));
  delete from watch_pairs where code = p_code;
  return tok;
end $$;

-- 4. watch → new FREE note (a repeated push of the same session is ignored)
create or replace function public.watch_push(p_token text, p_sid text, p_data jsonb)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
-- New session → new FREE note. Same p_sid again (contractions corrected on the watch, p_data.upd = true):
-- only cn / c1 of the matching attempts (same ws) are updated; everything else edited on the site is kept.
-- A correction for a note that was deleted on the site does not bring it back.
-- A later pulse curve (upd with hrc) is written when the note has none or a shorter one.
declare d watch_devices; v jsonb; cur jsonb; nb jsonb; bi int; ai int; xb int; xa int; a jsonb; ws jsonb; tgt jsonb; changed boolean := false;
begin
  select * into d from watch_devices where token_hash = encode(digest(p_token, 'sha256'), 'hex');
  if not found then raise exception 'unpaired'; end if;
  if p_sid is null or p_sid !~ '^[A-Za-z0-9_-]{1,40}$' then raise exception 'bad id'; end if;
  if jsonb_typeof(p_data) <> 'object' or pg_column_size(p_data) > 65536 then raise exception 'bad data'; end if;
  if jsonb_typeof(p_data->'blocks') <> 'array' then raise exception 'bad data'; end if;
  update watch_devices set last_seen = now() where id = d.id;
  select data into cur from entries where user_id = d.user_id and id = 'w-' || p_sid for update;
  if not found then
    if coalesce((p_data->>'upd')::boolean, false) then return true; end if;
    v := (p_data - 'upd') || jsonb_build_object('type', 'apnea', 'src', 'watch', 'id', 'w-' || p_sid);
    if not (v ? 'date') then v := v || jsonb_build_object('date', to_char(now(), 'YYYY-MM-DD')); end if;
    insert into entries (user_id, id, data, updated_at) values (d.user_id, 'w-' || p_sid, v, now())
    on conflict (user_id, id) do nothing;
    return true;
  end if;
  nb := coalesce(cur->'blocks', '[]'::jsonb);
  for bi in 0 .. jsonb_array_length(p_data->'blocks') - 1 loop
    for ai in 0 .. coalesce(jsonb_array_length(p_data->'blocks'->bi->'att'), 0) - 1 loop
      a := p_data->'blocks'->bi->'att'->ai; ws := a->'ws';
      if ws is null then continue; end if;
      for xb in 0 .. jsonb_array_length(nb) - 1 loop
        for xa in 0 .. coalesce(jsonb_array_length(nb->xb->'att'), 0) - 1 loop
          if nb->xb->'att'->xa->'ws' = ws then
            tgt := (nb->xb->'att'->xa) - 'cn' - 'c1';
            if coalesce((a->>'cn')::int, 0) > 0 then
              tgt := tgt || jsonb_build_object('cn', least((a->>'cn')::int, 200));
              if a ? 'c1' and jsonb_typeof(a->'c1') = 'number' then tgt := tgt || jsonb_build_object('c1', a->'c1'); end if;
            end if;
            if tgt is distinct from nb->xb->'att'->xa then
              nb := jsonb_set(nb, array[xb::text, 'att', xa::text], tgt); changed := true;
            end if;
          end if;
        end loop;
      end loop;
    end loop;
  end loop;
  -- 2.01.2027: the pulse curve read back from Health ~5 s after the end ({"upd":true,"blocks":[],"hrc":…}) is kept
  -- when the note has no curve yet or a shorter one; a curve edited/kept on the site is never shortened.
  if jsonb_typeof(p_data->'hrc') = 'object' and jsonb_typeof(p_data->'hrc'->'d') = 'array'
     and jsonb_array_length(p_data->'hrc'->'d') <= 20000
     and jsonb_array_length(p_data->'hrc'->'d') > coalesce(case when jsonb_typeof(cur->'hrc'->'d') = 'array'
                                                          then jsonb_array_length(cur->'hrc'->'d') end, 0) then
    cur := jsonb_set(cur, '{hrc}', p_data->'hrc'); changed := true;
  end if;
  if changed then
    update entries set data = jsonb_set(cur, '{blocks}', nb), updated_at = now() where user_id = d.user_id and id = 'w-' || p_sid;
  end if;
  return true;
end $$;

-- History shared between watches: the last sessions recorded by ANY watch of the same account
-- (FREE notes with src = 'watch'), newest first, so every watch can show the same Histórico.
-- Read-only; the token only gives access to its owner's watch notes. Depth curves are left out to keep it small.
create or replace function public.watch_history(p_token text, p_limit int default 30)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare d watch_devices; res jsonb;
begin
  select * into d from watch_devices where token_hash = encode(digest(p_token, 'sha256'), 'hex');
  if not found then raise exception 'unpaired'; end if;
  update watch_devices set last_seen = now() where id = d.id;
  select coalesce(jsonb_agg(x.j order by x.dt desc, x.u desc), '[]'::jsonb) into res from (
    select jsonb_build_object('id', e.id, 'updated_at', e.updated_at,
             'data', jsonb_set(e.data, '{blocks}', coalesce((
               select jsonb_agg(case when b ? 'att' and jsonb_typeof(b->'att') = 'array'
                 then jsonb_set(b, '{att}', coalesce((select jsonb_agg(a - 'dc' - 'dk') from jsonb_array_elements(b->'att') a), '[]'::jsonb))
                 else b end)
               from jsonb_array_elements(case when jsonb_typeof(e.data->'blocks') = 'array' then e.data->'blocks' else '[]'::jsonb end) b), '[]'::jsonb))) as j,
           coalesce(e.data->>'date', '') as dt, e.updated_at as u
    from entries e
    where e.user_id = d.user_id and e.data->>'type' = 'apnea' and e.data->>'src' = 'watch'
    order by coalesce(e.data->>'date', '') desc, e.updated_at desc
    limit greatest(1, least(coalesce(p_limit, 30), 50))
  ) x;
  return res;
end $$;

-- Saved places for "Mar e tempo" on the watch: distinct spot names with coordinates from the owner's
-- hunting diary notes (spot + gps "lat, lon" or a Google Maps link), most used first. Read-only.
create or replace function public.watch_spots(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare d watch_devices; res jsonb;
begin
  select * into d from watch_devices where token_hash = encode(digest(p_token, 'sha256'), 'hex');
  if not found then raise exception 'unpaired'; end if;
  with g as (
    select btrim(e.data->>'spot') as name, coalesce(e.data->>'date', '') as dt,
      coalesce(substring(e.data->>'gps' from '!3d(-?\d{1,2}\.\d+)!4d'), substring(e.data->>'gps' from '@(-?\d{1,2}\.\d+),'), substring(e.data->>'gps' from '(-?\d{1,2}\.\d+)\s*[,;/ ]\s*-?\d{1,3}\.\d+')) as la,
      coalesce(substring(e.data->>'gps' from '!4d(-?\d{1,3}\.\d+)'), substring(e.data->>'gps' from '@-?\d{1,2}\.\d+,(-?\d{1,3}\.\d+)'), substring(e.data->>'gps' from '-?\d{1,2}\.\d+\s*[,;/ ]\s*(-?\d{1,3}\.\d+)')) as lo
    from entries e
    where e.user_id = d.user_id and coalesce(e.data->>'type', '') <> 'apnea'
      and coalesce(btrim(e.data->>'spot'), '') <> '' and coalesce(e.data->>'gps', '') <> ''
  ), s as (
    select lower(name) k, (array_agg(name order by dt desc))[1] as name, count(*) n, max(dt) last,
      (array_agg(la::float order by dt desc))[1] lat, (array_agg(lo::float order by dt desc))[1] lon
    from g where la is not null and lo is not null and abs(la::float) <= 90 and abs(lo::float) <= 180
    group by lower(name)
  )
  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'lat', round(lat::numeric, 4), 'lon', round(lon::numeric, 4), 'n', n) order by n desc, last desc), '[]'::jsonb)
  into res from (select * from s order by n desc, last desc limit 30) s;
  return res;
end $$;

revoke all on function public.watch_pair_start(text, text) from public;
revoke all on function public.watch_pair_claim(text) from public;
revoke all on function public.watch_pair_poll(text, text) from public;
revoke all on function public.watch_push(text, text, jsonb) from public;
grant execute on function public.watch_pair_start(text, text) to anon, authenticated;
grant execute on function public.watch_pair_poll(text, text) to anon, authenticated;
grant execute on function public.watch_push(text, text, jsonb) to anon, authenticated;
grant execute on function public.watch_pair_claim(text) to authenticated;
revoke all on function public.watch_history(text, int) from public;
grant execute on function public.watch_history(text, int) to anon, authenticated;
revoke all on function public.watch_spots(text) from public;
grant execute on function public.watch_spots(text) to anon, authenticated;
