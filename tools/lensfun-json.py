#!/usr/bin/env python3
"""Converte o banco de dados XML do lensfun (CC BY-SA 3.0) no JSON compacto
que o app carrega (src/data/lensfun.json). Uso: lensfun-json.py <pasta data/db> <saída>"""
import json, sys, glob, os
import xml.etree.ElementTree as ET

def num(v, d=None):
    try: return float(v)
    except (TypeError, ValueError): return d

def r5(x):
    return float(f'{x:.5g}') if isinstance(x, float) else x

def name(el, tag):
    # Prefere o nome sem idioma (inglês).
    best = None
    for e in el.findall(tag):
        if not e.get('lang'): return (e.text or '').strip()
        best = best or (e.text or '').strip()
    return best or ''

def aspect(v):
    if not v: return 1.5
    if ':' in v:
        a, b = v.split(':'); return float(a) / float(b)
    return float(v)

cams, lenses, mounts_compat = [], [], {}
for f in sorted(glob.glob(os.path.join(sys.argv[1], '*.xml'))):
    root = ET.parse(f).getroot()
    for m in root.findall('mount'):
        nm = name(m, 'name')
        if nm: mounts_compat.setdefault(nm, []).extend((c.text or '').strip() for c in m.findall('compat'))
    for c in root.findall('camera'):
        crop = num(c.findtext('cropfactor'), 1.0)
        cams.append([name(c, 'maker'), name(c, 'model'), (c.findtext('mount') or '').strip(), r5(crop)])
    for l in root.findall('lens'):
        mounts = [(m.text or '').strip() for m in l.findall('mount')]
        crop = num(l.findtext('cropfactor'), 1.0)
        ar = aspect(l.findtext('aspect-ratio'))
        fe = l.find('focal')
        fmin = num(fe.get('min'), num(fe.get('value'))) if fe is not None else None
        fmax = num(fe.get('max'), fmin) if fe is not None else None
        dist, tca, vig = [], [], []
        cal = l.find('calibration')
        if cal is not None:
            for d in cal.findall('distortion'):
                m = d.get('model'); fo = num(d.get('focal'))
                rf = num(d.get('real-focal'))
                if m == 'ptlens': dist.append([fo, 'p', num(d.get('a'), 0), num(d.get('b'), 0), num(d.get('c'), 0), rf])
                elif m == 'poly3': dist.append([fo, '3', num(d.get('k1'), 0), 0, 0, rf])
                elif m == 'poly5': dist.append([fo, '5', num(d.get('k1'), 0), num(d.get('k2'), 0), 0, rf])
            for t in cal.findall('tca'):
                m = t.get('model'); fo = num(t.get('focal'))
                if m == 'linear': tca.append([fo, 'l', num(t.get('kr'), 1), num(t.get('kb'), 1)])
                elif m == 'poly3': tca.append([fo, '3', num(t.get('vr'), 1), num(t.get('vb'), 1), num(t.get('cr'), 0), num(t.get('cb'), 0), num(t.get('br'), 0), num(t.get('bb'), 0)])
            for v in cal.findall('vignetting'):
                if v.get('model') != 'pa': continue
                vig.append([num(v.get('focal')), num(v.get('aperture')), num(v.get('distance'), 1000), num(v.get('k1'), 0), num(v.get('k2'), 0), num(v.get('k3'), 0)])
        if not (dist or tca or vig): continue
        lenses.append([name(l, 'maker'), name(l, 'model'), mounts, r5(crop), r5(ar), r5(fmin), r5(fmax),
                       [[r5(x) for x in r] if r[-1] is not None else [r5(x) for x in r[:-1]] for r in dist],
                       [[r5(x) for x in r] for r in tca], [[r5(x) for x in r] for r in vig]])

out = {'source': 'lensfun database, CC BY-SA 3.0, https://lensfun.github.io', 'mounts': {k: v for k, v in mounts_compat.items() if v}, 'cams': cams, 'lenses': lenses}
with open(sys.argv[2], 'w') as fh:
    json.dump(out, fh, ensure_ascii=False, separators=(',', ':'))
print(len(cams), 'câmeras', len(lenses), 'lentes')
