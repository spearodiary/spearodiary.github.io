-- Garmin Connect link (Spearo FREE): Garmin pushes new activities to the Edge Function "garmin",
-- which stores the .FIT files here; the site reads them, imports them with its own FIT parser
-- and marks them done. Run once in Supabase → SQL Editor. Safe to run again.

-- One Garmin account per Spearo Diary user. Tokens are only readable by the Edge Function
-- (service role): no RLS policy gives users access to this table.
create table if not exists public.garmin_links (
  user_id uuid primary key references auth.users(id) on delete cascade,
  garmin_uid text unique not null,
  access_token text not null,
  refresh_token text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.garmin_links enable row level security;

-- Short-lived OAuth (PKCE) state while the user is on Garmin's consent page.
create table if not exists public.garmin_oauth (
  state text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  verifier text not null,
  back text,
  created_at timestamptz not null default now()
);
alter table public.garmin_oauth enable row level security;

-- Activities received from Garmin, waiting for the site to import them.
create table if not exists public.garmin_inbox (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  summary_id text not null,
  activity_type text,
  name text,
  start_ts bigint,
  fit text,                -- the .FIT file, base64
  done boolean not null default false,
  created_at timestamptz not null default now(),
  unique (user_id, summary_id)
);
-- 'free' (Apnea / Pool Apnea → Spearo FREE) or 'hunt' (Apnea Hunt → spearfishing diary)
alter table public.garmin_inbox add column if not exists kind text;
alter table public.garmin_inbox enable row level security;
drop policy if exists "inbox own read" on public.garmin_inbox;
create policy "inbox own read" on public.garmin_inbox for select using (auth.uid() = user_id);
drop policy if exists "inbox own update" on public.garmin_inbox;
create policy "inbox own update" on public.garmin_inbox for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "inbox own delete" on public.garmin_inbox;
create policy "inbox own delete" on public.garmin_inbox for delete using (auth.uid() = user_id);
create index if not exists garmin_inbox_todo on public.garmin_inbox (user_id) where not done;

-- What the site may know about the link (never the tokens).
create or replace function public.garmin_status()
returns json language sql security definer set search_path = public as $$
  select json_build_object('linked', exists(select 1 from garmin_links where user_id = auth.uid()),
    'since', (select created_at from garmin_links where user_id = auth.uid()),
    'pending', (select count(*) from garmin_inbox where user_id = auth.uid() and not done));
$$;
revoke all on function public.garmin_status() from public, anon;
grant execute on function public.garmin_status() to authenticated;

-- Imported files are not kept: clear the file body once the site has imported it.
create or replace function public.garmin_inbox_clear()
returns trigger language plpgsql as $$
begin
  if new.done and not old.done then new.fit := null; end if;
  return new;
end $$;
drop trigger if exists garmin_inbox_clear on public.garmin_inbox;
create trigger garmin_inbox_clear before update on public.garmin_inbox
  for each row execute function public.garmin_inbox_clear();
