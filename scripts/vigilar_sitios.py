"""Seguimiento conservador de documentos y altas del directorio.

No interpreta ni declara vigencia de normas. Sólo detecta nuevos identificadores
o publicaciones enlazadas en índices oficiales. Primera lectura = línea de base.
"""
import argparse
import hashlib
import json
import re
import unicodedata
from datetime import datetime
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit, urlunsplit
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

BASE = "https://lioneladrianlopez-source.github.io/bitacora-seguridad-aerea/"
STATE = Path("estado/sitios-interes.json")
FEED = Path("data/novedades-sitios.json")
DIRECTORY = Path("data/sitios-interes.json")
SOURCES = [
    ("raac", "ANAC · Resoluciones RAAC", "sitios-normativa", "normas", "https://www.argentina.gob.ar/anac/resoluciones-disposiciones-y-otras-normas-aeronauticas/raac", None),
    ("normas-seguridad", "ANAC · Normativa de seguridad operacional", "sitios-normativa", "normas", "https://www.argentina.gob.ar/resoluciones-disposiciones-y-otras-normas-aeronauticas/seguridad-operacional", None),
    ("normas-navegacion", "ANAC · Normativa de navegación aérea", "sitios-normativa", "normas", "https://www.argentina.gob.ar/anac/navegacion-aerea-0", None),
    ("jst-alertas", "JST · Alertas de seguridad operacional", "sitios-seguridad", "pdf", "https://www.argentina.gob.ar/jst/aviacion/productos-de-seguridad/alertas", None),
    ("faa-manuales", "FAA · Manuales de aviación", "sitios-formacion", "manuales", "https://www.faa.gov/regulations_policies/handbooks_manuals/aviation", None),
    ("ais-amdt", "AIS · Enmiendas AIP", "sitios-ais", "ais", "https://ais.anac.gob.ar/amdt", None),
    ("ais-sup-a", "AIS · Suplementos AIP serie A", "sitios-ais", "ais", "https://ais.anac.gob.ar/sup", "Serie A"),
    ("ais-sup-b", "AIS · Suplementos nacionales serie B (MADHEL)", "sitios-ais", "ais", "https://ais.anac.gob.ar/sup", "Serie B"),
    ("ais-aic-a", "AIS · Circulares AIC serie A", "sitios-ais", "ais", "https://ais.anac.gob.ar/aic", "Serie A"),
    ("ais-aic-b", "AIS · Circulares AIC serie B", "sitios-ais", "ais", "https://ais.anac.gob.ar/aic", "Serie B"),
]
SAFETY_LEAVES = (
    "https://www.argentina.gob.ar/resoluciones-disposiciones-y-otras-normas-aeronauticas/aeronavegabilidad",
    "https://www.argentina.gob.ar/resoluciones-disposiciones-y-otras-normas-aeronauticas/licencias-al-personal",
    "https://www.argentina.gob.ar/resoluciones-disposiciones-y-otras-normas-aeronauticas/operaciones-de-aeronaves",
)
RAAC_DIRECTORY_OLD = "https://www.argentina.gob.ar/anac/regulaciones-argentinas-de-aviacion-civil-raac"
RAAC_DIRECTORY_NEW = "https://www.argentina.gob.ar/anac/raac-dnar-regulaciones-argentinas-de-aviacion-civil/raac"
DIR_SOURCE = ("directorio", "Bitácora · Directorio", "sitios-nuevos", "directorio", BASE, None)
NORM = re.compile(r"\b(resolucion|disposicion|decreto)\s*([a-z\s.-]*?)\s*(?:n[°ºo.]?\s*)?(\d{1,6})(?:\s*[-–]e)?\s*/\s*(20\d{2})\b", re.I)
FAA = re.compile(r"\bFAA[-–][A-Z][A-Z0-9-]*(?:\d|\d[A-Z])\b", re.I)
AMDT_OPTION = re.compile(r"^AMDT\s+AIRAC\s+(\d{1,3})\s*/\s*((?:19|20)\d{2})$", re.I)
SERIAL = re.compile(r"(?<!\d)\d{1,4}\s*[/_-]\s*(?:20)?\d{2}(?!\d)")
FILE = re.compile(r"\.(?:pdf|zip)(?:$|[?#])|/(?:download|downloads|descarga|documentos|archivos)/", re.I)


def clean(s):
    return " ".join(str(s or "").split())


def norm(s):
    return "".join(c for c in unicodedata.normalize("NFD", clean(s).casefold()) if not unicodedata.combining(c))


def ident(key):
    return hashlib.sha256(key.encode()).hexdigest()[:24]


def canonical(url, base):
    result = urlsplit(urljoin(base, url))
    if result.scheme != "https" or not result.hostname or result.username or result.password:
        return ""
    return urlunsplit((result.scheme, result.netloc.lower(), result.path or "/", result.query, ""))


class Listing(HTMLParser):
    """Lee filas y enlaces, ignorando estilos, imágenes y cambios de maquetación."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows, self.links = [], []
        self.row = self.cell = self.anchor = None
        self.pipe_rows = []
        self.paragraph = False
        self.line = []
        self.line_links = []

    def finish_line(self):
        # ANAC también publica filas como párrafos delimitados por | y <br>.
        text = clean(" ".join(self.line))
        if text.startswith("|"):
            parts = [clean(x) for x in text.split("|")]
            if len(parts) >= 3 and parts[1] and parts[2]:
                links = [(t, u) for t, u in self.line_links if clean(t) == parts[1]]
                self.pipe_rows.append([(parts[1], links), (parts[2], [])])
        self.line, self.line_links = [], []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "p":
            self.paragraph = True
            self.line, self.line_links = [], []
        if tag == "br" and self.paragraph:
            self.finish_line()
        if tag == "tr":
            self.row = []
        if tag in ("td", "th") and self.row is not None:
            self.cell = {"text": [], "links": []}
        if tag == "a":
            self.anchor = {"url": attrs.get("href", ""), "text": []}
        if tag == "br" and self.cell is not None:
            self.cell["text"].append(" ")

    def handle_data(self, text):
        if self.paragraph:
            self.line.append(text)
        if self.cell is not None:
            self.cell["text"].append(text)
        if self.anchor is not None:
            self.anchor["text"].append(text)

    def handle_endtag(self, tag):
        if tag == "a" and self.anchor is not None:
            link = (clean(" ".join(self.anchor["text"])), self.anchor["url"])
            self.links.append(link)
            if self.paragraph:
                self.line_links.append(link)
            if self.cell is not None:
                self.cell["links"].append(link)
            self.anchor = None
        if tag == "p" and self.paragraph:
            self.finish_line()
            self.paragraph = False
        if tag in ("td", "th") and self.cell is not None and self.row is not None:
            self.row.append((clean(" ".join(self.cell["text"])), self.cell["links"]))
            self.cell = None
        if tag == "tr" and self.row is not None:
            self.rows.append(self.row)
            self.row = self.cell = None


def official(url):
    host = urlsplit(url).hostname or ""
    return host.endswith((".gob.ar", ".gov.ar", ".faa.gov")) or host == "faa.gov"


def collect(source, html):
    sid, name, category, kind, base, variant = source
    parser = Listing()
    parser.feed(html)
    output = {}

    def add(key, title, link):
        url = canonical(link, base)
        if not url or not official(url) or not clean(title):
            return
        key = category + ":" + key
        output[ident(key)] = {"id": ident(key), "categoria": category, "fuente": name,
            "titulo": clean(title)[:250], "url": url}

    if kind == "normas":
        for row in [*parser.rows, *parser.pipe_rows]:
            if not row:
                continue
            # Algunos índices tienen una celda vacía antes de la identificación.
            cells = [(txt, links) for txt, links in row if txt]
            if not cells:
                continue
            title, links = cells[0]
            match = NORM.search(norm(title))
            if not match:
                continue
            typ, issuer, number, year = match.groups()
            issuer = re.sub(r"[^a-z]", "", issuer) or "anac"
            issuer = issuer.removesuffix("n") or "anac"
            if "anac" in issuer or "administracionnacionaldeaviacioncivil" in issuer:
                issuer = "anac"
            subject = cells[1][0] if len(cells) > 1 else ""
            link = next((href for _, href in links if href.strip() and official(canonical(href, base))), base)
            add(f"{typ}:{issuer}:{int(number)}/{year}", title + (" — " + subject if subject else ""), link)
    elif kind == "pdf":
        for title, href in parser.links:
            url = canonical(href, base)
            if url and official(url) and FILE.search(url) and len(title) >= 4:
                add(url, title, url)
    elif kind == "manuales":
        previous = ""
        for row in parser.rows:
            if len(row) < 2:
                continue
            first, links0 = row[0]
            title, links = row[1]
            match = FAA.search(first)
            edition = row[2][0] if len(row) > 2 else ""
            if match:
                previous = match.group().upper()
            elif first or not previous or not re.match(r"(addendum|errata|change|supplement)", norm(title)):
                continue
            else:
                title = previous + " — " + title
            if links:
                link = links[0][1]
                add(previous + ":" + norm(title) + ":" + norm(edition), title + (" · " + edition if edition else ""), link)
    elif kind == "ais":
        # Las páginas AIS son dinámicas: sólo cuentan documentos realmente
        # renderizados con un enlace identificable, nunca pestañas ni menú.
        for row in parser.rows:
            if variant and (not row or not re.match(r"^" + variant[-1] + r"\s+\d+\s*/", row[0][0], re.I)):
                continue
            text = clean(" ".join(cell[0] for cell in row))
            if not text or not SERIAL.search(text):
                continue
            for _, links in row:
                for title, href in links:
                    url = canonical(href, base)
                    if url and FILE.search(url):
                        add(url, text, url)
        for title, href in ([] if variant else parser.links):
            url = canonical(href, base)
            if url and FILE.search(url) and SERIAL.search(title + " " + url):
                if ident(category + ":" + url) not in output:
                    add(url, title if len(title) > 8 else name + " · " + urlsplit(url).path.rsplit("/", 1)[-1], url)
    return output


def fetch_html(url):
    request = Request(url, headers={"User-Agent": "BitacoraSeguridadAerea/1.0 (consulta de publicaciones oficiales)", "Accept": "text/html"})
    with urlopen(request, timeout=15) as response:
        if not official(response.url) or "html" not in response.headers.get("Content-Type", "").lower():
            raise RuntimeError("La respuesta no es un índice HTML oficial")
        data = response.read(4_000_001)
        if len(data) > 4_000_000:
            raise RuntimeError("Índice demasiado grande")
        return data.decode(response.headers.get_content_charset() or "utf-8", errors="replace")


def observe_normative(source):
    if source[0] != "normas-seguridad":
        return collect(source, fetch_html(source[4]))
    # La portada es un menú, no un índice. No marcar el grupo completo
    # como revisado hasta comprobar las tres páginas oficiales.
    found = {}
    for url in SAFETY_LEAVES:
        leaf = (*source[:4], url, source[5])
        docs = collect(leaf, fetch_html(url))
        print(f"Seguridad: {url.rsplit('/', 1)[-1]} — {len(docs)} documentos")
        if not docs:
            raise RuntimeError("Índice de seguridad vacío: " + url)
        found.update(docs)
    return found


def amdt_options(source, labels):
    """El índice oficial identifica cada enmienda en un selector público.
    Una enmienda puede contener decenas de documentos: notificarla una vez.
    El enlace abre el índice oficial para seleccionar la enmienda indicada.
    """
    sid, name, category, kind, base, variant = source
    results = {}
    for label in labels:
        match = AMDT_OPTION.fullmatch(clean(label))
        if not match:
            continue
        number, year = match.groups()
        key = ident(f"{category}:amdt:{int(number)}/{year}")
        results[key] = {"id": key, "categoria": category, "fuente": name,
                        "titulo": f"AMDT AIRAC {int(number):02d}/{year}", "url": base}
    return results


def ais_observations(sources):
    """Navegación pública normal; no evade bloqueos ni usa endpoints privados."""
    results = {}
    try:
        from playwright.sync_api import sync_playwright
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True, args=["--no-sandbox"])
            try:
                for source in sources:
                    sid, name, category, kind, base, variant = source
                    page = browser.new_page()
                    try:
                        response = page.goto(base, wait_until="domcontentloaded", timeout=18000)
                        if not response or response.status >= 400 or not official(page.url):
                            raise RuntimeError("Índice AIS no disponible")
                        if sid == "ais-amdt":
                            selector = page.locator("select:visible").first
                            selector.wait_for(state="visible", timeout=8000)
                            # ANAC carga las opciones de enmienda dinámicamente.
                            selector.locator("option").filter(has_text=re.compile(r"AMDT\s+AIRAC")).first.wait_for(state="attached", timeout=15000)
                            results[sid] = amdt_options(source, selector.locator("option").all_text_contents())
                        else:
                            # Esperar que el índice y sus controles queden
                            # cargados antes de cambiar de serie.
                            try:
                                page.wait_for_load_state("networkidle", timeout=10000)
                            except Exception:
                                pass
                            tab = page.get_by_text(variant, exact=True).first
                            tab.wait_for(state="visible", timeout=6000)
                            prefix = re.compile(r"^" + variant[-1] + r"\s+\d+\s*/", re.I)
                            cells = page.locator("table:visible tbody tr:visible td:first-child")
                            target = cells.filter(has_text=prefix).first
                            for attempt in range(2):
                                if target.is_visible():
                                    break
                                tab.click(timeout=6000)
                                try:
                                    page.wait_for_load_state("networkidle", timeout=10000)
                                except Exception:
                                    pass
                                try:
                                    target.wait_for(state="visible", timeout=15000)
                                    break
                                except Exception:
                                    if attempt == 1:
                                        raise
                            # Leer el DOM como la persona lo ve. El HTML bruto
                            # puede incluir filas de la serie anterior u ocultas.
                            rows = page.locator("table:visible tbody tr:visible").evaluate_all(
                                """(es) => es.map(e=>({text:e.innerText, first:e.cells[0]?.innerText || '',
                                  links:[...e.querySelectorAll('a')].filter(a=>a.getClientRects().length)
                                    .map(a=>({title:a.innerText,url:a.href}))}))""")
                            docs = {}
                            for row in rows:
                                if not prefix.match(clean(row["first"])):
                                    continue
                                for link in row["links"]:
                                    url = canonical(link["url"], base)
                                    if not url or not official(url) or not FILE.search(url):
                                        continue
                                    key = ident(category + ":" + url)
                                    docs[key] = {"id":key,"categoria":category,"fuente":name,
                                                 "titulo":clean(row["text"])[:250],"url":url}
                            print(f"{name}: {len(rows)} filas visibles, {sum(bool(prefix.match(clean(row['first']))) for row in rows)} de la serie solicitada")
                            results[sid] = docs
                        print(f"{name}: {len(results[sid])} documentos identificados")
                    except Exception as exc:
                        print(name + ": " + type(exc).__name__ + ": " + clean(str(exc))[:350])
                        results[sid] = {}
                    finally:
                        page.close()
            finally:
                browser.close()
    except Exception as exc:
        print("AIS: navegador no disponible (" + type(exc).__name__ + "): " + clean(str(exc))[:350])
    return results


def directory_items(path):
    group_list = json.loads(path.read_text(encoding="utf-8"))
    result = {}
    for group in group_list:
        for item in group.get("sitios", []):
            url = canonical(item.get("url",""), BASE)
            if not url:
                continue
            # Es la misma ficha RAAC, con enlace corregido. Conservar el ID
            # evita confundir una corrección editorial con una alta nueva.
            key = ident("sitios-nuevos:"+(RAAC_DIRECTORY_OLD if url == RAAC_DIRECTORY_NEW else url))
            result.setdefault(key, {"id":key,"categoria":"sitios-nuevos","fuente":DIR_SOURCE[1],
                "titulo":clean(item.get("nombre")), "url":url})
    return result


def read(path, default):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True)+"\n",encoding="utf-8")
    temporary.replace(path)


def reconcile(state, feed, observations, today):
    """Primera lectura silenciosa por fuente. Las fuentes vacías nunca borran estado."""
    known = set(state.get("conocidos", []))
    known_before = known.copy()
    baselines = set(state.get("inicializadas", []))
    statuses = feed.setdefault("fuentes", {})
    events = {item["id"]:item for item in feed.get("novedades",[])}
    for source in [DIR_SOURCE, *SOURCES]:
        sid, name, category, kind, base, variant = source
        statuses.setdefault(sid, {"nombre":name,"estado":"Pendiente de primera consulta"})
        if sid not in observations:
            continue  # publicación editorial: sólo se revisa el directorio
        current = observations[sid]
        if not current:
            statuses[sid] = {"nombre":name,"estado":"No se pudo comprobar el índice","fecha":today}
            continue
        new = set(current) - known_before
        if sid in baselines and len(new) > 20:
            statuses[sid] = {"nombre":name,"estado":"Revisión necesaria: cambio masivo en el índice","fecha":today}
            continue
        if sid in baselines:
            for key in sorted(new):
                events.setdefault(key, {**current[key],"fecha":today})
            statuses[sid] = {"nombre":name,"estado":"Revisada","fecha":today}
        else:
            baselines.add(sid)
            statuses[sid] = {"nombre":name,"estado":"Línea de base registrada","fecha":today}
        known.update(current)
    state["conocidos"] = sorted(known)
    state["inicializadas"] = sorted(baselines)
    feed["novedades"] = sorted(events.values(), key=lambda x:(x["fecha"],x["id"]), reverse=True)[:100]
    return state, feed


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--directory-only", action="store_true")
    ap.add_argument("--state", type=Path, default=STATE)
    ap.add_argument("--feed", type=Path, default=FEED)
    ap.add_argument("--directory", type=Path, default=DIRECTORY)
    args = ap.parse_args()
    today = datetime.now(ZoneInfo("America/Argentina/Buenos_Aires")).date().isoformat()
    state = read(args.state,{})
    feed = read(args.feed,{"novedades":[],"fuentes":{}})
    obs = {"directorio":directory_items(args.directory)}
    if not args.directory_only:
        for source in SOURCES:
            if source[3] == "ais":
                continue
            try:
                obs[source[0]] = observe_normative(source) if source[3] == "normas" else collect(source, fetch_html(source[4]))
            except Exception as exc:
                print(source[1]+": "+type(exc).__name__)
                obs[source[0]] = {}
        ais = [source for source in SOURCES if source[3] == "ais"]
        results = ais_observations(ais)
        obs.update({source[0]:results.get(source[0],{}) for source in ais})
    before = len(feed.get("novedades",[]))
    state,feed = reconcile(state,feed,obs,today)
    write(args.feed,feed); write(args.state,state)
    print(f"Seguimiento de sitios: {len(feed['novedades'])} novedades en el historial (antes: {before}).")
    for source in obs:
        print(feed["fuentes"][source]["nombre"]+": "+feed["fuentes"][source]["estado"])


if __name__ == "__main__":
    main()
