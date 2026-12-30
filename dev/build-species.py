#!/usr/bin/env python3
"""Static species pages for search engines, from data/species.json (the same data the app uses).

    python3 dev/build-species.py   # writes especies/ (pt) and es/especies/ (es), updates sitemap.xml

One page per species that has a minimum size, closed season or ban in at least one region.
Run after dev/export-species.js whenever the rules change.
"""
import json, pathlib, re, unicodedata, html, datetime

ROOT = pathlib.Path(__file__).resolve().parent.parent
D = json.loads((ROOT / 'data' / 'species.json').read_text(encoding='utf-8'))
BASE = 'https://spearodiary.app'
S, L, C = D['species'], D['law'], D['countries']
DANGER, PRES = D.get('danger', {}), D.get('presence', {})
GEN = D.get('generated', '')[:10]
REDIRECT = '<script>if(location.hostname==="spearodiary.github.io")location.replace("https://spearodiary.app"+location.pathname+location.search+location.hash)</script>'
MON = {'pt': 'jan fev mar abr mai jun jul ago set out nov dez'.split(), 'es': 'ene feb mar abr may jun jul ago sep oct nov dic'.split()}

T = {
  'pt': {'dir': 'especies', 'home': 'Espécies', 'title': '{n}: tamanho mínimo e defeso',
         'desc': '{n} ({l}): tamanho mínimo, defeso e proibições na pesca submarina em Portugal e Espanha, por região.',
         'region': 'Região', 'min': 'Tamanho mínimo', 'closed': 'Defeso', 'banned': 'Proibida', 'none': '—', 'yes': 'Captura proibida',
         'other': 'Outros nomes', 'fam': 'Família', 'about': 'Como reconhecer', 'danger': 'Cuidado', 'rules': 'Regras por região',
         'src': 'Fontes', 'check': 'As regras mudam: confirme sempre na entidade oficial antes de pescar. Dados atualizados em {d}.',
         'cta': 'Registe as suas capturas, locais e condições do mar no Spearo Diary: o diário gratuito de pesca submarina e apneia, sem anúncios.',
         'ctab': 'Abrir o Spearo Diary', 'list': 'Tamanhos mínimos e defesos de {n} espécies para a pesca submarina em Portugal e Espanha.',
         'listt': 'Espécies: tamanhos mínimos e defesos', 'all': 'Todas as espécies', 'whole': 'toda a região',
         'pres': 'Presença em Portugal', 'cont': 'Continente', 'mad': 'Madeira', 'azo': 'Açores', 'py': 'sim', 'pr': 'rara', 'pn': 'não',
         'countries': ['PT', 'ES'], 'lang': 'pt-PT'},
  'es': {'dir': 'es/especies', 'home': 'Especies', 'title': '{n}: talla mínima y veda',
         'desc': '{n} ({l}): talla mínima, vedas y prohibiciones en la pesca submarina en España y Portugal, por región.',
         'region': 'Región', 'min': 'Talla mínima', 'closed': 'Veda', 'banned': 'Prohibida', 'none': '—', 'yes': 'Captura prohibida',
         'other': 'Otros nombres', 'fam': 'Familia', 'about': 'Cómo reconocerla', 'danger': 'Cuidado', 'rules': 'Normas por región',
         'src': 'Fuentes', 'check': 'Las normas cambian: consulta siempre al organismo oficial antes de pescar. Datos actualizados el {d}.',
         'cta': 'Registra tus capturas, puntos y estado del mar en Spearo Diary: el diario gratuito de pesca submarina y apnea, sin anuncios.',
         'ctab': 'Abrir Spearo Diary', 'list': 'Tallas mínimas y vedas de {n} especies para la pesca submarina en España y Portugal.',
         'listt': 'Especies: tallas mínimas y vedas', 'all': 'Todas las especies', 'whole': 'toda la región',
         'pres': 'Presencia en Portugal', 'cont': 'Continente', 'mad': 'Madeira', 'azo': 'Azores', 'py': 'sí', 'pr': 'rara', 'pn': 'no',
         'countries': ['ES', 'PT'], 'lang': 'es'},
}

def slug(s):
    s = unicodedata.normalize('NFKD', s.split('/')[0]).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-')

def name(k, lang):
    sp = S[k]
    n = (sp.get('pt') if lang == 'pt' else sp.get('es')) or sp.get('pt') or sp.get('es') or k
    return n.split('/')[0].strip()

def period(c, lang):
    m = MON[lang]
    f = lambda x: '%d %s' % (int(x[3:]), m[int(x[:2]) - 1])
    p = f(c['from']) + ' – ' + f(c['to'])
    a = (c.get('area') or {}).get(lang)
    return p + (' (' + a + ')' if a else '')

KEYS = [k for k in S if any(L[R].get(k) for R in L)]
SLUG = {}
for lang in T:
    used = {}
    for k in KEYS:
        s = slug(name(k, lang)) or slug(k)
        if s in used:
            s = s + '-' + slug(k)
        used[s] = k
        SLUG[(lang, k)] = s

CSS = (':root{--bg:#F3F6F7;--card:#fff;--fg:#0B2530;--muted:#587079;--line:#D5E1E5;--acc:#0B7A8A;--warn:#8A4B00;color-scheme:light}'
       '@media (prefers-color-scheme:dark){:root{--bg:#08222B;--card:#0E2E38;--fg:#E3F0EF;--muted:#94B2B7;--line:#21505B;--acc:#57C4D1;--warn:#F2B46A;color-scheme:dark}}'
       'body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}'
       'main{max-width:760px;margin:0 auto;padding:24px max(16px,env(safe-area-inset-right)) 48px max(16px,env(safe-area-inset-left))}'
       'a{color:var(--acc);overflow-wrap:anywhere}h1{font-size:1.7rem;line-height:1.25;margin:.2em 0 .3em;text-wrap:balance}h2{font-size:1.15rem;margin:1.8em 0 .5em}'
       '.lat{color:var(--muted);font-style:italic}.nav{font-size:.9rem;color:var(--muted)}.tw{overflow-x:auto}'
       'table{border-collapse:collapse;width:100%;font-size:.95rem}th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-weight:600}'
       '.ban{color:#B3261E;font-weight:600}.warn{border-left:3px solid var(--warn);padding:4px 12px;margin:12px 0}'
       '.cta{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 18px;margin:28px 0}.btn{display:inline-block;margin-top:8px;background:#0C6878;color:#fff;text-decoration:none;padding:10px 16px;border-radius:10px;font-weight:600}'
       '.small{font-size:.85rem;color:var(--muted)}ul.sp{columns:2;padding-left:18px}@media (max-width:520px){ul.sp{columns:1}}')

def head(lang, title, desc, path, alt):
    t = T[lang]
    alts = ''.join('<link rel="alternate" hreflang="%s" href="%s%s">' % (l, BASE, p) for l, p in alt.items())
    return ('<!doctype html><html lang="%s"><head><meta charset="utf-8">%s<meta name="viewport" content="width=device-width,initial-scale=1">'
            '<title>%s · Spearo Diary</title><meta name="description" content="%s"><link rel="canonical" href="%s%s">%s'
            '<meta property="og:title" content="%s"><meta property="og:description" content="%s"><meta property="og:image" content="%s/icons/og.png?v=2">'
            '<meta property="og:url" content="%s%s"><meta property="og:type" content="article"><meta name="twitter:card" content="summary_large_image">'
            '<link rel="icon" href="/icons/icon-192.png"><style>%s</style></head><body><main>'
            % (t['lang'], REDIRECT, html.escape(title), html.escape(desc), BASE, path, alts, html.escape(title), html.escape(desc), BASE, BASE, path, CSS))

def cta(lang):
    t = T[lang]
    return '<div class="cta">%s<br><a class="btn" href="/">%s</a></div>' % (t['cta'], t['ctab'])

def page(lang, k):
    t, sp = T[lang], S[k]
    n = name(k, lang)
    path = '/%s/%s/' % (t['dir'], SLUG[(lang, k)])
    alt = {l: '/%s/%s/' % (T[l]['dir'], SLUG[(l, k)]) for l in T}
    title = t['title'].format(n=n)
    out = [head(lang, title, t['desc'].format(n=n, l=k), path, alt)]
    out.append('<p class="nav"><a href="/%s/">%s</a></p>' % (t['dir'], t['home']))
    out.append('<h1>%s</h1><p class="lat">%s</p>' % (html.escape(title), html.escape(k)))
    others = [x for x in [sp.get('pt'), sp.get('alt'), sp.get('es'), sp.get('esAlt'), sp.get('en')] if x and x.split('/')[0].strip() != n]
    meta = []
    if others: meta.append('<b>%s:</b> %s' % (t['other'], html.escape(' · '.join(others))))
    if sp.get('fam'): meta.append('<b>%s:</b> %s' % (t['fam'], html.escape(sp['fam'])))
    if meta: out.append('<p>' + '<br>'.join(meta) + '</p>')
    lead = []
    for R, lbl in (('CON', {'pt': 'em Portugal continental', 'es': 'en Portugal continental'}), ('GA', {'pt': 'na Galiza', 'es': 'en Galicia'}), ('ANA', {'pt': 'na Andaluzia atlântica', 'es': 'en Andalucía (Atlántico)'})):
        r = L.get(R, {}).get(k)
        if r: lead.append((t['yes'].lower() if r.get('banned') else (r.get('min') or '')) + ' ' + lbl[lang])
    lead = [x for x in lead if x.split(' ')[0]]
    if lead:
        out.append('<p><b>%s:</b> %s.</p>' % (t['min'] if lang == 'pt' else t['min'], html.escape(', '.join(lead))))
    out.append('<h2>%s</h2><div class="tw"><table><thead><tr><th>%s</th><th>%s</th><th>%s</th></tr></thead><tbody>' % (t['rules'], t['region'], t['min'], t['closed']))
    notes = []
    for Cc in t['countries']:
        for R, rv in C[Cc]['regions'].items():
            r = L.get(R, {}).get(k)
            if not r: continue
            rn = ('Portugal' if Cc == 'PT' else ('Espanha' if lang == 'pt' else 'España')) + ' · ' + rv['name'][lang]
            if r.get('banned'):
                out.append('<tr><td>%s</td><td class="ban" colspan="2">%s</td></tr>' % (html.escape(rn), t['yes']))
            else:
                cl = '<br>'.join(html.escape(period(c, lang)) for c in r.get('closed') or []) or t['none']
                out.append('<tr><td>%s</td><td>%s</td><td>%s</td></tr>' % (html.escape(rn), html.escape(r.get('min') or t['none']), cl))
            note = rv['lawNote'][lang]
            if note not in notes: notes.append(note)
    out.append('</tbody></table></div>')
    desc = (sp.get('desc') or {}).get(lang) or (sp.get('desc') or {}).get('pt')
    if desc: out.append('<h2>%s</h2><p>%s</p>' % (t['about'], html.escape(desc)))
    dg = (DANGER.get(k) or {}).get(lang)
    if dg: out.append('<p class="warn"><b>%s:</b> %s</p>' % (t['danger'], html.escape(dg)))
    pr = PRES.get(k)
    if pr:
        w = {'y': t['py'], 'r': t['pr'], 'n': t['pn']}
        out.append('<p class="small">%s: %s %s · %s %s · %s %s</p>' % (t['pres'], t['cont'], w.get(pr.get('c'), '—'), t['mad'], w.get(pr.get('m'), '—'), t['azo'], w.get(pr.get('a'), '—')))
    out.append(cta(lang))
    out.append('<h2>%s</h2><ul class="small">%s</ul><p class="small">%s</p>' % (t['src'], ''.join('<li>%s</li>' % html.escape(x) for x in notes), t['check'].format(d=GEN)))
    out.append('<p class="nav"><a href="/%s/">%s</a> · <a href="/">spearodiary.app</a></p></main></body></html>\n' % (t['dir'], t['all']))
    return path, ''.join(out)

def index(lang):
    t = T[lang]
    path = '/%s/' % t['dir']
    alt = {l: '/%s/' % T[l]['dir'] for l in T}
    items = sorted(KEYS, key=lambda k: unicodedata.normalize('NFKD', name(k, lang)).lower())
    out = [head(lang, t['listt'], t['list'].format(n=len(items)), path, alt)]
    out.append('<h1>%s</h1><p>%s</p>' % (t['listt'], t['list'].format(n=len(items))))
    out.append('<ul class="sp">' + ''.join('<li><a href="/%s/%s/">%s</a> <span class="lat">%s</span></li>' % (t['dir'], SLUG[(lang, k)], html.escape(name(k, lang)), html.escape(k)) for k in items) + '</ul>')
    out.append(cta(lang) + '<p class="small">%s</p></main></body></html>\n' % t['check'].format(d=GEN))
    return path, ''.join(out)

urls = []
for lang in T:
    d = ROOT / T[lang]['dir']
    if d.exists():
        import shutil; shutil.rmtree(d)
    for k in KEYS:
        p, h = page(lang, k)
        f = ROOT / p.strip('/') / 'index.html'; f.parent.mkdir(parents=True, exist_ok=True); f.write_text(h, encoding='utf-8'); urls.append(p)
    p, h = index(lang)
    f = ROOT / p.strip('/') / 'index.html'; f.parent.mkdir(parents=True, exist_ok=True); f.write_text(h, encoding='utf-8'); urls.append(p)

sm = (ROOT / 'sitemap.xml').read_text(encoding='utf-8')
sm = re.sub(r'\s*<url><loc>https://spearodiary\.app/(es/)?especies/[^<]*</loc>.*?</url>', '', sm, flags=re.S)
today = datetime.date.today().isoformat()
add = ''.join('\n  <url><loc>%s%s</loc><lastmod>%s</lastmod></url>' % (BASE, u, today) for u in urls)
sm = sm.replace('</urlset>', add + '\n</urlset>')
(ROOT / 'sitemap.xml').write_text(sm, encoding='utf-8')
print('pages', len(urls))
