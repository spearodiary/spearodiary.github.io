// Supabase Edge Function "weather"
// Apple WeatherKit (hourly weather: wind, gusts, air temperature, sky, rain, visibility) for one point,
// returned in the same shape the site already uses for Open-Meteo, so nothing else has to change.
// Waves, swell, sea temperature and tides still come from Open-Meteo / Instituto Hidrográfico (WeatherKit has no marine data).
//
// Secrets (Supabase Dashboard → Edge Functions → Secrets). Never put them in the site or the repo:
//   WK_TEAM  Apple Team ID (10 characters)
//   WK_SID   Services ID registered in Apple Developer (e.g. com.spearodiary.weather)
//   WK_KID   Key ID of the key with WeatherKit enabled
//   WK_KEY   the whole content of the downloaded AuthKey_XXXX.p8 file (with the BEGIN/END lines)
//
// Deploy: Dashboard → Edge Functions → Deploy a new function → Via editor, name "weather", paste this file, Deploy.
// Then in its Details turn OFF "Verify JWT" (the site calls it with the publishable key).
//
// GET /functions/v1/weather?lat=38.7&lon=-9.4&start=<unix s>&end=<unix s>
//   → { src:"apple", hourly:{ time:[unix s], temperature_2m, weather_code (WMO), cloud_cover (%), precipitation (mm),
//        visibility (m), wind_speed_10m (km/h), wind_gusts_10m (km/h), wind_direction_10m (°) }, legal }

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
};
const LEGAL = 'https://weatherkit.apple.com/legal-attribution.html';

const b64u = (b: ArrayBuffer | Uint8Array | string) => {
  const u = typeof b === 'string' ? new TextEncoder().encode(b) : new Uint8Array(b as ArrayBuffer);
  let s = ''; u.forEach(c => s += String.fromCharCode(c));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
let tok = '', tokExp = 0, key: CryptoKey | null = null;
async function token() {
  const now = Math.floor(Date.now() / 1000);
  if (tok && now < tokExp - 60) return tok;
  const team = Deno.env.get('WK_TEAM')!, sid = Deno.env.get('WK_SID')!, kid = Deno.env.get('WK_KID')!;
  if (!key) {
    const pem = (Deno.env.get('WK_KEY') || '').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
    const der = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
    key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  }
  const head = b64u(JSON.stringify({ alg: 'ES256', kid, id: team + '.' + sid }));
  const body = b64u(JSON.stringify({ iss: team, iat: now, exp: now + 3600, sub: sid }));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(head + '.' + body));
  tok = head + '.' + body + '.' + b64u(sig); tokExp = now + 3600;
  return tok;
}

// WeatherKit condition → nearest WMO weather code (what the site's icons understand)
const WMO: Record<string, number> = {
  Clear: 0, MostlyClear: 1, PartlyCloudy: 2, MostlyCloudy: 3, Cloudy: 3, Foggy: 45, Haze: 45, Smoky: 45,
  Breezy: -1, Windy: -1, Drizzle: 51, FreezingDrizzle: 56, Rain: 63, HeavyRain: 65, SunShowers: 80, FreezingRain: 66,
  Flurries: 71, Snow: 73, HeavySnow: 75, SunFlurries: 85, Sleet: 77, WintryMix: 77, Hail: 96, MixedRainAndHail: 96,
  MixedRainAndSleet: 66, MixedRainAndSnow: 77, MixedRainfall: 63, MixedSnowAndSleet: 77, ScatteredShowers: 80,
  ScatteredSnowShowers: 85, IsolatedThunderstorms: 95, ScatteredThunderstorms: 95, StrongStorms: 95, Thunderstorms: 95,
  Blizzard: 75, BlowingSnow: 75, BlowingDust: 45, FrigidF: 0, Hot: 0, TropicalStorm: 95, Hurricane: 95,
};

const cache = new Map<string, { at: number; body: string }>();

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const q = new URL(req.url).searchParams;
  const lat = +(q.get('lat') || NaN), lon = +(q.get('lon') || NaN);
  let start = Math.floor(+(q.get('start') || 0)), end = Math.floor(+(q.get('end') || 0));
  if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || !start || !end || end <= start || end - start > 20 * 86400)
    return Response.json({ error: 'lat, lon, start, end (unix s, at most 20 days)' }, { status: 400, headers: cors });
  start = Math.floor(start / 3600) * 3600; end = Math.ceil(end / 3600) * 3600;
  const ck = lat.toFixed(3) + ',' + lon.toFixed(3) + ',' + start + ',' + end;
  const c = cache.get(ck);
  if (c && Date.now() - c.at < 30 * 60e3) return new Response(c.body, { headers: { ...cors, 'content-type': 'application/json' } });
  const H: Record<string, number[]> = { time: [], temperature_2m: [], weather_code: [], cloud_cover: [], precipitation: [], visibility: [], wind_speed_10m: [], wind_gusts_10m: [], wind_direction_10m: [] };
  try {
    const t = await token();
    // ask in pieces of at most 10 days, the size WeatherKit is happy with
    for (let a = start; a < end; a += 10 * 86400) {
      const b = Math.min(end, a + 10 * 86400);
      const u = 'https://weatherkit.apple.com/api/v1/weather/en/' + lat.toFixed(4) + '/' + lon.toFixed(4) +
        '?dataSets=forecastHourly&timezone=GMT&hourlyStart=' + new Date(a * 1000).toISOString() + '&hourlyEnd=' + new Date(b * 1000).toISOString();
      const r = await fetch(u, { headers: { Authorization: 'Bearer ' + t } });
      if (!r.ok) return Response.json({ error: 'weatherkit ' + r.status, detail: (await r.text()).slice(0, 200) }, { status: 502, headers: cors });
      const j = await r.json();
      for (const h of (j.forecastHourly && j.forecastHourly.hours) || []) {
        const ts = Math.floor(Date.parse(h.forecastStart) / 1000);
        if (H.time.length && ts <= H.time[H.time.length - 1]) continue;
        H.time.push(ts);
        H.temperature_2m.push(h.temperature);
        { const w = WMO[h.conditionCode]; H.weather_code.push(w == null || w < 0 ? (h.cloudCover > .85 ? 3 : h.cloudCover > .5 ? 2 : h.cloudCover > .2 ? 1 : 0) : w); }
        H.cloud_cover.push(h.cloudCover == null ? null as unknown as number : Math.round(h.cloudCover * 100));
        H.precipitation.push(h.precipitationAmount ?? 0);
        H.visibility.push(h.visibility);
        H.wind_speed_10m.push(h.windSpeed);
        H.wind_gusts_10m.push(h.windGust ?? h.windSpeed);
        H.wind_direction_10m.push(h.windDirection);
      }
    }
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500, headers: cors });
  }
  const body = JSON.stringify({ src: 'apple', legal: LEGAL, hourly: H });
  cache.set(ck, { at: Date.now(), body });
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  return new Response(body, { headers: { ...cors, 'content-type': 'application/json' } });
});
