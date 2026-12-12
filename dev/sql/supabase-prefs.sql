-- User preferences shared by the website and the watch (private: only the owner can read them, "own profile" policy).
-- prefs.fw = {w: wind limit in knots, v: wave height m, p: wave period s, h: shortest window h, t: last change, ms}
alter table public.profiles add column if not exists prefs jsonb not null default '{}'::jsonb;
