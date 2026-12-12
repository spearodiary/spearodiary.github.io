-- User preferences shared by the website and the watch (private: only the owner can read them, "own profile" policy).
-- prefs.fw = {w: wind limit in knots, v: wave height m, p: wave period s, h: shortest window h, t: last change, ms}
-- prefs.lang = {v: language code, t: last change, ms}; newest change wins on every device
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

-- The watch may change the session limits too (newest change wins; other prefs keys are kept).
create or replace function public.watch_set_prefs(p_token text, p_fw jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare d watch_devices; cur jsonb; w numeric; v numeric; p numeric; h numeric; t bigint;
begin
  select * into d from watch_devices where token_hash = encode(digest(p_token, 'sha256'), 'hex');
  if not found then raise exception 'unpaired'; end if;
  w := (p_fw->>'w')::numeric; v := (p_fw->>'v')::numeric; p := (p_fw->>'p')::numeric;
  h := (p_fw->>'h')::numeric; t := (p_fw->>'t')::bigint;
  if w is null or v is null or p is null or h is null or t is null
     or w < 0 or w > 100 or v < 0 or v > 20 or p < 0 or p > 30 or h <= 0 or h > 12 then
    raise exception 'bad_prefs';
  end if;
  select prefs->'fw' into cur from profiles where user_id = d.user_id;
  if cur is not null and coalesce((cur->>'t')::bigint, 0) >= t then return cur; end if;
  update profiles set prefs = coalesce(prefs, '{}'::jsonb) || jsonb_build_object('fw',
      jsonb_build_object('w', w, 'v', v, 'p', p, 'h', h, 't', t)), updated_at = now()
    where user_id = d.user_id;
  return jsonb_build_object('w', w, 'v', v, 'p', p, 'h', h, 't', t);
end $$;
revoke all on function public.watch_set_prefs(text, jsonb) from public;
grant execute on function public.watch_set_prefs(text, jsonb) to anon, authenticated;

-- Language chosen on the website or the iPhone app: prefs.lang = {v: 'pt'|'en'|'es', t: last change, ms}.
-- The watch only reads it (returns null when never chosen).
create or replace function public.watch_lang(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare d watch_devices; res jsonb;
begin
  select * into d from watch_devices where token_hash = encode(digest(p_token, 'sha256'), 'hex');
  if not found then raise exception 'unpaired'; end if;
  select p.prefs->'lang' into res from profiles p where p.user_id = d.user_id;
  return res;
end $$;
revoke all on function public.watch_lang(text) from public;
grant execute on function public.watch_lang(text) to anon, authenticated;
