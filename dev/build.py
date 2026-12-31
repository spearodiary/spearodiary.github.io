#!/usr/bin/env python3
"""Build the published site from dev/src/site.html.

The source keeps an empty Supabase config and a __BUILD__ placeholder.
This script fills in the project's public URL and *publishable* key
(safe to ship in a browser page; never put the secret/service_role key here)
and a build stamp, then writes ../index.html.

    python3 dev/build.py          # writes index.html at the repo root
"""
import pathlib, time

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / 'dev' / 'src' / 'site.html'
OUT = ROOT / 'index.html'

SUPABASE_URL = 'https://mxerbyvbdednjnvhhjlp.supabase.co'
SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_2HOShiym_l2vWygC7SKlcA_gTa8k9NE'

s = SRC.read_text(encoding='utf-8')
cfg_empty = "  supabaseUrl:'',\n  supabaseAnonKey:''"
assert s.count(cfg_empty) == 1, 'config placeholder not found'
assert s.count("const B='__BUILD__'") == 1, 'build placeholder not found'
s = s.replace(cfg_empty, f"  supabaseUrl:'{SUPABASE_URL}',\n  supabaseAnonKey:'{SUPABASE_PUBLISHABLE_KEY}'")
s = s.replace("const B='__BUILD__'", f"const B='{int(time.time())}'")
# Zone polygons (~600 KB) live in their own file: cached once for both / and /free/, and not downloaded again
# when only the app code changes. Loaded as a plain blocking script right before the app, so nothing else changes.
import hashlib, json as _json
def _arr(src, name):
    i = src.index('const %s=[' % name) + len('const %s=' % name); d = 0; q = None; k = i
    while True:
        c = src[k]
        if q:
            if c == '\\': k += 2; continue
            if c == q: q = None
        elif c in '"\'': q = c
        elif c == '[': d += 1
        elif c == ']':
            d -= 1
            if d == 0: return i, k + 1
        k += 1
zs = {}
for nm, var in (('ZONES', '__ZN'), ('ZONES_ES', '__ZNES')):
    a, b = _arr(s, nm); zs[var] = s[a:b]
    _json.loads(zs[var])                                   # must be plain JSON
    s = s[:a] + 'window.%s' % var + s[b:]
zjs = 'window.__ZN=%s;\nwindow.__ZNES=%s;\n' % (zs['__ZN'], zs['__ZNES'])
zname = 'z-%s.js' % hashlib.sha256(zjs.encode()).hexdigest()[:10]
for old in (ROOT / 'data').glob('z-*.js'):
    if old.name != zname: old.unlink()
(ROOT / 'data' / zname).write_text(zjs, encoding='utf-8')
_zi = s.index('const ZONES=window.__ZN'); _st = s.rindex('<script', 0, _zi)
ZTAG = '<script src="%sdata/' + zname + '"></script>'
s = s[:_st] + '@@ZTAG@@' + s[_st:]
BASE = 'https://spearodiary.app'
def og(title, desc, img, url):
    return ('<meta property="og:title" content="%s"><meta property="og:description" content="%s">'
            '<meta property="og:image" content="%s"><meta property="og:url" content="%s"><meta property="og:type" content="website">'
            '<meta name="twitter:card" content="summary_large_image">' % (title, desc, BASE + img, BASE + url))
assert s.count('<title>Spearo Diary</title>') == 1, 'title not found'
D1 = 'Diário gratuito de pesca submarina: Capturas, Locais com GPS, Marés, Previsão do mar, Tamanhos mínimos e Zonas proibidas em Portugal e Espanha.'
D2 = 'Diário gratuito de apneia e mergulho livre: Treinos de STA, DYN, DNF e Profundidade, Provas, Tabelas CO2 e O2, Recordes e Gráficos, com Apple Watch e Garmin.'
def head(title, desc, img, url):
    return '<title>%s</title><meta name="description" content="%s"><link rel="canonical" href="%s">' % (title, desc, BASE + url) + og(title, desc, img, url)
main = s.replace('@@ZTAG@@', ZTAG % '').replace('<title>Spearo Diary</title>', head('Spearo Diary — diário de pesca submarina', D1, '/icons/og.png?v=2', '/'))
OUT.write_text(main, encoding='utf-8')
print('wrote', OUT)

# /free/: the same app, opened in FREE (apnea) mode, with its own title and icon so shared links preview as Spearo FREE
assert s.count('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">') == 1
free = s.replace('@@ZTAG@@', ZTAG % '../').replace('<title>Spearo Diary</title>', head('Spearo FREE — diário de apneia e mergulho livre', D2, '/icons/og-free.png?v=2', '/free/'))
free = free.replace('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">', '<link rel="apple-touch-icon" href="/icons/sf-touch-180.png">')
assert free.count('<link rel="manifest" href="/manifest.webmanifest">') == 1
free = free.replace('<link rel="manifest" href="/manifest.webmanifest">', '<link rel="manifest" href="/free/sf.webmanifest">')
free = free.replace('<meta name="apple-mobile-web-app-title" content="Spearo Diary">', '<meta name="apple-mobile-web-app-title" content="Spearo FREE">')
# /free/: in «Sobre» the freediving paragraph comes first (search engines read the page in order)
import re as _re
free = _re.sub(r'(<p class="ab-h"[^>]*>.*?</p>)(<p class="ab-a"[^>]*>.*?</p>)', r'\2\1', free, count=1, flags=_re.S)
(ROOT / 'free').mkdir(exist_ok=True)
(ROOT / 'free' / 'index.html').write_text(free, encoding='utf-8')
print('wrote', ROOT / 'free' / 'index.html')
