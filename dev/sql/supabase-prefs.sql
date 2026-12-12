-- User preferences shared by the website and the watch (private: only the owner can read them, "own profile" policy).
-- prefs.fw = {w: wind limit in knots, v: wave height m, p: wave period s, h: shortest window h, t: last change, ms}
alter table public.profiles add column if not exists prefs jsonb not null default '{}'::jsonb;

-- The watch signs in with its own device token (like watch_spots): returns only the session limits, or null.
create or replace function public.watch_prefs(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare d watch_devices; res jsonb;
begin
  select * into d from watch_devices where token_hash = encode(digest(p_token, 'sha256'), 'hex');
  if not found then raise exception 'unpaired'; end if;
  select p.prefs->'fw' into res from profiles p where p.user_id = d.user_id;
  return res;
end $$;
revoke all on function public.watch_prefs(text) from public;
grant execute on function public.watch_prefs(text) to anon, authenticated;
