#!/usr/bin/env python3
"""
Collecte des coureurs et des résultats depuis Wikipédia (en anglais), via son API publique.

Lit les calendriers hommes et femmes, du WorldTour aux circuits continentaux (et les courses ajoutées dans
scripts/courses.json), écrit dans data/ :
  data/index.json         -> toutes les courses disponibles, avec leurs dates
  data/courses/<id>.json  -> partants, abandons, étapes, classement général du jour, classements finaux
  data/riders.json        -> tous les coureurs WorldTour + points
  data/riders-femmes.json -> les coureuses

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
UA = "SansOreilletteFantasyBot/2.0 (%s) python-urllib" % (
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
                             "span": int(re.sub(r"\D", "", a.get("colspan") or "") or 1),
                             "down": int(re.sub(r"\D", "", a.get("rowspan") or "") or 1)}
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


def missed(text):
    """Une seule cellule : voir first_missed."""
    return first_missed([{"text": text}])


def first_missed(row):
    """'DNF-5' (abandon pendant l'étape 5) -> 6 ; 'DNS-5' (non-partant) -> 5 ; None si le coureur court toujours."""
    for c in row:
        m = re.fullmatch(r"(DNF|DNS|OTL|HD|AB|NP|DSQ|EXC|EX|NTS|FDC|FC|DES)\W*(?:stage\s*)?(\d{1,2})\W*", squash(c["text"]), re.I)
        if m:
            return int(m.group(2)) + (0 if m.group(1).upper() in ("DNS", "NP", "NTS") else 1)
    return None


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
                e = {"pcs_id": wid, "nom": nom, "equipe": team_of(r[cols["team"]]) or "—"}
                out.append(dict(e, out=first_missed(r)) if first_missed(r) else e)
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


def grid(table):
    """Lignes complètes : une cellule qui s'étend sur plusieurs lignes ou colonnes est répétée partout."""
    out, hold = [], {}
    for row in table["rows"]:
        line, x, cells = [], 0, list(row)
        while cells or any(k >= x and v[1] > 0 for k, v in hold.items()):
            if hold.get(x, (None, 0))[1] > 0:
                c, n = hold[x]
                hold[x] = (c, n - 1)
                line.append(c)
                x += 1
            elif cells:
                c = cells.pop(0)
                for _ in range(max(1, c["span"])):
                    hold[x] = (c, c["down"] - 1)
                    line.append(c)
                    x += 1
            else:
                line.append(None)
                x += 1
        out.append(line)
    return out


LEADERS = [("pts", "points"), ("mont", "mountain"), ("jeunes", "young"), ("combatif", "combativ")]


def read_leaders(tables):
    """Tableau « Classification leadership by stage » : {n: {pts, mont, jeunes, combatif}} et super-combatif."""
    for t in tables:
        rows = grid(t)
        for i, head in enumerate(rows[:3]):
            names = [simple(c["text"]) if c else "" for c in head]
            if not names or names[0] != "stage" or not any("winner" in n for n in names) or not any("points" in n for n in names):
                continue
            cols = {k: x for k, w in LEADERS for x, n in enumerate(names) if w in n}
            days, best = {}, None
            for r in rows[i + 1:]:
                if not r or not r[0]:
                    continue
                first = squash(r[0]["text"])
                got = {}
                for k, x in cols.items():
                    c = r[x] if len(r) > x else None
                    if c and c["links"]:                   # « no award » et cases vides n'ont pas de lien
                        nom, wid = rider_of(c)
                        if nom:
                            got[k] = {"rank": 1, "pcs_id": wid, "nom": nom}
                m = re.match(r"(\d+)\b", first)
                if m and got:
                    days[int(m.group(1))] = got
                elif first.lower().startswith("final"):
                    best = got.get("combatif")
            if days:
                return days, best
    return {}, None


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
    "Pro": [200, 150, 125, 100, 85, 70, 60, 50, 40, 35], "etape_Pro": [20, 15, 10, 5, 3],
    ".1": [125, 85, 70, 60, 50, 40, 35, 30, 25, 20], "etape_.1": [14, 5, 3],
    ".2": [40, 30, 25, 20, 15, 10, 5, 3, 3, 3], "etape_.2": [7, 3, 1],
}
MONUMENTS = ("Milan–San Remo", "Tour of Flanders", "Paris–Roubaix", "Liège–Bastogne–Liège",
             "Giro di Lombardia", "Il Lombardia")


def race_kind(title):
    name = short(title)
    return ("tour" if name == "Tour de France" else "gt" if name in ("Giro d'Italia", "Vuelta a España")
            else "monument" if name in MONUMENTS else "autre")


def kind_of(e):
    """Barème d'une course : le nom pour le WorldTour, le niveau pour les autres."""
    if e.get("niv") in ("Pro", ".1", ".2"):
        return e["niv"]
    return race_kind(e["page"]) if e.get("page") else "autre"


def season_form(entries, today, sexe="H"):
    """Points de saison estimés, d'après les courses déjà récupérées."""
    years = {today.year} if today.month >= 7 else {today.year, today.year - 1}
    tot, races = {}, 0
    for e in entries:
        d = read_json(race_path(e["id"]), {})
        if e.get("sexe", "H") != sexe or int(e["id"][:4]) not in years or not d:
            continue
        k = kind_of(e)
        st = SCALE["etape_tour" if k == "tour" else "etape_gt" if k == "gt" else "etape" if k in ("monument", "autre") else "etape_" + k]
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


# ---------------------------------------------------------------- catégories (grimpeur, sprinteur...)

# Mot trouvé dans la fiche Wikipédia du coureur -> catégorie du jeu
TYPES = [("sprint", "Sprint"), ("puncheur", "Puncheur"), ("classic", "Puncheur"), ("climb", "Grimpeur"),
         ("time tria", "Rouleur"), ("rouleur", "Rouleur"), ("breakaway", "Baroudeur"), ("lead-out", "Sprint"), ("lead out", "Sprint"),
         ("all-round", "Polyvalent"), ("all round", "Polyvalent"), ("domestique", "Équipier")]


def type_of(text):
    """Catégorie d'après le début de la fiche : case « ridertype », sinon « role », sinon « specialising as a ... »."""
    found = [m.group(1)[:600] for m in (re.search(r"\|\s*%s\s*=(.*?)(?=\n\s*\|\s*\w[\w \-]*=|\n\}\}|\Z)" % k, text, re.I | re.S)
                                        for k in (r"rider[ _]?type", "role")) if m]
    found += re.findall(r"speciali[sz]\w*\s+(?:as|in)\s+([^.\n]{0,60})", text, re.I)[:1]
    for f in found:
        low = f.lower()
        hits = sorted((low.find(w), c) for w, c in TYPES if w in low)
        if hits:
            return hits[0][1]                          # la première spécialité citée
    return None


def fetch_types(titles):
    """{identifiant: catégorie}, 50 fiches par demande."""
    out = {}
    for i in range(0, len(titles), 50):
        ask, cont = titles[i:i + 50], {}
        for _ in range(10):                            # Wikipédia peut répondre en plusieurs morceaux
            d = api_json(dict({"action": "query", "prop": "revisions", "rvprop": "content", "rvslots": "main", "rvsection": 0,
                               "redirects": 1, "titles": "|".join(t.replace("_", " ") for t in ask)}, **cont))
            q = d.get("query", {})
            back = {x["to"]: x["from"] for k in ("normalized", "redirects") for x in q.get(k, [])}
            for p in q.get("pages", []):
                rev = (p.get("revisions") or [{}])[0].get("slots", {}).get("main", {}).get("content", "")
                cat = type_of(rev)
                if cat:
                    t = p["title"]
                    for name in {t, back.get(t, t), back.get(back.get(t, t), t)}:
                        out[name.replace(" ", "_")] = cat
            cont = d.get("continue") or {}
            if not cont:
                break
    return out


def add_categories(riders, entries, old, today):
    """Remplit r["cat"]. Les fiches ne sont relues qu'une fois par semaine (ou pour un nouveau coureur)."""
    known = {r["pcs_id"] or r["nom"].replace(" ", "_"): r["cat"] for r in old.get("coureurs", []) if r.get("cat")}
    same = old.get("fiches_v") == VERSION                   # la lecture a changé : on redemande tout
    asked = set(old.get("fiches", [])) if same else set()
    last = old.get("fiches_le") if same else None
    due = not last or (today - datetime.date.fromisoformat(last)).days >= 7
    def key(r):                                            # sans lien vers sa fiche, on essaie son nom
        return r["pcs_id"] or r["nom"].replace(" ", "_")

    ids = [key(r) for r in riders if NAME.search(r["nom"])]
    todo = ids if due else [i for i in ids if i not in asked]
    if todo:
        try:
            got = fetch_types(todo)
            known.update(got)
            log("  catégories : %d fiches lues, %d reconnues" % (len(todo), len(got)))
            last = today.isoformat() if due else last
            asked.update(todo)
        except Exception as x:  # noqa: BLE001 - les catégories ne doivent pas bloquer la liste
            log("  catégories : [ERREUR] %s" % x)
    # Un top 10 au général final d'un Grand Tour des deux dernières saisons = coureur de classement général
    gc = set()
    for e in entries:
        big = race_kind(e.get("page") or "") in ("tour", "gt") or (
            e.get("sexe") == "F" and re.search(r"Tour de France Femmes|Giro d'Italia Women|Vuelta Femenina", e.get("page") or ""))
        if big and int(e["id"][:4]) >= today.year - 1:
            gc |= {x["pcs_id"] or x["nom"] for x in read_json(race_path(e["id"]), {}).get("finals", {}).get("cg", [])}
    for r in riders:
        cat = "GC" if (r["pcs_id"] or r["nom"]) in gc else known.get(key(r))
        if cat:
            r["cat"] = cat
    log("  catégories : %d coureurs sur %d" % (sum(1 for r in riders if r.get("cat")), len(riders)))
    return {"fiches_v": VERSION, "fiches_le": last, "fiches": sorted(asked & set(ids))}


def same_teams(riders):
    """Une seule écriture par équipe (« Lidl–Trek » et « Lidl-Trek »). « ___ » veut dire équipe inconnue."""
    names = {}
    for r in riders:
        if not NAME.search(r["equipe"]):
            r["equipe"] = "—"
        names.setdefault(plain(r["equipe"]), []).append(r["equipe"])
    best = {k: max(sorted(set(v)), key=v.count) for k, v in names.items()}
    for r in riders:
        r["equipe"] = best[plain(r["equipe"])]


def scrub(d):
    """Retire d'une course déjà enregistrée les classements où des numéros ont été lus à la place des noms."""
    def ok(li):
        return all(NAME.search(x.get("nom", "")) for x in li)
    if not ok(d.get("result", [])):
        d["result"] = []
    d["finals"] = {k: v for k, v in d.get("finals", {}).items() if ok(v)}
    for st in d.get("stages", {}).values():
        for k in ("res", "cg"):
            if not ok(st.get(k, [])):
                del st[k]
        if st.get("annexes"):
            st["annexes"] = {k: v for k, v in st["annexes"].items() if ok(v)}
    d["stages"] = {n: st for n, st in d.get("stages", {}).items() if st}
    return d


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
    by_name = {plain(r["nom"]): r for r in riders}

    def entry(nom, wid, team):
        r = by_id.get(wid) if wid else None
        r = r or by_name.get(plain(nom))
        if r is None:                                  # coureur d'une équipe hors WorldTour
            r = {"pcs_id": wid, "nom": nom, "equipe": team or "—"}
            riders.append(r)
            by_name[plain(nom)] = r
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
        if f["points"] < 40 and f["pcs_id"] not in by_id and plain(f["nom"]) not in by_name:
            continue                                       # petit résultat d'un coureur continental : la liste resterait lisible
        r = entry(f["nom"], f["pcs_id"], f["equipe"])
        if id(r) not in official:
            r["points"] = min(f["points"], int(top) - 1) if top > 1 else f["points"]
    if form:
        for r in riders:
            r.setdefault("points", 0)
    log("  total : %d coureurs, dont %d avec des points" % (len(riders), sum(1 for r in riders if r.get("points"))))
    same_teams(riders)
    riders.sort(key=lambda r: (-r.get("points", 0), r["nom"]))
    path = os.path.join(DATA, "riders.json")
    more = add_categories(riders, entries, read_json(path, {}), datetime.date.today())
    save(path, dict({"saison": used, "source": "Wikipédia (CC BY-SA)", "coureurs": riders}, **more))


def collect_women(entries):
    """Effectifs féminins, complétés par les partantes et les résultats des courses déjà lues."""
    today, riders, used = datetime.date.today(), [], None
    for y in (today.year, today.year - 1):
        for title in ("List of %d UCI Women's Teams and riders", "List of %d UCI Women's WorldTeams and riders",
                      "List of %d UCI women's teams and riders", "List of %d UCI Women's Teams"):
            page = get_page(title % y)
            riders = read_rosters(page.html)[0] if page else []
            if len(riders) >= 80:
                used = y
                break
        if used:
            break
        riders = []
    log("  coureuses : %d dans les effectifs %s" % (len(riders), used or "(page non trouvée)"))
    names = Names(riders)
    for e in entries:
        if e.get("sexe") != "F" or int(e["id"][:4]) < today.year - 1:
            continue
        d = read_json(race_path(e["id"]), {})
        extra = [x for x in d.get("startlist", []) + d.get("result", []) if not names.find(x["nom"])]
        if extra:
            for x in extra:
                if not names.find(x["nom"]):
                    r = {"pcs_id": x.get("pcs_id", ""), "nom": x["nom"], "equipe": x.get("equipe") or "—"}
                    riders.append(r)
                    names.add(r)
    for r in riders:
        r["points"] = 0
    for f in season_form(entries, today, "F"):
        r = names.find(f["nom"])
        if r is None:
            r = {"pcs_id": f["pcs_id"], "nom": f["nom"], "equipe": f["equipe"] or "—", "points": 0}
            riders.append(r)
            names.add(r)
        r["points"] += f["points"]
    if len(riders) < 50:
        log("  coureuses : liste trop courte, l'ancienne est conservée")
        return
    same_teams(riders)
    riders.sort(key=lambda r: (-r["points"], r["nom"]))
    path = os.path.join(DATA, "riders-femmes.json")
    more = add_categories(riders, [e for e in entries if e.get("sexe") == "F"], read_json(path, {}), today)
    save(path, dict({"saison": used or today.year, "source": "Wikipédia (CC BY-SA)", "coureurs": riders}, **more))
    log("  coureuses : %d, dont %d avec des points" % (len(riders), sum(1 for r in riders if r["points"])))


# ---------------------------------------------------------------- Wikipédia

def api_json(params, lang="en"):
    """Interroge l'API, avec deux nouveaux essais en cas de panne passagère."""
    q = urllib.parse.urlencode(dict(params, format="json", formatversion=2, maxlag=5)).encode()
    req = urllib.request.Request(API.replace("//en.", "//%s." % lang), q, headers={"User-Agent": UA})
    last = None
    for attempt in range(3):
        time.sleep(PAUSE if attempt == 0 else 5 * attempt)
        try:
            with urllib.request.urlopen(req, timeout=40) as r:
                d = json.loads(r.read().decode("utf-8"))
        except (urllib.error.URLError, OSError, ValueError) as e:
            last = e
            continue
        code = d.get("error", {}).get("code")
        if not code or code == "missingtitle":
            return d
        last = "réponse Wikipédia : " + code
    raise RuntimeError(last)


def get_page(title, lang="en"):
    """Renvoie la page analysée, ou None si elle n'existe pas (encore)."""
    d = api_json({"action": "parse", "page": title, "prop": "text", "redirects": 1}, lang)
    if "parse" not in d:
        return None
    p = PageParser()
    p.html = d["parse"]["text"]
    p.feed(p.html)
    return p


# ---------------------------------------------------------------- Wikipédia en français et en espagnol
# L'anglais ne donne les partants que pour les Grands Tours, et seulement le porteur de chaque maillot.
# Le français et l'espagnol publient les partants (dossard, nom, abandon) de presque toutes les courses,
# et le français les classements annexes complets après chaque étape du Tour.

def plain(s):
    t = unicodedata.normalize("NFD", s.replace("ø", "o").replace("Ø", "O").replace("ł", "l").replace("đ", "d"))
    return re.sub(r"[^a-z0-9]+", " ", "".join(c for c in t if not unicodedata.combining(c)).lower()).strip()


class Names:
    """Retrouve un coureur connu malgré les différences d'écriture (Tom / Thomas Pidcock, Daniel / Daniel Felipe Martínez)."""

    def __init__(self, riders):
        self.list, self.exact = [], {}
        for r in riders:
            self.add(r)

    def add(self, r):
        w = plain(r.get("nom") or "").split()
        if w:
            self.list.append((set(w), w, r))
            self.exact.setdefault(" ".join(sorted(set(w))), r)

    def find(self, nom):
        words = plain(nom).split()
        if not words:
            return None
        hit = self.exact.get(" ".join(sorted(set(words))))
        if hit:
            return hit
        near = [r for w, _, r in self.list if len(words) > 1 and len(w) > 1 and (w <= set(words) or set(words) <= w)]
        if len(near) != 1:
            near = [r for _, o, r in self.list if len(o) > 1 and len(words) > 1 and o[1:] == words[1:] and o[0][0] == words[0][0]]
        return near[0] if len(near) == 1 else None


def lang_titles(title, lang="en"):
    """{langue: titre} de la même page dans les deux autres langues utiles (parmi en, fr, es)."""
    d = api_json({"action": "query", "prop": "langlinks", "titles": title, "lllimit": "max", "redirects": 1}, lang)
    links = [x for p in d.get("query", {}).get("pages", []) for x in p.get("langlinks", [])]
    return {x["lang"]: x.get("title") or x.get("*") for x in links if x["lang"] in ("en", "fr", "es")}


def read_dossards(html):
    """Partants d'une page française (Num, Coureur, Pos) ou espagnole (Dorsal, Ciclista, Posición), quelle que soit la mise en page."""
    p = LineParser()
    p.feed(html)
    p.close()
    lines, out, seen, team, on, i = p.lines, [], set(), "", False, 0
    while i < len(lines):
        text, key = lines[i][1], plain(lines[i][1])
        nxt = plain(lines[i + 1][1]) if i + 1 < len(lines) else ""
        if key in ("num", "dorsal", "no", "dossard") and nxt in ("coureur", "ciclista", "corredor"):
            j = i - 1
            while j > 0 and re.fullmatch(r"\(?[A-Z0-9]{3}\)?", lines[j][1]):
                j -= 1
            name = lines[j][1] if j >= 0 else ""
            code = r"\s*\([A-Z0-9]{3}\)$" if re.search(r" (ADQ|XRG|FDJ)$", name) else r"\s*\(?\b[A-Z0-9]{3}\)?$"
            team, on = squash(re.sub(code, "", name)) or name, True
            i += 2
            continue
        if key.startswith(("directeur sportif", "director deportivo")):
            on = False
        if on and re.fullmatch(r"\d{1,3}", text) and i + 1 < len(lines):
            raw = lines[i + 1][1]
            m = re.match(r"(.+?)\s*\([A-Z]{3}\)", raw)
            nom = squash(re.sub(r"[*†‡#]", "", m.group(1) if m else raw))
            if re.search(r"[^\W\d_]{2}", nom) and len(nom) < 60 and nom not in seen:
                seen.add(nom)
                e = {"nom": nom, "equipe": team or "—"}
                pos = lines[i + 2][1] if i + 2 < len(lines) else ""
                if missed(pos):
                    e["out"] = missed(pos)
                if not re.fullmatch(r"(NP|NTS|DNS)\W*", pos):       # inscrit mais non partant
                    out.append(e)
                i += 2
                continue
        i += 1
    teams = {e["equipe"] for e in out}
    return out if len(out) >= 50 and len(teams) >= 6 else []          # sinon la page est mal lue ou trop incomplète


ANNEXES = [("pts", ("par points",)), ("mont", ("montagne", "grimpeur")), ("jeunes", ("jeune",))]


def french_tables(page):
    """Classements individuels d'une page française : [(titre, intertitre, [{ rank, nom, equipe }])]."""
    out = []
    for t in page.tables:
        rows = grid(t)
        i = next((k for k, r in enumerate(rows[:4]) if any(c and plain(c["text"]) in RIDER_COL for c in r)), None)
        if i is None:
            continue
        x = next(k for k, c in enumerate(rows[i]) if c and plain(c["text"]) in RIDER_COL)
        tm = next((k for k, c in enumerate(rows[i]) if c and plain(c["text"]) == "equipe"), None)
        title = plain(" ".join([t["caption"]] + [c["text"] for r in rows[:i] for c in r[:1] if c] + [c["text"] for c in rows[i][:x][:1] if c]))
        li = []
        for r in rows[i + 1:]:
            if len(r) <= x or not r[0] or not r[x]:
                continue
            at = x                                         # « Coureur » peut couvrir aussi la colonne des places
            while at + 1 < len(r) and at + 1 < len(rows[i]) and rows[i][at + 1] is rows[i][x] and r[at] and not NAME.search(r[at]["text"]):
                at += 1
            if not r[at] or not NAME.search(r[at]["text"]):
                continue
            m = re.match(r"(\d{1,3})\s*(?:er|re|e|\.|º)?$", squash(r[0]["text"]))
            nom, _ = rider_of(r[at])
            if m and NAME.search(nom):
                y = {"rank": int(m.group(1)), "nom": nom}
                if tm is not None and len(r) > tm and r[tm]:
                    y["equipe"] = team_of(r[tm])
                li.append(y)
        if len(li) >= 3 and [y["rank"] for y in li[:3]] == [1, 2, 3]:
            out.append((title or plain(t["heading"]), plain(t["heading"]), li))
    return out


NAME = re.compile(r"[^\W\d_]{2}")         # au moins deux lettres : jamais un numéro
RIDER_COL = ("coureur", "coureurs", "coureuse", "coureuses")


def annexe_of(title):
    """pts, mont ou jeunes si le titre est celui d'un classement annexe individuel."""
    if "classement" not in title or "equipe" in title:
        return None
    return next((k for k, words in ANNEXES if any(w in title for w in words)), None)


def read_annexes(page):
    """Page française d'une étape : {pts, mont, jeunes} (10 premiers) et toutes les listes numérotées de la page."""
    found, lists = {}, []
    for title, _, li in french_tables(page):
        lists.append([{"rank": y["rank"], "nom": y["nom"]} for y in li])
        k = annexe_of(title)
        if k:
            found.setdefault(k, lists[-1][:10])
    return found, lists


def read_french_race(page, e, new, names, over):
    """Complète étapes, général, classements finaux ou résultat avec la page française de la course. Ne remplace rien."""
    oneday = e.get("type") == "oneday" or e.get("start") == e.get("end")
    for title, head, li in french_tables(page):
        if "equipe" in title or not (title.startswith("classement") or "resultat" in title):
            continue
        rows = [known(names, dict(y, equipe=y.get("equipe", ""))) for y in li]
        m = re.search(r"\b(\d{1,2})\s*(?:re|e|er|eme)?\s*etape", head) or re.search(r"\b(\d{1,2})\s*(?:re|e|er|eme)?\s*etape", title)
        n = m.group(1) if m else "0" if "prologue" in head + title else None
        k = annexe_of(title)
        if oneday:
            if not new["result"] and not k and over:
                new["result"] = rows[:15]
        elif n is not None:
            st = new["stages"].setdefault(n, {})
            if k:
                st.setdefault("annexes", {}).setdefault(k, rows[:10])
            elif "general" in title:
                st.setdefault("cg", rows[:10])
            elif not st.get("ttt"):
                st.setdefault("res", rows[:15])
        elif over:
            if k:
                new["finals"].setdefault(k, rows[:10])
            elif "general" in title or title in ("classement final", "classement"):
                new["finals"].setdefault("cg", rows[:10])
    new["stages"] = {n: st for n, st in sorted(new["stages"].items(), key=lambda x: int(x[0])) if st}


def known(names, e):
    """Entrée { rank, nom... } avec le nom et l'identifiant habituels du coureur quand on le reconnaît."""
    r = names.find(e["nom"])
    return dict(e, pcs_id=(r or {}).get("pcs_id", ""), nom=(r or e)["nom"])


def add_french(e, new, old, titles):
    """Complète une course avec les pages française et espagnole : partants, abandons, classements annexes, places 11 à 15."""
    roster = (read_json(os.path.join(DATA, "riders-femmes.json" if e.get("sexe") == "F" else "riders.json")) or {}).get("coureurs", [])
    lists, fr = [], None
    for lang in ("fr", "es"):
        page = get_page(titles[lang], lang) if titles.get(lang) else None
        if lang == "fr":
            fr = page
        got = read_dossards(page.html) if page else []
        if not got and lang == "fr" and page:            # Tour de France : la liste a sa propre page
            sub = next((x for x in page.links if x.startswith("Liste des coureurs d")), None)
            p2 = get_page(sub, "fr") if sub else None
            got = read_dossards(p2.html) if p2 else []
        lists.append(got)
    best = max(lists, key=len)
    names = Names(new["startlist"] + roster)
    if best and not new["startlist"]:
        teams, rows = {}, []
        for x in best:                                    # nom d'équipe habituel : celui de la majorité de ses coureurs connus
            r = names.find(x["nom"])
            rows.append((x, r))
            if r:
                teams.setdefault(x["equipe"], []).append(r["equipe"])
        teams = {k: max(set(v), key=v.count) for k, v in teams.items()}
        new["startlist"] = [dict({"pcs_id": (r or {}).get("pcs_id", ""), "nom": (r or x)["nom"], "equipe": teams.get(x["equipe"], x["equipe"])},
                                 **({"out": x["out"]} if x.get("out") else {})) for x, r in rows]
        names = Names(new["startlist"] + roster)
    index = {x["nom"]: x for x in new["startlist"]}
    for x in [x for li in lists for x in li if x.get("out")]:
        r = names.find(x["nom"])
        if r and r["nom"] in index:
            index[r["nom"]].setdefault("out", x["out"])
    done = 0
    if fr:
        read_french_race(fr, e, new, names, bool(e.get("end")) and e["end"] <= datetime.date.today().isoformat())
    if fr and new["stages"]:
        last = max(int(n) for n in new["stages"])
        links = {}
        for x in fr.links:
            m = re.match(r"(\d{1,2})(?:re|e) étape d", x)
            if m and e["id"][:4] in x:
                links.setdefault(m.group(1), x)
        for n, x in links.items():
            st = new["stages"].get(n)
            have = old.get("stages", {}).get(n, {}).get("annexes")
            if st is None or (have and e.get("v") == VERSION and int(n) < last - 1):   # une étape passée depuis deux jours ne bouge plus
                continue
            page = get_page(x, "fr")
            if not page:
                continue
            annexes, all_lists = read_annexes(page)
            if annexes:
                st["annexes"] = dict(st.get("annexes", {}), **{k: [known(names, y) for y in v] for k, v in annexes.items()})
                done += 1
            res = st.get("res", [])
            if len(res) == 10:                              # le sprint d'arrivée classe 15 coureurs : on complète le top 10
                for li in all_lists:
                    li = [known(names, y) for y in li]
                    if len(li) > 10 and [plain(y["nom"]) for y in li[:10]] == [plain(y["nom"]) for y in res]:
                        st["res"] = res + [dict(y, equipe=index.get(y["nom"], {}).get("equipe", "")) for y in li[10:15]]
                        break
    log("    français/espagnol : %d partants, %d abandons, %d étapes avec maillots complets" % (
        len(new["startlist"]), sum(1 for x in new["startlist"] if x.get("out")), done))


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
      "Vuelta a España": "Tour d'Espagne (Vuelta)", "Paris–Nice": "Paris-Nice", "Gent–Wevelgem": "Gand-Wevelgem", "Gent-Wevelgem": "Gand-Wevelgem",
      "La Flèche Wallonne": "Flèche wallonne", "Volta a Catalunya": "Tour de Catalogne",
      "Tour of the Basque Country": "Tour du Pays basque", "Tour de Suisse": "Tour de Suisse",
      "Tour of Guangxi": "Tour du Guangxi", "Tour de Romandie": "Tour de Romandie"}


def race_path(rid):
    return os.path.join(DATA, "courses", rid + ".json")


def slug(title):
    t = unicodedata.normalize("NFD", title)
    return re.sub(r"[^a-z0-9]+", "-", "".join(c for c in t if not unicodedata.combining(c)).lower()).strip("-")


def short(title):
    """'2026 Tour of Flanders (men's race)' -> 'Tour of Flanders'"""
    return re.sub(r"\s*\((wo)?men.s race\)$", "", title[5:])


def nice(title):
    extra = " (femmes)" if re.search(r"\(women.s race\)$", title) else ""
    return "%s %s%s" % (FR.get(short(title), short(title).replace("–", "-")), title[:4], extra)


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


# ---- tous les niveaux, hommes et femmes. Pour chaque série : les pages à essayer, dans l'ordre.
SERIES = [
    ("H", "WT", "", [("en", "%d UCI World Tour")]),
    ("F", "WT", "", [("en", "%d UCI Women's World Tour")]),
    ("H", "Pro", "", [("fr", "UCI ProSeries %d"), ("en", "%d UCI ProSeries")]),
    ("F", "Pro", "", [("fr", "UCI ProSeries féminine %d"), ("en", "%d UCI Women's ProSeries"), ("en", "%d UCI ProSeries (women)")]),
] + [("H", "", z, [("fr", "UCI %s Tour %%d" % z), ("en", "%%d UCI %s Tour" % z)]) for z in ("Europe", "Africa", "America", "Asia", "Oceania")] + [
    ("F", "", "", [("fr", "Calendrier international féminin UCI %d"), ("en", "%d in women's road cycling")]),
]
MOIS = [("jan", 1), ("fev", 2), ("feb", 2), ("mar", 3), ("avr", 4), ("apr", 4), ("mai", 5), ("may", 5), ("juin", 6), ("jun", 6),
        ("juil", 7), ("jul", 7), ("aou", 8), ("aug", 8), ("sep", 9), ("oct", 10), ("nov", 11), ("dec", 12)]


def any_dates(text, year):
    """'4 – 8 mars', '28 février – 1er mars', '13–15 February', '5 – 8 juill.' -> (début, fin) en ISO, sinon None."""
    nums, months = [], []
    for i, w in enumerate(plain(text).split()):
        m = re.fullmatch(r"(\d{1,2})(?:er|st|nd|rd|th)?", w)
        mon = next((v for k, v in MOIS if w.startswith(k)), None) if not m else None
        if m:
            nums.append((i, int(m.group(1))))
        elif mon:
            months.append((i, mon))
        elif re.fullmatch(r"20\d\d", w):
            year = int(w)
    if not nums or not months or len(nums) > 2:
        return None
    try:
        first = next((v for i, v in months if len(nums) > 1 and i < nums[1][0]), months[-1][1])
        a, b = datetime.date(year, first, nums[0][1]), datetime.date(year, months[-1][1], nums[-1][1])
    except ValueError:
        return None
    return (a.isoformat(), b.isoformat()) if a <= b else None


def read_series(page, year):
    """Calendrier d'un circuit : [{ nom, classe, start, end, article, vainqueur }]. Les courses annulées sont ignorées."""
    out = []
    for t in page.tables:
        rows = grid(t)
        for i, head in enumerate(rows[:3]):
            names = [plain(c["text"]) if c else "" for c in head]
            col = {k: next((x for x, n in enumerate(names) if n in w), None) for k, w in {
                "race": ("course", "race", "epreuve", "event", "evenement"), "date": ("date", "dates"),
                "cls": ("classe", "class", "cat", "rating", "categorie", "category"), "win": ("vainqueur", "winner", "vainqueure", "gagnante")}.items()}
            if col["race"] is None or col["date"] is None:
                continue
            for r in rows[i + 1:]:
                def cell(k):
                    return r[col[k]] if col[k] is not None and len(r) > col[k] else None
                c, when = cell("race"), any_dates((cell("date") or {"text": ""})["text"], year)
                nom = squash(re.sub(r"\(\s*\)|\[[^\]]*\]|[†‡*]", "", c["text"])) if c else ""
                win = squash(cell("win")["text"]) if cell("win") else ""
                if not when or len(nom) < 4 or re.match(r"(annul|cancel|report|postpon)", plain(win)):
                    continue
                link = next((urllib.parse.unquote(h[6:]).split("#")[0].replace("_", " ") for h, _ in c["links"]
                             if h.startswith("/wiki/") and str(year) in urllib.parse.unquote(h)), None)
                gen = next((urllib.parse.unquote(h[6:]).split("#")[0].replace("_", " ") for h, _ in c["links"]
                            if h.startswith("/wiki/") and ":" not in h), "")
                out.append({"general": gen, "nom": re.sub(r"\s*%d$" % year, "", nom), "classe": squash(cell("cls")["text"]) if cell("cls") else "",
                            "start": when[0], "end": when[1], "article": link, "vainqueur": squash(re.sub(r"\(.*", "", win))})
            break
    return out


def level(cls, default):
    """Niveau d'après la classe UCI : WT, Pro, .1 ou .2 ; None pour un championnat ou une autre catégorie."""
    c = cls.replace(" ", "")
    if "WT" in c:
        return "WT"
    if "Pro" in c:
        return "Pro"
    m = re.match(r"[12](\.[12])", c)
    return m.group(1) if m else default or None


COURANTS = set("tour grand prix femmes women ladies feminin feminine classic classique classica trofeo trophee trophy race cycling international "
               "circuit giro vuelta volta ronde course memorial criterium omloop grote prijs stage route".split())


def same_race(a, b):
    """Deux lignes de calendriers différents pour la même course ? Mêmes dates, même sexe et un mot du nom en commun."""
    def words(x):
        return {w for w in plain(x["nom"]).split() if len(w) > 3 and not w.isdigit() and w not in COURANTS}
    return a.get("sexe", "H") == b.get("sexe", "H") and a.get("start") == b.get("start") and a.get("end") == b.get("end") and bool(words(a) & words(b))


def all_calendars(y):
    """Toutes les courses de l'année y, dans l'ordre des niveaux, sans doublon."""
    races = []
    for sexe, niv, zone, sources in SERIES:
        best, label, others, before = [], "page pas encore créée", [], list(races)
        pro = any(x["sexe"] == sexe and x["niv"] == "Pro" for x in races)
        for lang, pattern in sources:
            page = get_page(pattern % y, lang)
            if not page:
                continue
            if niv == "WT":
                got = [{"id": slug(t), "nom": nice(t), "page": t, "start": d[0], "end": d[1], "classe": "WT"}
                       for t, d in read_calendar(page, y, sexe == "F").items()]
            else:
                got = []
                for x in read_series(page, y):
                    n = level(x["classe"], niv)
                    if not n or n == "WT" or (not niv and n == "Pro" and pro) or re.search(r"championna?t|championship|olymp|jeux|\bgames\b", plain(x["nom"])):
                        continue
                    e = {"nom": "%s %d" % (x["nom"], y), "start": x["start"], "end": x["end"], "classe": x["classe"] or niv, "niv": n, "vainqueur": x["vainqueur"]}
                    if x["article"]:
                        e["fr" if lang == "fr" else "page"] = x["article"]
                    e["general"] = x["general"]
                    e["id"] = slug("%d %s" % (y, x["nom"]))
                    if sexe == "F" and not re.search(r"femm|femin|femen|women|ladies|dames|donne|damas", e["id"]):
                        e["id"] += "-femmes"
                        e["nom"] += " (femmes)"
                    got.append(e)
            for e in got:
                e["sexe"] = sexe
                if sexe == "F" and e["id"] in {x["id"] for x in races} and not e["id"].endswith("-femmes"):
                    e["id"] += "-femmes"                   # même nom que la course des hommes
                    e["nom"] += "" if "femmes" in e["nom"].lower() else " (femmes)"
                men = {x[k] for x in races if x["sexe"] == "H" for k in ("page", "fr") if x.get(k)}
                if sexe == "F" and e.get("page") in men:   # jamais les résultats des hommes pour la course des femmes
                    e["page"] = re.sub(r" \(men's race\)$", "", e["page"]) + " (women's race)"
                if sexe == "F" and e.get("fr") in men:
                    del e["fr"]
            others.append(got)
            if len(got) > len(best):
                best, label = got, "%s:%s" % (lang, pattern % y)
        for e in best:                                     # l'autre langue connaît parfois l'article de la course
            for x in [x for got in others if got is not best for x in got if same_race(x, e)]:
                e.update({k: x[k] for k in ("page", "fr") if x.get(k) and not e.get(k)})
        kept = 0
        for e in best:
            e.update({"sexe": sexe, "niv": e.get("niv") or niv, "zone": zone})
            if any(x["id"] == e["id"] for x in races) or any(same_race(x, e) for x in before):
                continue
            races.append({k: v for k, v in e.items() if v not in ("", None)})
            kept += 1
        log("  %d %s %s : %d courses (%s)" % (y, "femmes" if sexe == "F" else "hommes", " ".join(x for x in ("UCI " + zone + " Tour" if zone else "", niv) if x) or "autres niveaux", kept, label))
    return races


def find_articles(races, today):
    """Cherche l'article de l'année des courses dont le calendrier ne donne que le nom (« 2026 X » en anglais, « X 2026 » en français)."""
    day = datetime.date.fromisoformat
    todo = []
    for e in races:
        if e.get("page") or e.get("fr") or not e.get("start") or e.get("niv") == "WT":
            continue
        near = day(e["start"]) - datetime.timedelta(days=21) <= today <= day(e["end"]) + datetime.timedelta(days=30)
        if e["start"] <= (today + datetime.timedelta(days=21)).isoformat() and (near or not e.get("cherche")) and e.get("cherche") != today.isoformat():
            todo.append(e)
    want = {"en": {}, "fr": {}}
    for e in todo:
        y = e["id"][:4]
        for nom in {re.sub(r"\s*\([^)]*\)", "", x).strip() for x in (re.sub(r"\s*%s( \(femmes\))?$" % y, "", e["nom"]), e.get("general") or "")} - {""}:
            if e.get("sexe") == "F" and not re.search(r"femm|femin|femen|women|ladies|dames|donne|damas", plain(nom)):
                want["en"]["%s %s (women's race)" % (y, nom)] = e
                want["fr"].update({"%s féminin %s" % (nom, y): e, "%s femmes %s" % (nom, y): e})
            else:                                          # sans mention, le titre serait celui de la course des hommes
                want["en"]["%s %s" % (y, nom)] = e
                want["fr"]["%s %s" % (nom, y)] = e
    found = 0
    for lang, titles in want.items():
        names = list(titles)
        for i in range(0, len(names), 50):
            q = api_json({"action": "query", "prop": "info", "titles": "|".join(names[i:i + 50]), "redirects": 1}, lang).get("query", {})
            real = {p["title"] for p in q.get("pages", []) if not p.get("missing") and not p.get("invalid")}
            step = {x["from"]: x["to"] for k in ("normalized", "redirects") for x in q.get(k, [])}
            for t in names[i:i + 50]:
                e, last = titles[t], step.get(step.get(t, t), step.get(t, t))
                if last in real and e["id"][:4] in last:   # une redirection vers l'article général ne compte pas
                    found += not (e.get("page") or e.get("fr"))
                    e.setdefault("fr" if lang == "fr" else "page", last)
    for e in todo:
        e["cherche"] = today.isoformat()
    if todo:
        log("== Articles : %d trouvés pour %d courses" % (found, len(todo)))


def read_calendar(page, year, women=False):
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
            if title and not re.search(r"UCI|Championship|, Stage|season| in " + ("" if women else r"|Women|Femmes"), title):
                out.setdefault(title, dates)
    return out


VERSION = 3        # à augmenter pour faire relire une fois les courses déjà récupérées


def is_due(e, today):
    """Faut-il relire cette course ? On évite de solliciter Wikipédia pour rien."""
    day = datetime.date.fromisoformat
    checked = day(e["checked"]) if e.get("checked") else None
    if checked and e.get("v") != VERSION and today >= day(e["start"] or "2999-01-01"):
        return True                                        # lue avant l'ajout des partants et des maillots
    if not e.get("page") and not e.get("fr"):
        return False                                       # calendrier seulement : pas de page à lire
    if not e.get("start"):
        return checked != today
    start, end = day(e["start"]), day(e["end"])
    if today < start - datetime.timedelta(days=21):
        return False
    if today > end + datetime.timedelta(days=10):          # terminée : une dernière lecture suffit
        return checked is None or checked <= end + datetime.timedelta(days=10)
    return checked != today or start - datetime.timedelta(days=3) <= today <= end + datetime.timedelta(days=2)


# ---------------------------------------------------------------- programme principal

def read_english(e, title, page, new):
    """Résultats de la page anglaise (et de ses pages d'étapes)."""
    tables = list(page.tables)
    for x in sorted({x for x in page.links if re.match(re.escape(title) + r", (Stage|Prologue)", x)}):
        sub = get_page(x)
        tables += sub.tables if sub else []
    if race_kind(title) in ("tour", "gt"):
        lst = get_page("List of teams and cyclists in the " + title)
        new["startlist"] = read_startlist(lst.tables) if lst else []
    new["startlist"] = new["startlist"] or read_startlist(page.tables)
    stages, new["finals"] = read_stages(tables)
    new["stages"] = {str(n): stages[n] for n in sorted(stages)}
    if stages:
        days, best = read_leaders(tables)
        for n, got in days.items():
            if n in stages:                                # seulement pour une étape déjà courue
                new["stages"][str(n)]["maillots"] = got
        if best:
            new["finals"]["super"] = [best]
    if not stages and (e.get("type") == "oneday" or e.get("start") == e.get("end")):
        new["finals"], new["result"] = {}, read_oneday(tables)


def state_of(e, d, today):
    """Ce que Wikipédia donne : 'complet', 'partiel', 'calendrier' ; 'avenir' tant que la course n'est pas finie."""
    st = list(d.get("stages", {}).values())
    if (e.get("end") or "9999") >= today.isoformat():
        return "avenir"
    if len(d.get("result", [])) >= 10 or (d.get("finals", {}).get("cg") and st and all(x.get("res") or x.get("ttt") for x in st)):
        return "complet"
    return "partiel" if d.get("result") or d.get("finals") or st else "calendrier"


def collect(e):
    """Lit une course et enregistre son fichier. Renvoie le contenu à jour."""
    title, old, titles = e.get("page"), scrub(read_json(race_path(e["id"]), {})), {}
    if e.get("fr"):
        titles = dict(lang_titles(e["fr"], "fr"), fr=e["fr"])
        if not title and e["id"][:4] in titles.get("en", ""):
            title = titles["en"]
    page = get_page(title) if title else None
    if page is None and not e.get("fr"):
        log("  %s : page pas encore créée" % e["nom"])
        return old
    new = {"id": e["id"], "nom": e["nom"], "stages": {}, "finals": {}, "result": [], "startlist": []}
    if page:
        read_english(e, title, page, new)
        titles = titles or lang_titles(title)
    try:
        add_french(e, new, old, {k: v for k, v in titles.items() if e["id"][:4] in v})
    except Exception as x:  # noqa: BLE001 - un complément ne doit pas bloquer les résultats
        log("    français/espagnol : [ERREUR] %s" % x)
    # Une donnée connue n'est jamais effacée par une lecture vide.
    gone = {x["nom"]: x["out"] for x in old.get("startlist", []) if x.get("out")}
    new["startlist"] = new["startlist"] or old.get("startlist", [])
    for x in new["startlist"]:                             # un abandon connu n'est pas oublié
        if x["nom"] in gone:
            x.setdefault("out", gone[x["nom"]])
    new["result"] = new["result"] or old.get("result", [])
    new["finals"] = dict(old.get("finals", {}), **new["finals"])
    for n, st in old.get("stages", {}).items():
        cur = new["stages"].get(n, {})
        if len(st.get("res", [])) > 10 and st["res"][:10] == cur.get("res"):
            cur["res"] = st["res"]                         # places 11 à 15 déjà connues
        new["stages"][n] = dict(st, **cur)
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


KEEP = ("id", "nom", "page", "fr", "start", "end", "type", "sexe", "niv", "zone", "classe", "vainqueur", "cherche")
BATCH = 150        # anciennes courses lues par mise à jour, pour ne pas surcharger Wikipédia


def main():
    ping_online()
    today = datetime.date.today()
    custom = [c for c in (read_json(CONFIG) or {}).get("courses", []) if c.get("page")]
    old = read_json(os.path.join(DATA, "index.json"), {})
    prev = {x["id"]: x for x in old.get("courses", []) if x.get("page") or x.get("niv")}
    years = [today.year] + ([today.year + 1] if today.month >= 11 else []) + ([today.year - 1] if today.month < 7 else [])
    races, errors, read = {}, 0, set()
    for y in sorted(years):
        try:
            log("== Calendriers %d" % y)
            got = all_calendars(y)
            ids, seen = {e["id"] for e in got}, [p for p in prev.values() if p["id"].startswith(str(y))]
            for e in got:                                  # un nom de course peut changer, pas l'identifiant utilisé par les lobbies
                twin = next((p for p in seen if p["id"] not in ids and same_race(p, e)), None) if e["id"] not in prev else None
                if twin:
                    e["id"], e["nom"] = twin["id"], twin["nom"]
                    ids.add(e["id"])
            races.update({e["id"]: e for e in got})
            read.update({str(y)} if got else ())
        except Exception as x:  # noqa: BLE001
            log("== Calendriers %d : [ERREUR] %s" % (y, x))
            errors += 1
    for p in prev.values():                                # calendrier illisible ou course ancienne : on garde
        if p["id"] in races:
            for k in ("page", "fr", "cherche"):
                if p.get(k):
                    races[p["id"]].setdefault(k, p[k])
        elif p.get("niv", "WT") == "WT" or p["id"][:4] not in read or p.get("etapes") or p.get("partants") or p.get("termine"):
            races[p["id"]] = {k: p.get(k) for k in KEEP}   # sinon : course retirée du calendrier (annulée)
    for c in custom:
        e = races.setdefault(slug(c["page"]), {"id": slug(c["page"]), "nom": c["page"], "page": c["page"], "start": None, "end": None})
        e["nom"] = c.get("nom") or e["nom"]
        e["type"] = c.get("type")
    for e in races.values():
        p = prev.get(e["id"], {})
        e["checked"], e["v"] = p.get("checked"), p.get("v")
        e.setdefault("sexe", "H")
        e.setdefault("niv", "WT")
    try:
        find_articles(list(races.values()), today)
    except Exception as x:  # noqa: BLE001
        log("== Articles : [ERREUR] %s" % x)
    # Les courses du moment d'abord. Les anciennes ensuite, les plus hautes et les plus récentes en premier, par lots.
    due = [e for e in races.values() if is_due(e, today)]
    recent = (today - datetime.timedelta(days=10)).isoformat()
    fresh = [e for e in due if (e.get("end") or "9999") >= recent]
    past = sorted((e for e in due if e not in fresh), key=lambda e: e["end"], reverse=True)
    past.sort(key=lambda e: ["WT", "Pro", ".1", ".2"].index(e["niv"]))
    if len(past) > BATCH:
        log("== %d anciennes courses à lire : %d cette fois, la suite aux prochaines mises à jour" % (len(past), BATCH))
    for e in fresh + past[:BATCH]:
        try:
            collect(e)
            e["checked"], e["v"] = today.isoformat(), VERSION
        except Exception as x:  # noqa: BLE001 - on continue avec la course suivante
            log("  %s : [ERREUR] %s" % (e["nom"], x))
            errors += 1
    entries = []
    for e in sorted(races.values(), key=lambda x: (x.get("start") or "", x["nom"])):
        raw = read_json(race_path(e["id"]), {})
        d = scrub(json.loads(json.dumps(raw)))
        if d != raw and raw:
            save(race_path(e["id"]), d)
        e["gt"] = race_kind(e.get("page") or "") in ("tour", "gt")
        e["oneday"] = e.get("type") == "oneday" or bool(e.get("start") and e["start"] == e["end"])
        e["partants"] = len(d.get("startlist", []))
        e["etapes"] = len(d.get("stages", {}))
        e["termine"] = bool(d.get("result") or d.get("finals", {}).get("cg"))
        e["etat"] = state_of(e, d, today)
        entries.append({k: v for k, v in e.items() if v not in (None, "") and k != "general"})
    log("== Bilan des courses finies : " + ", ".join("%d %s" % (sum(1 for e in entries if e["etat"] == k), k) for k in ("complet", "partiel", "calendrier")))
    log("== Tous les coureurs")
    riders_ok = True
    try:
        collect_riders(entries)
    except Exception as x:  # noqa: BLE001
        log("  [ERREUR] %s" % x)
        riders_ok = False
    try:
        collect_women(entries)
    except Exception as x:  # noqa: BLE001
        log("  coureuses : [ERREUR] %s" % x)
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
