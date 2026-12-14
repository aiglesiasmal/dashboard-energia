"""Actualiza data/{precios,mix,demanda}.json del dashboard con validacion por serie.

Uso:
  python scripts/fetch_energia.py [--out data] [--dias 90] [--meses 24]
  Pruebas: --simular-fallo ID[,ID]   la descarga de esas series falla
           --simular-vacio ID[,ID]   esas series llegan sin puntos
           --simular-corrupto ID[,ID] el ultimo valor de esas series llega fuera de rango

Fuentes (solo libreria estandar):
  - Como va Espana (https://comovaespana.es/datos-abiertos/, sin clave): precios diarios (OMIE, PVPC),
    mix mensual por tecnologia (Eurostat), % renovable, produccion y demanda mensual (REE).
  - ESIOS (Red Electrica), solo para la demanda diaria y solo si hay token en ESIOS_TOKEN
    (secreto de GitHub Actions o variable de entorno). Indicador 1293, sin verificar todavia con token real.

Garantias:
  - Cada serie se valida antes de escribir. Si falla la descarga o la validacion, se conserva la version
    anterior de esa serie con estado "sin_actualizar". Si no hay version anterior, el script termina con
    error (codigo 1) y no escribe nada.
  - Cada serie lleva "ultimo_dato" y "estado": al_dia | retrasada | sin_actualizar.
  - Un archivo solo se reescribe si cambian sus series; "actualizado_en" solo cambia si cambian los datos
    (puntos o provisionales), no por una ejecucion sin novedades.
  - Escritura atomica (archivo temporal + os.replace) y JSON compacto.
"""
import argparse, datetime as dt, json, math, os, re, sys, tempfile, urllib.request
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
UA = 'Mozilla/5.0 (compatible; dashboard-energia/1.0)'
CVE = 'https://comovaespana.es/datos/{}.json'
ESIOS = 'https://api.esios.ree.es/indicators/{}'
LIC_CVE = 'CC BY 4.0 (¿Cómo va España?)'

MIX = [('electricidad-eolica', 'Eólica'), ('electricidad-solar', 'Solar'), ('electricidad-hidraulica', 'Hidráulica'),
       ('electricidad-nuclear', 'Nuclear'), ('electricidad-gas', 'Gas natural'), ('electricidad-carbon', 'Carbón')]

# Rango razonable de valores por unidad (fuera de el, la serie se considera corrupta)
RANGOS = {'€/MWh': (-50, 1000), 'GWh': (1, 1e6), 'MW': (1, 1e6)}
# Retraso maximo antes de marcar una serie como "retrasada"
UMBRAL_DIAS = 3          # series diarias
UMBRAL_MESES_EUROSTAT = 4
UMBRAL_MESES = 2         # resto de series mensuales (REE)
# Campos que, si cambian, obligan a reescribir el archivo; los de DATOS ademas cambian actualizado_en
DATOS = ('puntos', 'provisional')
SIGNIFICATIVOS = DATOS + ('nombre', 'unidad', 'frecuencia', 'estado', 'ultimo_dato', 'fuente', 'licencia', 'url_dato')

SIMULAR_FALLO, SIMULAR_VACIO, SIMULAR_CORRUPTO = set(), set(), set()


class FalloSerie(Exception):
    pass


def get_json(url, headers=None):
    h = {'User-Agent': UA}; h.update(headers or {})
    with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=40) as r:
        return json.loads(r.read().decode('utf-8'))


def token():
    t = os.environ.get('ESIOS_TOKEN', '').strip()
    env = RAIZ / '.env'
    if not t and env.exists():
        for l in env.read_text(encoding='utf-8').splitlines():
            if l.strip().startswith('ESIOS_TOKEN='): t = l.split('=', 1)[1].strip().strip('"\'')
    return t


def licencia(j):
    lf = j.get('licencia_fuente')
    if lf: return f"{lf['nombre'][:1].upper()}{lf['nombre'][1:]}. {lf.get('condiciones', '')}".strip()
    return LIC_CVE


def simular(ind, serie):
    if ind in SIMULAR_FALLO: raise FalloSerie('fallo simulado de descarga')
    if ind in SIMULAR_VACIO: serie['puntos'] = []
    if ind in SIMULAR_CORRUPTO and serie['puntos']: serie['puntos'][-1]['v'] = 99999.0
    return serie


def serie_cve(ind, desde, nombre=None):
    if ind in SIMULAR_FALLO: raise FalloSerie('fallo simulado de descarga')
    j = get_json(CVE.format(ind))
    pts = [p for p in j['points'] if p['t'] >= desde and p.get('v') is not None]
    return simular(ind, {
        'id': ind, 'nombre': nombre or j['name'], 'unidad': j['unit'], 'frecuencia': j['frequency'],
        'fuente': j.get('source', ''), 'url_fuente': j.get('source_url', ''), 'url_dato': j.get('url', ''),
        'via': '¿Cómo va España?', 'licencia': licencia(j), 'actualizado_fuente': j.get('updated_at', ''),
        'provisional': sorted(k for k in (j.get('status') or {}) if k >= desde),
        'puntos': [{'t': p['t'], 'v': round(p['v'], 3)} for p in pts]})


def serie_esios(ind, nombre, unidad, geo, dias, tok):
    if ind in SIMULAR_FALLO: raise FalloSerie('fallo simulado de descarga')
    fin = dt.datetime.now(dt.timezone.utc).replace(microsecond=0)
    ini = (fin - dt.timedelta(days=dias)).replace(hour=0, minute=0, second=0)
    q = f"?start_date={ini:%Y-%m-%dT%H:%M:%SZ}&end_date={fin:%Y-%m-%dT%H:%M:%SZ}&time_trunc=day&time_agg=average"
    j = get_json(ESIOS.format(ind) + q, {'Accept': 'application/json; application/vnd.esios-api-v1+json',
                                         'Content-Type': 'application/json', 'x-api-key': tok})['indicator']
    vals = [v for v in j['values'] if not geo or v.get('geo_name') == geo]
    if not vals: raise FalloSerie(f'ESIOS {ind}: sin valores para {geo!r}')
    return simular(ind, {
        'id': f'esios-{ind}', 'nombre': nombre, 'unidad': unidad, 'frecuencia': 'diaria',
        'fuente': f"Red Eléctrica, ESIOS: {j.get('name', '')} (indicador {ind})",
        'url_fuente': f'https://www.esios.ree.es/es/analisis/{ind}', 'url_dato': f'https://www.esios.ree.es/es/analisis/{ind}',
        'via': 'API de ESIOS', 'licencia': 'Red Eléctrica: uso informativo y no comercial, citando la fuente y la fecha de actualización',
        'actualizado_fuente': fin.isoformat(), 'provisional': [],
        'puntos': [{'t': v['datetime'][:10], 'v': round(float(v['value']), 3)} for v in sorted(vals, key=lambda v: v['datetime'])]})


def validar(s, previa):
    """Devuelve la lista de errores de la serie (vacia si es valida)."""
    pts, diaria = s['puntos'], s['frecuencia'] == 'diaria'
    errores = []
    minimo = 20 if diaria else 12
    if len(pts) < minimo:
        return [f'{len(pts)} puntos (mínimo {minimo})']
    patron = r'\d{4}-\d{2}-\d{2}' if diaria else r'\d{4}-\d{2}'
    if any(not re.fullmatch(patron, p['t']) for p in pts):
        errores.append('fechas con formato inesperado')
    if any(a['t'] >= b['t'] for a, b in zip(pts, pts[1:])):
        errores.append('fechas desordenadas o repetidas')
    lo, hi = (0, 100) if s['unidad'].startswith('%') else RANGOS.get(s['unidad'], (-math.inf, math.inf))
    malos = [p for p in pts if not isinstance(p['v'], (int, float)) or not math.isfinite(p['v']) or not lo <= p['v'] <= hi]
    if malos:
        errores.append(f'{len(malos)} valores fuera de rango [{lo}, {hi}] {s["unidad"]}, p. ej. {malos[0]}')
    if previa and previa.get('puntos'):
        if pts[-1]['t'] < previa['puntos'][-1]['t']:
            errores.append(f"el último dato retrocede ({previa['puntos'][-1]['t']} -> {pts[-1]['t']})")
        if len(pts) < len(previa['puntos']) // 2:
            errores.append(f"pierde más de la mitad de los puntos ({len(previa['puntos'])} -> {len(pts)})")
    return errores


def validar_mix(series):
    """Comprueba que las 6 tecnologias no sumen mas del 100 % ni demasiado poco en ningun mes."""
    por_mes = {}
    for s in series:
        for p in s['puntos']: por_mes.setdefault(p['t'], []).append(p['v'])
    raros = {t: round(sum(v), 1) for t, v in por_mes.items() if len(v) == len(MIX) and not 60 <= sum(v) <= 100.5}
    return [f'la suma del mix no cuadra en {raros}'] if raros else []


def estado_frescura(s, hoy):
    ult = s['puntos'][-1]['t']
    if s['frecuencia'] == 'diaria':
        retraso, umbral = (hoy - dt.date.fromisoformat(ult)).days, UMBRAL_DIAS
    else:
        y, m = map(int, ult.split('-'))
        retraso = hoy.year * 12 + hoy.month - (y * 12 + m)
        umbral = UMBRAL_MESES_EUROSTAT if s['id'].startswith('electricidad-') or s['id'] == 'otras' else UMBRAL_MESES
    return ('retrasada' if retraso > umbral else 'al_dia'), ult


def obtener(ind, funcion, previas, hoy, avisos):
    """Descarga y valida una serie; si algo falla, devuelve la anterior marcada como sin_actualizar."""
    previa = previas.get(ind)
    try:
        s = funcion()
        errores = validar(s, previa)
        if errores: raise FalloSerie('; '.join(errores))
        s['estado'], s['ultimo_dato'] = estado_frescura(s, hoy)
        return s
    except Exception as e:  # red, JSON roto, validacion...
        avisos.append(f'{ind}: {e}')
        if not previa:
            raise SystemExit(f'ERROR: {ind} ha fallado y no hay versión anterior que conservar ({e}). No se escribe nada.')
        s = dict(previa)
        s['estado'], s['ultimo_dato'] = 'sin_actualizar', previa['puntos'][-1]['t']
        return s


def leer_previo(out, nombre):
    p = out / f'{nombre}.json'
    if not p.exists(): return None
    try:
        return json.loads(p.read_text(encoding='utf-8'))
    except ValueError:
        return None


def firma(series, campos):
    return json.dumps([{k: s.get(k) for k in campos} for s in series], ensure_ascii=False, sort_keys=True)


def escribir_atomico(ruta, doc):
    texto = json.dumps(doc, ensure_ascii=False, separators=(',', ':')) + '\n'
    fd, tmp = tempfile.mkstemp(dir=ruta.parent, prefix=f'.{ruta.stem}-', suffix='.tmp')
    try:
        with os.fdopen(fd, 'w', encoding='utf-8', newline='\n') as f: f.write(texto)
        json.loads(Path(tmp).read_text(encoding='utf-8'))  # se relee antes de sustituir
        os.replace(tmp, ruta)
    finally:
        if os.path.exists(tmp): os.remove(tmp)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=str(RAIZ / 'data'))
    ap.add_argument('--dias', type=int, default=90)
    ap.add_argument('--meses', type=int, default=24)
    ap.add_argument('--simular-fallo', default='')
    ap.add_argument('--simular-vacio', default='')
    ap.add_argument('--simular-corrupto', default='')
    a = ap.parse_args()
    SIMULAR_FALLO.update(filter(None, a.simular_fallo.split(',')))
    SIMULAR_VACIO.update(filter(None, a.simular_vacio.split(',')))
    SIMULAR_CORRUPTO.update(filter(None, a.simular_corrupto.split(',')))

    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    hoy = dt.datetime.now(dt.timezone.utc).date()
    desde_dia = (hoy - dt.timedelta(days=a.dias)).isoformat()
    m = hoy.year * 12 + hoy.month - 1 - a.meses
    desde_mes = f'{m // 12}-{m % 12 + 1:02d}'
    ahora = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()

    previos = {n: leer_previo(out, n) for n in ('precios', 'mix', 'demanda')}
    previas = {s['id']: s for d in previos.values() if d for s in d.get('series', [])}
    avisos = []
    ob = lambda ind, f: obtener(ind, f, previas, hoy, avisos)

    # Demanda: diaria de ESIOS si hay token; si no (o si falla), mensual de Como va Espana
    tok, alternativa, demanda = token(), True, None
    if tok:
        try:
            demanda = [obtener('esios-1293', lambda: serie_esios(1293, 'Demanda real peninsular (media diaria)', 'MW', None, a.dias, tok),
                               {}, hoy, avisos)]
            alternativa = False
        except SystemExit as e:
            avisos.append(f'ESIOS no disponible, se usa la demanda mensual ({e})')
    if demanda is None:
        demanda = [ob('demanda-electrica', lambda: serie_cve('demanda-electrica', desde_mes, 'Consumo de electricidad (mensual)'))]

    precios = [ob('precio-electricidad', lambda: serie_cve('precio-electricidad', desde_dia, 'Precio del mercado diario (OMIE)')),
               ob('precio-luz-pvpc', lambda: serie_cve('precio-luz-pvpc', desde_dia, 'PVPC (precio de la luz regulada)'))]

    tecs = [ob(i, lambda i=i, n=n: serie_cve(i, desde_mes, n)) for i, n in MIX]
    errores_mix = validar_mix([s for s in tecs if s['estado'] != 'sin_actualizar'])
    if errores_mix:  # el mix se valida en conjunto: si no cuadra, se conservan las 6 tecnologias anteriores
        avisos.append('mix: ' + '; '.join(errores_mix))
        tecs = [dict(previas[i], estado='sin_actualizar', ultimo_dato=previas[i]['puntos'][-1]['t']) if i in previas
                else sys.exit(f'ERROR: mix inválido y sin versión anterior de {i}') for i, _ in MIX]
    meses = sorted({p['t'] for s in tecs for p in s['puntos']})
    otras_pts = []
    for t in meses:
        vals = [p['v'] for s in tecs for p in s['puntos'] if p['t'] == t]
        if len(vals) == len(MIX): otras_pts.append({'t': t, 'v': round(max(0.0, 100 - sum(vals)), 3)})
    peor = 'sin_actualizar' if any(s['estado'] == 'sin_actualizar' for s in tecs) else None
    otras = {**{k: tecs[0][k] for k in ('unidad', 'frecuencia', 'fuente', 'via', 'licencia', 'actualizado_fuente')},
             'id': 'otras', 'nombre': 'Otras', 'url_fuente': '', 'url_dato': '', 'provisional': [], 'puntos': otras_pts,
             'nota': '100 % menos la suma de las tecnologías anteriores'}
    otras['estado'], otras['ultimo_dato'] = estado_frescura(otras, hoy)
    if peor: otras['estado'] = peor
    resumen = [ob('generacion-renovable-ree', lambda: serie_cve('generacion-renovable-ree', desde_mes, 'Electricidad renovable (REE)')),
               ob('generacion-electrica-ree', lambda: serie_cve('generacion-electrica-ree', desde_mes, 'Electricidad producida (REE)'))]

    docs = {'demanda': (demanda, alternativa), 'precios': (precios, alternativa), 'mix': (tecs + [otras] + resumen, False)}
    for nombre, (series, alt) in docs.items():
        prev = previos[nombre]
        prev_series = (prev or {}).get('series', [])
        cambia_datos = prev is None or firma(series, DATOS) != firma(prev_series, DATOS)
        cambia_algo = cambia_datos or firma(series, SIGNIFICATIVOS) != firma(prev_series, SIGNIFICATIVOS) \
            or prev.get('fuente_alternativa') != (alt if nombre != 'mix' else False)
        if cambia_algo:
            doc = {'actualizado_en': ahora if cambia_datos else prev['actualizado_en'],
                   'fuente_alternativa': alt if nombre != 'mix' else False, 'series': series}
            escribir_atomico(out / f'{nombre}.json', doc)
        accion = 'datos nuevos' if cambia_datos else ('solo estado/metadatos' if cambia_algo else 'sin cambios, no se escribe')
        print(f'{nombre}.json: {accion}')
        for s in series:
            print(f"  {s['id']:26} {len(s['puntos']):3} puntos, último {s['ultimo_dato']}, {s['estado']}")

    for av in avisos:  # en GitHub Actions aparecen como avisos en el resumen de la ejecución
        print(f'::warning::{av}' if os.environ.get('GITHUB_ACTIONS') else f'AVISO: {av}', file=sys.stderr)
    print('fuente de la demanda:', 'ESIOS' if not alternativa else 'Como va España (mensual)')


if __name__ == '__main__':
    main()
