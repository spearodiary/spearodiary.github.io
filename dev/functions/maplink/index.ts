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
    /[?&](?:q|query|ll|destination|daddr)=(?:loc:)?\s*(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/.exec(str) ||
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
const PHONE = { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1', 'Accept-Language': 'en' };
function linkIn(b: string): string {
  const t = b.replace(/\\u0026/g, '&').replace(/\\u003d/g, '=').replace(/\\\//g, '/').replace(/&amp;/g, '&');
  // the first Google Maps link that is not a static image of the map (its centre is the server's region, not the place)
  const re = /https:\/\/(?:www\.google\.[a-z.]+\/maps|maps\.google\.[a-z.]+)[^"'<>\s\\]*/gi;
  let m;
  while ((m = re.exec(t))) if (!/\/maps\/api\/|staticmap|\/maps\/vt\//i.test(m[0]) && /\/maps\/place\/|\/maps\/@|[?&](?:q|query|ll)=/i.test(m[0])) return m[0];
  return '';
}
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

// the place name / address that a link names, when it carries no coordinates
function placeText(chain: string[]): string {
  for (const c of chain.slice().reverse()) {
    let d = c; try { d = decodeURIComponent(c.replace(/\+/g, ' ')); } catch (_) { /* keep */ }
    const m = /\/maps\/place\/([^/@?&]+)/.exec(d) || /[?&](?:q|query|destination|daddr)=([^&]+)/.exec(d);
    if (m && !/^-?\d{1,2}\.\d+\s*,/.test(m[1])) return m[1].replace(/\s+/g, ' ').trim();
  }
  return '';
}
// fallback: look the place up in OpenStreetMap (Nominatim, then Photon; light use, attribution shown in the app)
const geoLog: string[] = [];
async function osm(t: string) {
  const H = { 'User-Agent': 'SpearoDiary/1.0 (https://spearodiary.github.io)', 'Accept-Language': 'pt,en' };
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=' + encodeURIComponent(t), { headers: H });
    geoLog.push('nominatim ' + r.status + ' «' + t + '»');
    if (r.ok) { const a = await r.json(); if (Array.isArray(a) && a.length && ok(+a[0].lat, +a[0].lon)) return fix(+a[0].lat, +a[0].lon); }
  } catch (e) { geoLog.push('nominatim ' + String(e)); }
  try {
    const r = await fetch('https://photon.komoot.io/api/?limit=1&q=' + encodeURIComponent(t), { headers: H });
    geoLog.push('photon ' + r.status + ' «' + t + '»');
    if (r.ok) { const j = await r.json(); const c = j && j.features && j.features[0] && j.features[0].geometry && j.features[0].geometry.coordinates;
      if (c && ok(+c[1], +c[0])) return fix(+c[1], +c[0]); }
  } catch (e) { geoLog.push('photon ' + String(e)); }
  return null;
}
async function geocode(q: string) {
  if (!q) return null;
  const parts = q.split(',').map((x) => x.trim()).filter(Boolean);
  // the name with its address, then the address alone (shop names are often unknown to OpenStreetMap), then postcode + locality
  const tries = [q];
  if (parts.length > 1) tries.push(parts.slice(1).join(', '));
  const pc = /\b\d{4}-\d{3}\b[^,]*/.exec(q);
  if (pc) tries.push(pc[0].trim() + ', Portugal');
  for (const t of tries) {
    const c = await osm(t);
    if (c) return { ...c, approx: true, place: parts[0] || q, by: t };
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const sp = new URL(req.url).searchParams, debug = sp.get('debug') === '1';
  let cur = sp.get('u') || '';
  const chain: string[] = [];
  let note = '';
  try {
    let u = new URL(cur);
    if (u.protocol !== 'https:' || !googleHost(u.hostname)) return json({ error: 'not a Google Maps link' }, 400);
    chain.push(cur);
    for (let i = 0; i < 8; i++) {
      const c = coords(cur);
      if (c) return json(debug ? { ...c, chain } : c);
      if (/^consent\./i.test(u.hostname) && u.searchParams.get('continue')) {
        cur = u.searchParams.get('continue')!; u = new URL(cur); chain.push(cur);
        if (!googleHost(u.hostname)) break;
        continue;
      }
      // maps.app.goo.gl answers a desktop browser with a 200 page; a phone gets a normal redirect
      const r = await fetch(cur, { redirect: 'manual', headers: /goo\.gl$/i.test(u.hostname) ? PHONE : HDR });
      const loc = r.headers.get('location');
      if (!loc) {
        // shared places (…/maps?q=Name,+Address&ftid=…) may carry no coordinates in the address: read them from the page
        const body = (await r.text()).slice(0, 2000000);
        // a page for a named place (…?q=Name,+Address) is centred on the server's own region, not on the place:
        // only read coordinates from the page when the link names no place
        const c2 = placeText(chain) ? null : fromBody(body);
        if (c2) return json(debug ? { ...c2, chain } : c2);
        // a page that only links on to Google Maps: follow that link
        const nx = linkIn(body);
        if (nx && nx !== cur && !chain.includes(nx)) { cur = nx; u = new URL(cur); chain.push(cur); if (googleHost(u.hostname)) continue; }
        note = 'status ' + r.status + ', page ' + body.length + ' chars';
        break;
      }
      cur = new URL(loc, cur).href; u = new URL(cur); chain.push(cur);
      if (!googleHost(u.hostname)) break;
    }
    const g = await geocode(placeText(chain));
    if (g) return json(debug ? { ...g, geo: geoLog, chain, note } : g);
    return json(debug ? { error: 'no coordinates in this link', place: placeText(chain), geo: geoLog, chain, note } : { error: 'no coordinates in this link' }, 422);
  } catch (e) {
    return json(debug ? { error: 'could not read this link', chain, note: String(e) } : { error: 'could not read this link' }, 422);
  }
});
