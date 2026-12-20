// Supabase Edge Function "maplink"
// Turns a Google Maps short link (maps.app.goo.gl/…, goo.gl/maps/…) into coordinates.
// The browser cannot follow these redirects itself (CORS), so the function follows them server-side
// and reads the coordinates from the final Google Maps address. It only ever contacts Google hosts.
//
// Deploy: Dashboard → Edge Functions → Deploy a new function → Via editor, name "maplink", paste this file, Deploy.
// Then in its Details turn OFF "Verify JWT" (the site calls it with the publishable key). No secrets needed.
//
// GET /functions/v1/maplink?u=<link>  →  { lat, lon }  or  { error }

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
};
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const googleHost = (h: string) =>
  /^(maps\.app\.goo\.gl|goo\.gl|g\.co|(www\.|maps\.|consent\.)?google\.[a-z.]{2,6})$/i.test(h);

function coords(s: string): { lat: number; lon: number } | null {
  const str = decodeURIComponent(s.replace(/\+/g, ' ')).replace(/%2C/gi, ',');
  const m =
    /!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/.exec(str) ||
    /@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/.exec(str) ||
    /[?&](?:q|query|ll|center|destination|daddr)=(?:loc:)?\s*(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/.exec(str) ||
    /\/(-?\d{1,2}\.\d{3,})\s*,\s*\+?(-?\d{1,3}\.\d{3,})/.exec(str);
  if (!m) return null;
  const lat = +m[1], lon = +m[2];
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat: +lat.toFixed(6), lon: +lon.toFixed(6) } : null;
}

// desktop browser headers; the cookies skip Google's EU consent page
const HDR = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
  'Accept-Language': 'en',
  'Cookie': 'CONSENT=YES+cb; SOCS=CAI',
};
const ok = (lat: number, lon: number) => Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
const fix = (lat: number, lon: number) => ({ lat: +lat.toFixed(6), lon: +lon.toFixed(6) });
function fromBody(b: string): { lat: number; lon: number } | null {
  let m = /(?:center|markers|ll)=(-?\d{1,2}\.\d+)(?:%2C|,)(-?\d{1,3}\.\d+)/i.exec(b);
  if (m && ok(+m[1], +m[2])) return fix(+m[1], +m[2]);
  m = /APP_INITIALIZATION_STATE=\[\[\[-?[\d.e+]+,(-?\d{1,3}\.\d+),(-?\d{1,2}\.\d+)\]/.exec(b); // [zoom, lon, lat]
  if (m && ok(+m[2], +m[1])) return fix(+m[2], +m[1]);
  m = /\[null,null,(-?\d{1,2}\.\d{4,}),(-?\d{1,3}\.\d{4,})\]/.exec(b);
  if (m && ok(+m[1], +m[2])) return fix(+m[1], +m[2]);
  m = /@(-?\d{1,2}\.\d{4,}),(-?\d{1,3}\.\d{4,})/.exec(b);
  if (m && ok(+m[1], +m[2])) return fix(+m[1], +m[2]);
  return null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  let cur = new URL(req.url).searchParams.get('u') || '';
  try {
    let u = new URL(cur);
    if (u.protocol !== 'https:' || !googleHost(u.hostname)) return json({ error: 'not a Google Maps link' }, 400);
    for (let i = 0; i < 8; i++) {
      const c = coords(cur);
      if (c) return json(c);
      if (/^consent\./i.test(u.hostname) && u.searchParams.get('continue')) {
        cur = u.searchParams.get('continue')!; u = new URL(cur);
        if (!googleHost(u.hostname)) break;
        continue;
      }
      const r = await fetch(cur, { redirect: 'manual', headers: HDR });
      const loc = r.headers.get('location');
      if (!loc) {
        // shared places (…/maps?q=Name,+Address&ftid=…) carry no coordinates in the address: read them from the page
        const c2 = fromBody((await r.text()).slice(0, 2000000));
        if (c2) return json(c2);
        break;
      }
      cur = new URL(loc, cur).href; u = new URL(cur);
      if (!googleHost(u.hostname)) break;
    }
    return json({ error: 'no coordinates in this link' }, 422);
  } catch (_) {
    return json({ error: 'could not read this link' }, 422);
  }
});
