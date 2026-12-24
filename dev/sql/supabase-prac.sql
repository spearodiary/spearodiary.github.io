-- «O que pratica?» and the watch rest factor, kept in profiles.prefs (private: only the owner reads them).
-- prefs.prac = {v: 'hunt'|'apnea'|'both', t: last change, ms}   (website, iPhone and watch; newest change wins)
-- prefs.rf   = {v: 2 | 2.5 | 3, t: last change, ms}              (FREE rest factor on the watch)
-- The website and the iPhone app read and write prefs directly with the user's session.
-- The watch signs in with its device token, so it gets these two functions. Run once in the Supabase SQL editor.

-- Read both (null for a key never set).
create or replace function public.watch_prac(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare d watch_devices; res jsonb;
begin
  select * into d from watch_devices where token_hash = encode(digest(p_token, 'sha256'), 'hex');
  if not found then raise exception 'unpaired'; end if;
  select jsonb_build_object('prac', p.prefs->'prac', 'rf', p.prefs->'rf') into res from profiles p where p.user_id = d.user_id;
  return res;
end $$;
revoke all on function public.watch_prac(text) from public;
grant execute on function public.watch_prac(text) to anon, authenticated;

-- Change one of them from the watch: p_key 'prac' or 'rf'; an older change than the stored one is ignored
-- and the stored value is returned. Other prefs keys are kept.
create or replace function public.watch_set_prac(p_token text, p_key text, p_val jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare d watch_devices; cur jsonb; t bigint; v text; n numeric;
begin
  select * into d from watch_devices where token_hash = encode(digest(p_token, 'sha256'), 'hex');
  if not found then raise exception 'unpaired'; end if;
  t := (p_val->>'t')::bigint;
  if t is null then raise exception 'bad_prefs'; end if;
  if p_key = 'prac' then
    v := p_val->>'v';
    if v is null or v not in ('hunt','apnea','both') then raise exception 'bad_prefs'; end if;
  elsif p_key = 'rf' then
    n := (p_val->>'v')::numeric;
    if n is null or n not in (2, 2.5, 3) then raise exception 'bad_prefs'; end if;
  else
    raise exception 'bad_prefs';
  end if;
  select prefs->p_key into cur from profiles where user_id = d.user_id;
  if cur is not null and coalesce((cur->>'t')::bigint, 0) >= t then return cur; end if;
  update profiles set prefs = coalesce(prefs, '{}'::jsonb) || jsonb_build_object(p_key,
      case when p_key = 'prac' then jsonb_build_object('v', v, 't', t) else jsonb_build_object('v', n, 't', t) end),
      updated_at = now()
    where user_id = d.user_id;
  return case when p_key = 'prac' then jsonb_build_object('v', v, 't', t) else jsonb_build_object('v', n, 't', t) end;
end $$;
revoke all on function public.watch_set_prac(text, text, jsonb) from public;
grant execute on function public.watch_set_prac(text, text, jsonb) to anon, authenticated;
