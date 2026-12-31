#!/usr/bin/env python3
"""
Collecte des coureurs et des résultats depuis Wikipédia (en anglais), via son API publique.

Lit le calendrier WorldTour (et les courses ajoutées dans scripts/courses.json), écrit dans data/ :
  data/index.json         -> toutes les courses disponibles, avec leurs dates
  data/courses/<id>.json  -> partants (Grands Tours), étapes, classement général du jour, classements finaux
  data/riders.json        -> tous les coureurs WorldTour + points

Aucune bibliothèque à installer. Contenu Wikipédia sous licence CC BY-SA.
Un fichier existant n'est jamais remplacé par du vide ; une correction sur Wikipédia est reprise.
"""
import datetime
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from html.parser import HTMLParser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
CONFIG = os.path.join(ROOT, "scripts", "courses.json")
API = "https://en.wikipedia.org/w/api.php"
REPO = os.environ.get("GITHUB_REPOSITORY", "")
UA = "CycloFantasyBot/2.0 (%s) python-urllib" % (
    "https://github.com/" + REPO if REPO else "projet personnel de fantasy cyclisme")
PAUSE = 1.0


def log(msg):
    print(msg, flush=True)


def squash(s):
    return re.sub(r"\s+", " ", s.replace("\u200b", "")).strip()


# ---------------------------------------------------------------- lecture du HTML

class PageParser(HTMLParser):
    """Extrait les tableaux (même imbriqués) avec leur titre et l'intertitre qui les précède."""
    SKIP = {"style", "script", "sup"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tables, self.stack, self.links = [], [], []
        self.heading, self._head = "", None
        self._skip = 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in self.SKIP:
            self._skip += 1
        if self._skip:
            return
        if tag in ("h2", "h3", "h4"):
            self._head = []
        elif tag == "table":
            t = {"caption": "", "heading": self.heading, "rows": [], "cell": None, "cap": None}
            self.tables.append(t)
            self.stack.append(t)
        elif tag == "a":
            href = a.get("href", "")
            if href.startswith("/wiki/"):
                self.links.append(urllib.parse.unquote(href[6:]).split("#")[0].replace("_", " "))
            if self.stack and self.stack[-1]["cell"] is not None:
                self.stack[-1]["cell"]["links"].append([href, ""])
                self.stack[-1]["cell"]["open"] = True
        elif self.stack:
            t = self.stack[-1]
            if tag == "caption":
                t["cap"] = []
            elif tag == "tr":
                t["rows"].append([])
                t["cell"] = None
            elif tag in ("td", "th"):
                if not t["rows"]:
                    t["rows"].append([])
                t["cell"] = {"text": "", "links": [], "open": False,
                             "span": int(re.sub(r"\D", "", a.get("colspan") or "") or 1)}
                t["rows"][-1].append(t["cell"])
            elif tag == "br" and t["cell"] is not None:
                t["cell"]["text"] += " "

    def handle_endtag(self, tag):
        if tag in self.SKIP:
            self._skip = max(0, self._skip - 1)
            return
        if self._skip:
            return
        if tag in ("h2", "h3", "h4") and self._head is not None:
            self.heading, self._head = squash("".join(self._head)), None
        elif self.stack:
            t = self.stack[-1]
            if tag == "table":
                self.stack.pop()
            elif tag == "caption" and t["cap"] is not None:
                t["caption"], t["cap"] = squash("".join(t["cap"])), None
            elif tag in ("td", "th"):
                t["cell"] = None
            elif tag == "a" and t["cell"] is not None:
                t["cell"]["open"] = False

    def handle_data(self, data):
        if self._skip:
            return
        if self._head is not None:
            self._head.append(data)
        elif self.stack:
            t = self.stack[-1]
            if t["cap"] is not None:
                t["cap"].append(data)
            elif t["cell"] is not None:
                t["cell"]["text"] += data
                if t["cell"]["open"]:
                    t["cell"]["links"][-1][1] += data


def columns(table):
    """(position des colonnes, lignes de données) d'après la première ligne d'en-têtes reconnue."""
    names = {"rank": "rank", "pos.": "rank", "pos": "rank", "rider": "rider", "name": "rider",
             "cyclist": "rider", "team": "team", "no.": "no", "no": "no",
             "points": "points", "pts": "points"}
    for i, row in enumerate(table["rows"][:3]):
        cols, x = {}, 0
        for c in row:
            key = names.get(squash(c["text"]).lower())
            if key and key not in cols:
                cols[key] = x
            x += c["span"]
        if "team" in cols and ("rank" in cols or "no" in cols):
            return cols, table["rows"][i + 1:]
    return None, []


def rider_of(cell):
    """Nom affiché + identifiant (titre de l'article, s'il existe)."""
    for href, text in cell["links"]:
        text = squash(text)
        if text and not re.fullmatch(r"[A-Z]{3}", text) and "File:" not in href:
            wid = urllib.parse.unquote(href[6:]).split("#")[0] if href.startswith("/wiki/") else ""
            return text, wid
    return squash(re.sub(r"\([A-Z]{3}\)|[‡†*#]", "", cell["text"])), ""


def team_of(cell):
    texts = [squash(t) for _, t in cell["links"] if squash(t)]
    return texts[-1] if texts else squash(cell["text"])


def read_results(table):
    cols, rows = columns(table)
    if not cols or "rider" not in cols or "rank" not in cols:
        return []
    out, seen = [], set()
    for r in rows:
        if len(r) <= max(cols["rider"], cols["rank"]):
            continue
        m = re.fullmatch(r"(\d+)\.?", squash(r[cols["rank"]]["text"]))
        nom, wid = rider_of(r[cols["rider"]])
        if m and nom and nom not in seen:
            seen.add(nom)
            out.append({"rank": int(m.group(1)), "pcs_id": wid, "nom": nom,
                        "equipe": team_of(r[cols["team"]]) if len(r) > cols["team"] else ""})
    out.sort(key=lambda x: x["rank"])
    return out if out and out[0]["rank"] == 1 else []


def read_startlist(tables):
    for t in tables:
        cols, rows = columns(t)
        if not cols or "no" not in cols or "rider" not in cols:
            continue
        out = []
        for r in rows:
            if len(r) <= max(cols["rider"], cols["team"], cols["no"]):
                continue
            nom, wid = rider_of(r[cols["rider"]])
            if nom and re.match(r"\d+", squash(r[cols["no"]]["text"])):
                out.append({"pcs_id": wid, "nom": nom, "equipe": team_of(r[cols["team"]]) or "—"})
        if len(out) >= 20:
            return out
    return []


def read_teams(table):
    cols, rows = columns(table)
    out = []
    for r in rows if cols and "rank" in cols and "rider" not in cols else []:
        if len(r) > max(cols["rank"], cols["team"]):
            m = re.fullmatch(r"(\d+)\.?", squash(r[cols["rank"]]["text"]))
            if m and team_of(r[cols["team"]]):
                out.append({"rank": int(m.group(1)), "equipe": team_of(r[cols["team"]])})
    return out if out and out[0]["rank"] == 1 else []


FINALS = [("cg", "general classification"), ("pts", "points classification"),
          ("mont", "mountains classification"), ("jeunes", "young rider classification")]


def read_stages(tables):
    """{n: {res, cg, ttt}} et classements finaux {cg, pts, mont, jeunes}."""
    stages, finals = {}, {}
    for t in tables:
        cap = t["caption"].lower()
        if not cap and t["rows"] and len(t["rows"][0]) == 1:       # titre dans la première ligne
            cap = squash(t["rows"][0][0]["text"]).lower()
        head = t["heading"].lower()
        m = re.search(r"general classification after stage (\d+)\b", cap)
        if m:
            res = read_results(t)
            if res:
                stages.setdefault(int(m.group(1)), {}).setdefault("cg", res)
            continue
        if "after stage" in cap:
            continue
        where = cap if "classification" in cap else head
        if "classification" in where:
            key = next((k for k, label in FINALS if label in where), None)
            res = read_results(t) if key else []
            if res:
                finals.setdefault(key, res)
            continue
        m = re.search(r"stage (\d+)\b.*result", cap) or (not cap and re.match(r"stage (\d+)\b", head))
        if m:
            res, teams = read_results(t), read_teams(t)
            if res:
                stages.setdefault(int(m.group(1)), {}).setdefault("res", res)
            elif teams:
                stages.setdefault(int(m.group(1)), {}).setdefault("ttt", teams)
    return stages, finals


def read_oneday(tables):
    for t in tables:
        where = (t["caption"] + " " + t["heading"]).lower()
        if "result" in where:
            res = read_results(t)
            if res:
                return res
    return []


# ---------------------------------------------------------------- liste des coureurs et classement UCI

class LineParser(HTMLParser):
    """Met la page à plat : une ligne par bloc (titre, cellule, puce...), avec son type et son 1er lien."""
    BLOCKS = {"h2", "h3", "h4", "caption", "td", "th", "li", "p", "div", "dt", "dd", "tr", "table", "ul"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.lines, self._txt, self._kind, self._link, self._skip = [], [], "", "", 0

    def _flush(self, kind=""):
        text = squash("".join(self._txt))
        if text:
            self.lines.append((self._kind, text, self._link))
        self._txt, self._kind, self._link = [], kind, ""

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in PageParser.SKIP or (tag == "span" and "display:none" in (a.get("style") or "").replace(" ", "")):
            self._skip += 1
        elif self._skip and tag == "span":
            self._skip += 1
        elif tag in self.BLOCKS:
            self._flush(tag)
        elif tag == "br":
            self._flush(self._kind)
        elif tag == "a" and not self._skip and not squash("".join(self._txt)):
            h = a.get("href", "")
            self._link = urllib.parse.unquote(h[6:]).split("#")[0] if h.startswith("/wiki/") else ""

    def handle_endtag(self, tag):
        if self._skip:
            if tag in PageParser.SKIP or tag == "span":
                self._skip -= 1
        elif tag in self.BLOCKS:
            self._flush()

    def handle_data(self, data):
        if not self._skip:
            self._txt.append(data)

    def close(self):
        super().close()
        self._flush()


def simple(s):
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def read_rosters(html):
    p = LineParser()
    p.feed(html)
    p.close()
    t = PageParser()
    t.feed(html)
    teams = {}
    for tab in t.tables:                               # tableau récapitulatif des équipes
        for i, row in enumerate(tab["rows"][:3]):
            heads = [simple(c["text"]) for c in row]
            if "official team name" in heads:
                k = heads.index("official team name")
                for r in tab["rows"][i + 1:]:
                    if len(r) > k and squash(r[k]["text"]):
                        teams[simple(r[k]["text"])] = squash(r[k]["text"])
    out, seen, team = [], set(), ""
    for kind, text, link in p.lines:
        m = re.match(r"^([^()\d]{4,60}?)\s*\(([A-Z]{3})\)", text)
        if m and " " in m.group(1).strip():
            nom = squash(re.sub(r"[‡†*#]", "", m.group(1)))
            if nom not in seen:
                seen.add(nom)
                out.append({"pcs_id": link, "nom": nom, "equipe": team or "—"})
            continue
        key = simple(text)
        known = [k for k in teams if key == k or (key.startswith(k + " ") and len(key) < len(k) + 60)]
        if known:
            team = teams[max(known, key=len)]
        elif kind in ("h3", "h4", "caption") and not key.startswith("as of"):
            team = text
    return out, p.lines


def read_ranking(tables):
    for t in tables:
        cols, rows = columns(t)
        if not cols or not {"rider", "rank", "points"} <= set(cols):
            continue
        out = {}
        for r in rows:
            if len(r) <= max(cols["rider"], cols["points"], cols["team"]):
                continue
            nom, wid = rider_of(r[cols["rider"]])
            m = re.match(r"[\d,]+(\.\d+)?", squash(r[cols["points"]]["text"]))
            if nom and m:
                out[nom] = (float(m.group(0).replace(",", "")), wid, team_of(r[cols["team"]]))
        if out:
            return out
    return {}


# Points par place (top 10), sur le modèle du barème UCI. C'est une estimation : Wikipédia ne donne que
# les 10 premiers, et seules les courses du WorldTour sont lues.
SCALE = {
    "tour": [1300, 1040, 880, 720, 600, 520, 440, 360, 280, 240],
    "gt": [1100, 885, 750, 610, 510, 440, 375, 305, 240, 205],
    "monument": [800, 640, 520, 440, 360, 280, 240, 200, 160, 135],
    "autre": [400, 320, 260, 220, 180, 140, 120, 100, 80, 68],
    "etape_tour": [210, 150, 110, 90, 70, 55, 45, 40, 35, 30],
    "etape_gt": [180, 130, 95, 80, 60, 45, 40, 35, 30, 25],
    "etape": [60, 40, 30, 25, 20, 15, 10, 8, 6, 4],
}
MONUMENTS = ("Milan–San Remo", "Tour of Flanders", "Paris–Roubaix", "Liège–Bastogne–Liège",
             "Giro di Lombardia", "Il Lombardia")


def race_kind(title):
    name = title[5:]
    return ("tour" if name == "Tour de France" else "gt" if name in ("Giro d'Italia", "Vuelta a España")
            else "monument" if name in MONUMENTS else "autre")


def season_form(entries, today):
    """Points de saison estimés, d'après les courses déjà récupérées."""
    years = {today.year} if today.month >= 7 else {today.year, today.year - 1}
    tot, races = {}, 0
    for e in entries:
        d = read_json(race_path(e["id"]), {})
        if int(e["page"][:4]) not in years or not d:
            continue
        k = race_kind(e["page"])
        st = SCALE["etape_tour" if k == "tour" else "etape_gt" if k == "gt" else "etape"]
        lists = [(d.get("result") or d.get("finals", {}).get("cg") or [], SCALE[k])]
        lists += [(x.get("res", []), st) for x in d.get("stages", {}).values()]
        races += any(r for r, _ in lists)
        for res, sc in lists:
            for r in res:
                if r["rank"] <= len(sc):
                    f = tot.setdefault(r["pcs_id"] or r["nom"], dict(r, points=0))
                    f["points"] += sc[r["rank"] - 1]
    log("  points de saison : %d coureurs, %d courses avec résultats" % (len(tot), races))
    return sorted(tot.values(), key=lambda f: (-f["points"], f["nom"]))


def collect_riders(entries):
    year = datetime.date.today().year
    riders, used = [], None
    for y in (year, year - 1):                         # en janvier, l'année en cours peut être incomplète
        page = get_page("List of %d UCI WorldTeams and riders" % y)
        if page is None:
            log("  effectifs %d : page pas encore créée" % y)
            continue
        riders, lines = read_rosters(page.html)
        nteams = len({r["equipe"] for r in riders})
        log("  effectifs %d : %d coureurs, %d équipes" % (y, len(riders), nteams))
        if len(riders) >= 200:
            used = y
            break
        log("  -> liste trop courte. Extrait de la page pour diagnostic :")
        for kind, text, _ in lines[60:110]:
            log("     [%s] %s" % (kind, text[:110]))
        riders = []
    page = get_page("UCI men's road racing world ranking")
    ranking = read_ranking(page.tables) if page else {}
    log("  classement UCI : %d coureurs avec points" % len(ranking))
    if not riders:
        raise RuntimeError("liste des coureurs illisible, l'ancienne est conservée")
    by_id = {r["pcs_id"]: r for r in riders if r["pcs_id"]}
    by_name = {r["nom"]: r for r in riders}

    def entry(nom, wid, team):
        r = by_id.get(wid) if wid else None
        r = r or by_name.get(nom)
        if r is None:                                  # coureur d'une équipe hors WorldTour
            r = {"pcs_id": wid, "nom": nom, "equipe": team or "—"}
            riders.append(r)
            by_name[nom] = r
            if wid:
                by_id[wid] = r
        return r

    official = set()
    for nom, (pts, wid, team) in ranking.items():
        r = entry(nom, wid, team)
        r["points"] = pts
        official.add(id(r))
    # Un coureur absent du haut du classement UCI ne peut pas dépasser le dernier coureur publié.
    top = min((v[0] for v in ranking.values()), default=0)
    form = season_form(entries, datetime.date.today())
    for f in form:
        r = entry(f["nom"], f["pcs_id"], f["equipe"])
        if id(r) not in official:
            r["points"] = min(f["points"], int(top) - 1) if top > 1 else f["points"]
    if form:
        for r in riders:
            r.setdefault("points", 0)
    log("  total : %d coureurs, dont %d avec des points" % (len(riders), sum(1 for r in riders if r.get("points"))))
    riders.sort(key=lambda r: (-r.get("points", 0), r["nom"]))
    save(os.path.join(DATA, "riders.json"), {"saison": used, "source": "Wikipédia (CC BY-SA)", "coureurs": riders})


# ---------------------------------------------------------------- Wikipédia

def get_page(title):
    """Renvoie la page analysée, ou None si elle n'existe pas (encore)."""
    q = urllib.parse.urlencode({"action": "parse", "page": title, "prop": "text", "redirects": 1,
                                "format": "json", "formatversion": 2, "maxlag": 5})
    req = urllib.request.Request(API + "?" + q, headers={"User-Agent": UA})
    last = None
    for attempt in range(3):
        time.sleep(PAUSE if attempt == 0 else 5 * attempt)
        try:
            with urllib.request.urlopen(req, timeout=40) as r:
                d = json.loads(r.read().decode("utf-8"))
        except (urllib.error.URLError, OSError, ValueError) as e:
            last = e
            continue
        if "parse" in d:
            p = PageParser()
            p.html = d["parse"]["text"]
            p.feed(p.html)
            return p
        code = d.get("error", {}).get("code", "?")
        if code == "missingtitle":
            return None
        last = "réponse Wikipédia : " + code
    raise RuntimeError(last)


# ---------------------------------------------------------------- fichiers

def read_json(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def save(path, obj):
    """Écrit seulement si c'est non vide et différent."""
    if not obj or read_json(path) == obj:
        return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
        f.write("\n")


# ---------------------------------------------------------------- calendrier

MONTHS = {m: i + 1 for i, m in enumerate("january february march april may june july august september "
                                         "october november december".split())}
FR = {"Tour of Flanders": "Tour des Flandres", "Milan–San Remo": "Milan-San Remo", "Paris–Roubaix": "Paris-Roubaix",
      "Liège–Bastogne–Liège": "Liège-Bastogne-Liège", "Giro di Lombardia": "Tour de Lombardie",
      "Il Lombardia": "Tour de Lombardie", "Giro d'Italia": "Tour d'Italie (Giro)",
      "Vuelta a España": "Tour d'Espagne (Vuelta)", "Paris–Nice": "Paris-Nice", "Gent–Wevelgem": "Gand-Wevelgem",
      "La Flèche Wallonne": "Flèche wallonne", "Volta a Catalunya": "Tour de Catalogne",
      "Tour of the Basque Country": "Tour du Pays basque", "Tour de Suisse": "Tour de Suisse",
      "Tour of Guangxi": "Tour du Guangxi", "Tour de Romandie": "Tour de Romandie"}


def race_path(rid):
    return os.path.join(DATA, "courses", rid + ".json")


def slug(title):
    t = unicodedata.normalize("NFD", title)
    return re.sub(r"[^a-z0-9]+", "-", "".join(c for c in t if not unicodedata.combining(c)).lower()).strip("-")


def nice(title):
    return "%s %s" % (FR.get(title[5:], title[5:].replace("–", "-")), title[:4])


def parse_dates(text, year):
    """'4–26 July', '28 February – 1 March', '12 April' -> (début, fin) en ISO, sinon None."""
    mon = "(" + "|".join(MONTHS) + ")"
    t = text.lower()
    m = re.search(r"(\d{1,2})(?:\s+%s)?\s*(?:–|-|—|to)\s*(\d{1,2})\s+%s" % (mon, mon), t)
    try:
        if m:
            b = datetime.date(year, MONTHS[m.group(4)], int(m.group(3)))
            a = datetime.date(year, MONTHS[m.group(2) or m.group(4)], int(m.group(1)))
            return (a.isoformat(), b.isoformat()) if a <= b else None
        m = re.search(r"(\d{1,2})\s+%s" % mon, t)
        if m:
            a = datetime.date(year, MONTHS[m.group(2)], int(m.group(1))).isoformat()
            return a, a
    except ValueError:
        pass
    return None


def read_calendar(page, year):
    out = {}
    for t in page.tables:
        heads = {simple(c["text"]) for r in t["rows"][:2] for c in r}
        listing = heads & {"race", "event", "races", "events"} and heads & {"date", "dates"}
        for r in t["rows"]:
            dates = next((d for d in (parse_dates(c["text"], year) for c in r) if d), None)
            if not dates:
                continue
            title = None
            for href, text in [x for c in r for x in c["links"]]:
                q = urllib.parse.parse_qs(urllib.parse.urlparse(href).query).get("title", [""])[0]
                name = urllib.parse.unquote(href[6:]).split("#")[0] if href.startswith("/wiki/") else q
                name = name.replace("_", " ")
                if name.startswith("%d " % year):
                    title = name
                    break
                if listing and not title and len(squash(text)) > 5:
                    title = "%d %s" % (year, squash(text))
            if title and not re.search(r"UCI|Women|Femmes|Championship|, Stage|season| in ", title):
                out.setdefault(title, dates)
    return out


def is_due(e, today):
    """Faut-il relire cette course ? On évite de solliciter Wikipédia pour rien."""
    day = datetime.date.fromisoformat
    checked = day(e["checked"]) if e.get("checked") else None
    if not e.get("start"):
        return checked != today
    start, end = day(e["start"]), day(e["end"])
    if today < start - datetime.timedelta(days=21):
        return False
    if today > end + datetime.timedelta(days=10):          # terminée : une dernière lecture suffit
        return checked is None or checked <= end + datetime.timedelta(days=10)
    return checked != today or today >= start - datetime.timedelta(days=3)


# ---------------------------------------------------------------- programme principal

def collect(e):
    """Lit une course et enregistre son fichier. Renvoie le contenu à jour."""
    title, old = e["page"], read_json(race_path(e["id"]), {})
    page = get_page(title)
    if page is None:
        log("  %s : page pas encore créée" % e["nom"])
        return old
    tables = list(page.tables)
    for x in sorted({x for x in page.links if re.match(re.escape(title) + r", (Stage|Prologue)", x)}):
        sub = get_page(x)
        tables += sub.tables if sub else []
    new = {"id": e["id"], "nom": e["nom"], "stages": {}, "finals": {}, "result": [], "startlist": []}
    if race_kind(title) in ("tour", "gt"):
        lst = get_page("List of teams and cyclists in the " + title)
        new["startlist"] = read_startlist(lst.tables) if lst else []
    new["startlist"] = new["startlist"] or read_startlist(page.tables)
    stages, new["finals"] = read_stages(tables)
    new["stages"] = {str(n): stages[n] for n in sorted(stages)}
    if not stages and (e.get("type") == "oneday" or e.get("start") == e.get("end")):
        new["finals"], new["result"] = {}, read_oneday(tables)
    # Une donnée connue n'est jamais effacée par une lecture vide.
    new["startlist"] = new["startlist"] or old.get("startlist", [])
    new["result"] = new["result"] or old.get("result", [])
    new["finals"] = dict(old.get("finals", {}), **new["finals"])
    for n, st in old.get("stages", {}).items():
        new["stages"][n] = dict(st, **new["stages"].get(n, {}))
    save(race_path(e["id"]), new)
    log("  %s : %d partants, %d étapes, finaux : %s%s" % (
        e["nom"], len(new["startlist"]), len(new["stages"]), ", ".join(new["finals"]) or "aucun",
        ", résultat OK" if new["result"] else ""))
    return new


def ping_online():
    """Signe de vie à Supabase : un projet gratuit sans activité pendant une semaine est mis en pause."""
    try:
        with open(os.path.join(ROOT, "js", "data.js"), encoding="utf-8") as f:
            js = f.read()
        url, key = (re.search(k + r":\s*'([^']*)'", js).group(1) for k in ("supabaseUrl", "supabaseKey"))
        if url and key:
            req = urllib.request.Request(url.rstrip("/") + "/rest/v1/rpc/cf_ping", b"{}",
                                         {"apikey": key, "Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=20) as r:
                log("Multijoueur : en marche (%s lobbies)." % r.read().decode().strip())
    except Exception as x:  # noqa: BLE001 - ne doit jamais bloquer les données
        log("Multijoueur : pas de réponse (%s)." % x)


def main():
    ping_online()
    today = datetime.date.today()
    custom = [c for c in (read_json(CONFIG) or {}).get("courses", []) if c.get("page")]
    old = read_json(os.path.join(DATA, "index.json"), {})
    prev = {x["id"]: x for x in old.get("courses", []) if x.get("page")}
    years = [today.year] + ([today.year + 1] if today.month >= 11 else []) + ([today.year - 1] if today.month < 7 else [])
    races, errors = {}, 0
    for y in sorted(years):
        try:
            cal = get_page("%d UCI World Tour" % y)
            found = read_calendar(cal, y) if cal else {}
            log("== Calendrier %d : %d courses" % (y, len(found)))
            races.update({t: {"id": slug(t), "nom": nice(t), "page": t, "start": d[0], "end": d[1]} for t, d in found.items()})
        except Exception as x:  # noqa: BLE001
            log("== Calendrier %d : [ERREUR] %s" % (y, x))
            errors += 1
    for p in prev.values():                                # calendrier illisible ou course ancienne : on garde
        races.setdefault(p["page"], {k: p.get(k) for k in ("id", "nom", "page", "start", "end", "type")})
    for c in custom:
        e = races.setdefault(c["page"], {"id": slug(c["page"]), "nom": c["page"], "page": c["page"], "start": None, "end": None})
        e["nom"] = c.get("nom") or e["nom"]
        e["type"] = c.get("type")
    entries = []
    for e in sorted(races.values(), key=lambda x: (x.get("start") or "", x["nom"])):
        e["checked"] = prev.get(e["id"], {}).get("checked")
        d = None
        if is_due(e, today):
            try:
                d = collect(e)
                e["checked"] = today.isoformat()
            except Exception as x:  # noqa: BLE001 - on continue avec la course suivante
                log("  %s : [ERREUR] %s" % (e["nom"], x))
                errors += 1
        d = d or read_json(race_path(e["id"]), {})
        e["gt"] = race_kind(e["page"]) in ("tour", "gt")
        e["oneday"] = e.get("type") == "oneday" or bool(e.get("start") and e["start"] == e["end"])
        e["partants"] = len(d.get("startlist", []))
        e["etapes"] = len(d.get("stages", {}))
        e["termine"] = bool(d.get("result") or d.get("finals", {}).get("cg"))
        entries.append({k: v for k, v in e.items() if v is not None})
    log("== Tous les coureurs")
    riders_ok = True
    try:
        collect_riders(entries)
    except Exception as x:  # noqa: BLE001
        log("  [ERREUR] %s" % x)
        riders_ok = False
    if old.get("courses") != entries:
        save(os.path.join(DATA, "index.json"), {
            "generated_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "source": "Wikipédia (CC BY-SA)", "courses": entries})
        log("Données mises à jour : %d courses, %d avec résultats." % (len(entries), sum(1 for e in entries if e["termine"] or e["etapes"])))
    else:
        log("Rien de nouveau.")
    # Rouge seulement si rien n'est utilisable : sinon ce qui a été récupéré doit être enregistré.
    return 1 if not entries or (errors and not riders_ok) else 0


if __name__ == "__main__":
    sys.exit(main())
