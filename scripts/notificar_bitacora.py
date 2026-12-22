"""Detecta novedades de la versión publicada y envía avisos push opcionales."""
import argparse
import hashlib
import json
import os
import re
import unicodedata
import uuid
from datetime import datetime
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urljoin
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

BASE = 'https://lioneladrianlopez-source.github.io/bitacora-seguridad-aerea/'
VALID_PATH = re.compile(r'(?:articulos/)?[a-zA-Z0-9_-]+\.html$')
STATE = Path('estado/notificaciones.json')


def normalize(s):
    return ''.join(c for c in unicodedata.normalize('NFD', s.lower()) if not unicodedata.combining(c))


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


class Portada(HTMLParser):
    """Lee tarjetas sin depender de su posición, texto decorativo ni orden de portada."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.cards = []
        self.section = ''
        self.card = None
        self.child_depth = 0
        self.capture = None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if self.card is None:
            if tag in ('section','h2') and a.get('id'):
                self.section = a['id']
            if tag in ('article','div') and 'card' in a.get('class','').split() and a.get('id') != 'efemeride-hoy':
                self.card = {'tag':tag,'id':a.get('id',''),'path':a.get('data-articulo',''),'title':'','label':'','text':[], 'section':self.section, 'anniversary':a.get('data-efemeride','')}
                self.child_depth = 1
            return
        if tag == self.card['tag']:
            self.child_depth += 1
        if tag == 'h3':
            self.capture = 'title'
        elif tag == 'span' and 'tag' in a.get('class','').split():
            self.capture = 'label'
        elif tag == 'a' and not self.card['path'] and VALID_PATH.fullmatch(a.get('href','')):
            self.card['path'] = a['href']

    def handle_endtag(self, tag):
        if self.card is None:
            if tag == 'section':
                self.section = ''
            return
        if tag in ('h3','span'):
            self.capture = None
        if tag == self.card['tag']:
            self.child_depth -= 1
            if self.child_depth == 0:
                self.cards.append(self.card)
                self.card = None
                self.capture = None

    def handle_data(self, data):
        if self.card is not None:
            self.card['text'].append(data)
            if self.capture:
                self.card[self.capture] += data


def clean(s):
    return ' '.join(s.split())


# Debe coincidir con temasOtros en js/notificaciones.js. Las combinaciones
# v2 usan una sola etiqueta y conservan destinatarios con valores históricos.
OTHER_TOPICS = ('novedades','efemerides','sitios-normativa','sitios-ais','sitios-seguridad','sitios-formacion','sitios-nuevos')


def other_filters(topic):
    bit = 1 << OTHER_TOPICS.index(topic)
    filters = [('otros', f'v2-{mask}') for mask in range(4, 1 << len(OTHER_TOPICS)) if mask & bit]
    if topic in ('novedades','efemerides'):
        filters += [('otros',topic),('otros','ambas')]
    return filters


def pair_filter(key, value):
    return other_filters(value) if key == 'otros' else [(key,value),(key,'ambas')]


def editorial_filters(card):
    section = card['section']
    label = normalize(card['label']+' '+card['title'])
    if section == 'efemerides' or card['anniversary']:
        return pair_filter('otros','efemerides')
    if section == 'novedades':
        return pair_filter('otros','novedades')
    # Preferir la categoría editorial explícita, no el término que aparezca en el relato.
    if section == 'investigaciones' or 'informe final' in label or 'informe preliminar' in label:
        return [('informes','si')]
    if section == 'incidentes' or 'incidente' in label:
        return [('incidentes','si')]
    if section in ('accidentes','preliminares') or 'accidente' in label:
        return [('accidentes','si')]
    return []


def catalog(site, today):
    parser = Portada()
    parser.feed((site/'index.html').read_text(encoding='utf-8'))
    entries = {}
    for card in parser.cards:
        path = card['path'] or ('index.html#'+card['id'] if card['id'] else '')
        if not path or path.startswith('articulos/') or not card['title'].strip():
            continue
        # Las fichas secundarias de portada y los enlaces repetidos no producen avisos separados.
        rules = editorial_filters(card)
        label = normalize(card['label'])
        for source in ('jst','ntsb'):
            if source in label:
                if 'aviacion general' in label:
                    rules += pair_filter(source,'general')
                elif 'aviacion comercial' in label:
                    rules += pair_filter(source,'comercial')
        if not rules:
            continue
        article = site/path if '#' not in path else None
        if article and not article.is_file():
            continue
        fingerprint = hashlib.sha256(article.read_bytes()).hexdigest() if article else digest(clean(' '.join(card['text'])))
        # Las tarjetas recurrentes se anuncian cada año además de su publicación inicial.
        if card['anniversary'] == today.strftime('%m-%d'):
            key = f'{path}:efemeride:{today.year}'
            entries[key] = {'title':clean(card['title']), 'path':path, 'fingerprint':digest(key), 'filters':rules, 'label':'Efeméride de hoy'}
        entry = {'title':clean(card['title']), 'path':path, 'fingerprint':fingerprint, 'filters':rules, 'label':'Nueva publicación o actualización'}
        if path not in entries or card['section'] in ('accidentes','preliminares','incidentes','investigaciones','novedades','efemerides'):
            entries[path] = entry
    for source in ('jst','ntsb'):
        manifest = site/'data'/f'{source}-publicados.json'
        if not manifest.is_file():
            continue
        for key, record in read_json(manifest).items():
            path = f'articulos/{source}-{key}.html'
            if not VALID_PATH.fullmatch(path) or not (site/path).is_file():
                continue
            if source == 'jst':
                cats = record.get('categorias',[])
                fingerprint = digest({k:record.get(k) for k in ('expediente','titulo','fecha','lugar','estado','versiones','categorias')})
                final = 'Final' in record.get('versiones',{})
            else:
                category = normalize(record.get('categoria',''))
                cats = ['comercial'] if 'comercial' in category else ['general'] if 'general' in category else []
                fingerprint = digest({k:record.get(k) for k in ('titulo','fecha','lugar','estado','categoria','huella')})
                final = 'final' in normalize(record.get('estado',''))
            rules = []
            for cat in cats:
                if cat in ('general','comercial'):
                    rules += pair_filter(source,cat)
            if final:
                rules.append(('informes','si'))
            if 'accidente' in normalize(record.get('titulo','')):
                rules.append(('accidentes','si'))
            elif 'incidente' in normalize(record.get('titulo','')):
                rules.append(('incidentes','si'))
            rules = sorted(set(rules))
            if rules:
                entries[path] = {'title':record['titulo'], 'path':path,'fingerprint':fingerprint,'filters':rules,'label':source.upper()+' · Publicación oficial'}
    # Novedades del directorio: sólo eventos posteriores a una línea de base.
    # No se usa una categoría genérica de Novedades ni se envía a lectores no optados.
    novedades = site/'data'/'novedades-sitios.json'
    if novedades.is_file():
        for item in read_json(novedades).get('novedades', []):
            item_id, topic = item.get('id',''), item.get('categoria','')
            if not re.fullmatch(r'[a-f0-9]{24}', item_id) or topic not in OTHER_TOPICS[2:]:
                continue
            key = 'sitio:'+item_id
            entries[key] = {'title':clean(str(item['titulo'])), 'path':'sitios-de-interes.html#novedad-'+item_id,
                            'fingerprint':digest(key), 'filters':other_filters(topic),
                            'label':'Sitios de interés · '+str(item.get('fuente','Actualización'))}
    # Aniversario y estreno simultáneos: avisar una sola vez.
    for key, entry in list(entries.items()):
        if ':efemeride:' in key and entry['path'] in entries:
            entries[entry['path']]['anniversary_key'] = key
    return entries


def pending(entries, state):
    changed = {key: entry for key,entry in sorted(entries.items()) if state.get(key) != entry['fingerprint']}
    for key,entry in list(changed.items()):
        # Si se publica por primera vez justo en el aniversario, enviar el aviso anual únicamente.
        if entry.get('anniversary_key') in changed:
            del changed[key]
    return changed


def make_payload(app_id, key, entry, previous):
    filters = []
    for name,value in dict.fromkeys(entry['filters']):
        if filters:
            filters.append({'operator':'OR'})
        filters.append({'field':'tag','key':name,'relation':'=','value':value})
    if len(filters) > 200:
        raise ValueError('Se excedió el máximo de filtros OneSignal')
    # UUID determinista por transición para reintentos seguros tras errores de red.
    notification_id = str(uuid.uuid5(uuid.NAMESPACE_URL, '\n'.join([app_id,key,previous or '',entry['fingerprint']])))
    return {'app_id':app_id,'target_channel':'push','isAnyWeb':True,'filters':filters,
            'headings':{'en':'Bitácora de Seguridad Aérea','es':'Bitácora de Seguridad Aérea'},
            'contents':{'en':entry['label']+' · '+entry['title'][:180], 'es':entry['label']+' · '+entry['title'][:180]},
            'chrome_web_icon':urljoin(BASE,'assets/notificacion-avion.png'),
            'chrome_web_badge':urljoin(BASE,'assets/notificacion-avion-badge.png'),
            'firefox_icon':urljoin(BASE,'assets/notificacion-avion.png'),
            'url':urljoin(BASE,entry['path']), 'idempotency_key':notification_id}


def send(payload, api_key):
    req = Request('https://api.onesignal.com/notifications',data=json.dumps(payload,ensure_ascii=False).encode(),
                  headers={'Authorization':'Key '+api_key,'Content-Type':'application/json; charset=utf-8'},method='POST')
    try:
        with urlopen(req,timeout=25) as response:
            result = json.load(response)
    except HTTPError as exc:
        raise RuntimeError(f'OneSignal respondió HTTP {exc.code}; se conservará el estado anterior.') from None
    if result.get('id'):
        print('Aviso aceptado:', result['id'])
    elif 'not subscribed' in str(result.get('errors','')).lower() or 'no recipients' in str(result.get('errors','')).lower() or 'no subscribers' in str(result.get('errors','')).lower():
        print('No hay suscriptores en las categorías seleccionadas.')
    else:
        raise RuntimeError('OneSignal no confirmó el envío; se conservará el estado anterior.')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--site',type=Path,default=Path('_site'))
    parser.add_argument('--state',type=Path,default=STATE)
    parser.add_argument('--send',action='store_true')
    args = parser.parse_args()
    app_id, api_key = os.environ.get('ONESIGNAL_APP_ID',''), os.environ.get('ONESIGNAL_API_KEY','')
    if args.send and (not app_id or not api_key):
        print('OneSignal aún no configurado; no se enviaron avisos.')
        return
    today = datetime.now(ZoneInfo('America/Argentina/Buenos_Aires')).date()
    entries = catalog(args.site,today)
    if not entries:
        raise RuntimeError('Catálogo vacío; se conserva el estado.')
    previous = read_json(args.state) if args.state.exists() else None
    # Una cuenta nueva comienza con línea de base; no reenvía el archivo histórico.
    state = previous['publicaciones'] if previous and previous.get('app_id') == app_id else {}
    first = not previous or previous.get('app_id') != app_id
    changes = {} if first else pending(entries,state)
    print(f'{len(entries)} publicaciones detectadas; {len(changes)} avisos pendientes.' + (' Inicializando línea de base.' if first else ''))
    for key,entry in changes.items():
        payload = make_payload(app_id,key,entry,state.get(key))
        if args.send:
            send(payload,api_key)
        else:
            print(json.dumps(payload,ensure_ascii=False))
    if args.send:
        state.update({key:entry['fingerprint'] for key,entry in entries.items()})
        args.state.parent.mkdir(parents=True,exist_ok=True)
        args.state.write_text(json.dumps({'app_id':app_id,'publicaciones':state},ensure_ascii=False,indent=2,sort_keys=True)+'\n',encoding='utf-8')


if __name__ == '__main__':
    main()
