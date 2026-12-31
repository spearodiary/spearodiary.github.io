// Supabase Edge Function "garmin" — Garmin Connect Developer Program (Activity API, Starter access).
//
//   POST /garmin/start       (signed-in user)  → { url } of Garmin's consent page (OAuth 2.0 + PKCE)
//   GET  /garmin/callback    (Garmin redirect) → saves tokens, redirects back to the site
//   POST /garmin/unlink      (signed-in user)  → removes the link at Garmin and here
//   POST /garmin/push        (Garmin)          → "Activity Files" push: downloads each .FIT into garmin_inbox
//   POST /garmin/deregister  (Garmin)          → user disconnected Spearo Diary in Garmin Connect
//
// Secrets (Supabase → Edge Functions → Secrets), set by the owner, never in the repo or chat:
//   GARMIN_CLIENT_ID, GARMIN_CLIENT_SECRET
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided to Edge Functions by Supabase itself.
//
// Deploy: Dashboard → Edge Functions → Deploy a new function → Via editor, name "garmin",
// paste this file, Deploy; then turn OFF "Verify JWT" (Garmin calls it without a Supabase JWT;
// user routes check the user's token themselves).
// In the Garmin Developer Portal set:
//   Redirect URL:            https://mxerbyvbdednjnvhhjlp.supabase.co/functions/v1/garmin/callback
//   Activity Files (push):   https://mxerbyvbdednjnvhhjlp.supabase.co/functions/v1/garmin/push
//   Deregistrations (push):  https://mxerbyvbdednjnvhhjlp.supabase.co/functions/v1/garmin/deregister
//
// Checked against Garmin's "OAuth2.0 PKCE Specification" and "Activity API 2.1" PDFs (Dec 2026).
// Push endpoints are set at https://apis.garmin.com/tools/endpoints (log in with client ID + secret):
// enable only "Activity Files" (+ Deregistrations, User Permissions).

import { createClient } from 'npm:@supabase/supabase-js@2';

const SB_URL = Deno.env.get('SUPABASE_URL')!;
const db = createClient(SB_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const CID = Deno.env.get('GARMIN_CLIENT_ID') || '';
const CSEC = Deno.env.get('GARMIN_CLIENT_SECRET') || '';
const SITE = 'https://spearodiary.app/free/';
const REDIRECT = SB_URL + '/functions/v1/garmin/callback';
const AUTH_URL = 'https://connect.garmin.com/oauth2Confirm';
const TOKEN_URL = 'https://diauth.garmin.com/di-oauth2-service/oauth/token';
// /user/id and /user/registration: the PKCE spec names partner-gateway; older accounts answer on wellness-api. Both are tried.
const APIS = ['https://apis.garmin.com/partner-gateway/rest', 'https://apis.garmin.com/wellness-api/rest'];
// Only dives / apnea are useful to Spearo FREE; other sports are ignored (no egress, no storage).
// Garmin's published type list has no diving entries yet, so unknown / OTHER types are kept too;
// the site checks the FIT file itself (sport = diving) and drops anything else.
const WANT = /APNEA|DIV|SPEAR|SNORKEL|HUNT|OTHER|UNCATEGORIZED/i;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const json = (b: unknown, s = 200) => Response.json(b, { status: s, headers: cors });

const b64url = (a: Uint8Array) => btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const rnd = (n: number) => b64url(crypto.getRandomValues(new Uint8Array(n)));
const sha = async (s: string) => b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));
function toB64(buf: ArrayBuffer) {
  const a = new Uint8Array(buf); let s = '';
  for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000));
  return btoa(s);
}

// Where an activity belongs: 'hunt' (Apnea Hunt → spearfishing diary) or 'free' (Apnea / Pool Apnea → FREE).
// FIT sport (mesg 12) / session (mesg 18) carry sport + sub_sport; sub_sport 57 = apnea_hunting, 56 = apnea_diving.
function fitSport(buf: ArrayBuffer): { sport: number | null; sub: number | null } {
  const v = new DataView(buf), out = { sport: null as number | null, sub: null as number | null };
  try {
    const hs = v.getUint8(0), end = Math.min(buf.byteLength, hs + v.getUint32(4, true));
    const defs: Record<number, { g: number; f: number[][]; dsz: number }> = {};
    let o = hs;
    while (o < end) {
      const h = v.getUint8(o++);
      if (h & 0x80) { const d = defs[(h >> 5) & 3]; if (!d) break; o += d.f.reduce((a, x) => a + x[1], 0) + d.dsz; continue; }
      if (h & 0x40) {
        const lt = h & 0x0F, dev = h & 0x20; o++; const le = v.getUint8(o++) === 0, g = v.getUint16(o, le); o += 2;
        const n = v.getUint8(o++), f: number[][] = [];
        for (let i = 0; i < n; i++) { f.push([v.getUint8(o), v.getUint8(o + 1)]); o += 3; }
        let dsz = 0; if (dev) { const nd = v.getUint8(o++); for (let i = 0; i < nd; i++) { dsz += v.getUint8(o + 1); o += 3; } }
        defs[lt] = { g, f, dsz }; continue;
      }
      const d = defs[h & 0x0F]; if (!d) break;
      const sF = d.g === 12 ? 0 : d.g === 18 ? 5 : -1, uF = d.g === 12 ? 1 : d.g === 18 ? 6 : -1;
      for (const [num, sz] of d.f) {
        if (sz === 1 && num === sF) { const x = v.getUint8(o); if (x !== 0xFF) out.sport = x; }
        if (sz === 1 && num === uF) { const x = v.getUint8(o); if (x !== 0xFF) out.sub = x; }
        o += sz;
      }
      o += d.dsz;
    }
  } catch (_) { /* partial file: keep what was read */ }
  return out;
}
const kindOf = (type: string, fs: { sub: number | null }) => /HUNT/i.test(type) || fs.sub === 57 ? 'hunt' : 'free';

async function who(req: Request) {
  const t = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!t) return null;
  const { data } = await db.auth.getUser(t);
  return data.user?.id || null;
}

async function token(body: Record<string, string>) {
  const r = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: 'Basic ' + btoa(CID + ':' + CSEC) },
    body: new URLSearchParams({ client_id: CID, client_secret: CSEC, ...body }),
  });
  if (!r.ok) throw new Error('token ' + r.status + ' ' + (await r.text()).slice(0, 200));
  const j = await r.json();
  return {
    access_token: j.access_token as string,
    refresh_token: (j.refresh_token as string) || body.refresh_token,
    expires_at: new Date(Date.now() + ((j.expires_in || 86400) - 600) * 1000).toISOString(),
  };
}

// A valid access token for a linked user (refreshed when close to expiry).
async function access(link: { user_id: string; access_token: string; refresh_token: string; expires_at: string }) {
  if (Date.parse(link.expires_at) > Date.now()) return link.access_token;
  const t = await token({ grant_type: 'refresh_token', refresh_token: link.refresh_token });
  await db.from('garmin_links').update(t).eq('user_id', link.user_id);
  return t.access_token;
}

async function start(req: Request) {
  const uid = await who(req);
  if (!uid) return json({ error: 'auth' }, 401);
  if (!CID) return json({ error: 'not configured' }, 503);
  const state = rnd(24), verifier = rnd(48);
  await db.from('garmin_oauth').delete().lt('created_at', new Date(Date.now() - 3600e3).toISOString());
  await db.from('garmin_oauth').insert({ state, user_id: uid, verifier });
  const q = new URLSearchParams({
    client_id: CID, response_type: 'code', redirect_uri: REDIRECT, state,
    code_challenge: await sha(verifier), code_challenge_method: 'S256',
  });
  return json({ url: AUTH_URL + '?' + q });
}

async function callback(url: URL) {
  const back = (r: string) => Response.redirect(SITE + '?garmin=' + r, 302);
  const code = url.searchParams.get('code'), state = url.searchParams.get('state');
  if (!code || !state) return back('cancel');
  const { data: st } = await db.from('garmin_oauth').delete().eq('state', state).select().maybeSingle();
  if (!st || Date.now() - Date.parse(st.created_at) > 3600e3) return back('expired');
  try {
    const t = await token({ grant_type: 'authorization_code', code, code_verifier: st.verifier, redirect_uri: REDIRECT });
    const gid = await garminUserId(t.access_token);
    // One Garmin account → one Spearo Diary user (re-linking moves it).
    await db.from('garmin_links').delete().eq('garmin_uid', gid);
    await db.from('garmin_links').upsert({ user_id: st.user_id, garmin_uid: gid, ...t });
    return back('ok');
  } catch (e) {
    console.error('callback', e);
    return back('error');
  }
}

// Garmin's user id for an access token (first base URL that answers).
async function garminUserId(tok: string) {
  for (const base of APIS) {
    const r = await fetch(base + '/user/id', { headers: { Authorization: 'Bearer ' + tok, Accept: 'application/json' } });
    const body = await r.text();
    if (r.ok) { try { const id = JSON.parse(body).userId; if (id) return String(id); } catch (_) { /* next */ } }
    console.error('user/id', base, r.status, body.slice(0, 300));
  }
  throw new Error('user/id failed');
}

async function unlink(req: Request) {
  const uid = await who(req);
  if (!uid) return json({ error: 'auth' }, 401);
  const { data: link } = await db.from('garmin_links').select().eq('user_id', uid).maybeSingle();
  if (link) {
    try {
      const tok = await access(link);
      for (const base of APIS) {
        const r = await fetch(base + '/user/registration', { method: 'DELETE', headers: { Authorization: 'Bearer ' + tok } });
        if (r.ok || r.status === 204) break;
        console.error('registration', base, r.status, (await r.text()).slice(0, 200));
      }
    } catch (e) { console.error('deregister at garmin', e); }
    await db.from('garmin_links').delete().eq('user_id', uid);
  }
  return json({ ok: true });
}

// Garmin's own API hosts only (https). Anything else in a push is ignored.
function garminURL(u: unknown) {
  try { const x = new URL(String(u)); return x.protocol === 'https:' && /(^|\.)garmin\.com$/i.test(x.hostname); } catch { return false; }
}
// Optional shared key for the webhooks: set secret GARMIN_HOOK_KEY and put the key in the push and
// deregistration URLs in the Garmin developer portal as the last path part — /garmin/push/<key>,
// /garmin/deregister/<key> (the portal drops query strings; ?k=<key> also works). No secret = no check.
function hookOK(url: URL, pathKey: string) {
  const k = Deno.env.get('GARMIN_HOOK_KEY');
  return !k || url.searchParams.get('k') === k || pathKey === k;
}

// Body: { activityFiles: [{ userId, summaryId, fileType, callbackURL, activityType, deviceName, startTimeInSeconds, activityId, activityName, manual }] }
// Garmin needs HTTP 200 within 30 s, before processing; the callbackURL works once, for 24 h.
async function push(req: Request) {
  const body = await req.json().catch(() => ({}));
  const items: any[] = body.activityFiles || [];
  const work = (async () => {
    for (const it of items) {
      try {
        const type = String(it.activityType || it.activityName || '');
        console.log('activity', type, it.deviceName || '');
        if (type && !WANT.test(type)) continue;
        if (it.fileType && String(it.fileType).toUpperCase() !== 'FIT') continue;
        const { data: link } = await db.from('garmin_links').select().eq('garmin_uid', String(it.userId)).maybeSingle();
        if (!link) continue;
        const sid = String(it.summaryId || it.activityId || it.startTimeInSeconds);
        const { data: had } = await db.from('garmin_inbox').select('id').eq('user_id', link.user_id).eq('summary_id', sid).maybeSingle();
        if (had) continue;
        // The token goes only to Garmin: never follow a callbackURL on another host (a forged push could steal it).
        if (!garminURL(it.callbackURL)) { console.error('push: callbackURL not on Garmin', String(it.callbackURL).slice(0, 80)); continue; }
        const r = await fetch(it.callbackURL, { headers: { Authorization: 'Bearer ' + (await access(link)) } });
        if (!r.ok) { console.error('fit', r.status); continue; }
        const buf = await r.arrayBuffer(), fs = fitSport(buf), kind = kindOf(type, fs);
        console.log('fit sport', fs.sport, 'sub', fs.sub, '→', kind);
        await db.from('garmin_inbox').insert({
          user_id: link.user_id, summary_id: sid, activity_type: type || null, kind,
          name: it.activityName || null, start_ts: it.startTimeInSeconds || null, fit: toB64(buf),
        });
      } catch (e) { console.error('push item', e); }
    }
  })();
  // Answer Garmin at once; download in the background.
  // @ts-ignore EdgeRuntime is provided by Supabase
  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(work); else await work;
  return new Response('ok');
}

// Body: { deregistrations: [{ userId }] } — also sent after our own DELETE /user/registration.
async function deregister(req: Request) {
  const body = await req.json().catch(() => ({}));
  for (const d of body.deregistrations || []) await db.from('garmin_links').delete().eq('garmin_uid', String(d.userId));
  return new Response('ok');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const url = new URL(req.url);
  const seg = url.pathname.replace(/\/+$/, '').split('/');
  let route = seg.pop(), pathKey = '';
  if (!['start', 'callback', 'unlink', 'push', 'deregister'].includes(route || '')) { pathKey = route || ''; route = seg.pop(); }
  try {
    if (route === 'start' && req.method === 'POST') return await start(req);
    if (route === 'callback') return await callback(url);
    if (route === 'unlink' && req.method === 'POST') return await unlink(req);
    if ((route === 'push' || route === 'deregister') && req.method === 'POST' && !hookOK(url, pathKey)) return json({ error: 'forbidden' }, 403);
    if (route === 'push' && req.method === 'POST') return await push(req);
    if (route === 'deregister' && req.method === 'POST') return await deregister(req);
    return json({ error: 'not found' }, 404);
  } catch (e) {
    console.error(route, e);
    return json({ error: 'server' }, 500);
  }
});
