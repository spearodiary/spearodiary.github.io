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
BASE = 'https://spearodiary.app'
def og(title, desc, img, url):
    return ('<meta property="og:title" content="%s"><meta property="og:description" content="%s">'
            '<meta property="og:image" content="%s"><meta property="og:url" content="%s"><meta property="og:type" content="website">'
            '<meta name="twitter:card" content="summary_large_image">' % (title, desc, BASE + img, BASE + url))
assert s.count('<title>Spearo Diary</title>') == 1, 'title not found'
D1 = 'Diário gratuito de pesca submarina: capturas, locais com GPS, marés, previsão do mar, tamanhos mínimos e zonas proibidas em Portugal. Partilhe com amigos.'
D2 = 'Diário gratuito de apneia e mergulho livre: treinos de STA, DYN, DNF e profundidade, provas, tabelas CO2 e O2, recordes e gráficos, com Apple Watch e Garmin.'
def head(title, desc, img, url):
    return '<title>%s</title><meta name="description" content="%s"><link rel="canonical" href="%s">' % (title, desc, BASE + url) + og(title, desc, img, url)
main = s.replace('<title>Spearo Diary</title>', head('Spearo Diary — diário de pesca submarina', D1, '/icons/og.png', '/'))
OUT.write_text(main, encoding='utf-8')
print('wrote', OUT)

# /free/: the same app, opened in FREE (apnea) mode, with its own title and icon so shared links preview as Spearo FREE
assert s.count('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">') == 1
free = s.replace('<title>Spearo Diary</title>', head('Spearo FREE — diário de apneia e mergulho livre', D2, '/icons/og-free.png', '/free/'))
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
