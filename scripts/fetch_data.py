#!/usr/bin/env python3
"""
Collecte des coureurs et des résultats depuis Wikipédia (en anglais), via son API publique.

Lit  scripts/courses.json , écrit dans  data/ :
  data/index.json               -> courses et étapes disponibles
  data/riders.json              -> tous les coureurs des équipes WorldTour + points du classement UCI
  data/<course>/startlist.json  -> coureurs engagés (si Wikipédia a la page, surtout les Grands Tours)
  data/<course>/stage-N.json    -> top 10 de l'étape ; gc.json = classement général final ; result.json = classique

Aucune bibliothèque à installer. Contenu Wikipédia sous licence CC BY-SA.
Un fichier existant n'est jamais remplacé par du vide ; une correction sur Wikipédia est reprise.
"""
import datetime
import json
import os
import re
import sys
import time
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
            out.append({"rank": int(m.group(1)), "pcs_id": wid, "nom": nom})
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


def read_stages(tables):
    """{numéro: résultats}, {numéro} des contre-la-montre par équipes, classement général final."""
    stages, ttt, gc = {}, set(), []
    for t in tables:
        cols, _ = columns(t)
        if not cols or "rank" not in cols:
            continue
        cap = t["caption"].lower()
        res = read_results(t)
        if "classification" in cap:
            if re.search(r"final general classification", cap) and res and not gc:
                gc = res
            continue
        m = re.search(r"stage (\d+)\b.*result", cap)
        if not m and not cap:
            m = re.match(r"stage (\d+)\b", t["heading"].lower())
        if not m:
            continue
        n = int(m.group(1))
        if res:
            stages.setdefault(n, res)
        elif "rider" not in cols:
            ttt.add(n)
    return stages, ttt - set(stages), gc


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


def collect_riders():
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
    for nom, (pts, wid, team) in ranking.items():
        hit = [r for r in riders if r["nom"] == nom or (wid and r["pcs_id"] == wid)]
        if hit:
            hit[0]["points"] = pts
        else:                                          # coureur d'une équipe hors WorldTour
            riders.append({"pcs_id": wid, "nom": nom, "equipe": team, "points": pts})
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


# ---------------------------------------------------------------- programme principal

def collect(c):
    title, cdir = c["page"], os.path.join(DATA, c["id"])
    main_page = get_page(title)
    if main_page is None:
        log("  page « %s » introuvable (pas encore créée, ou titre mal écrit)." % title)
        return set()

    lst = get_page("List of teams and cyclists in the " + title)
    sl = read_startlist((lst.tables if lst else []) + main_page.tables)
    save(os.path.join(cdir, "startlist.json"), sl)
    log("  coureurs engagés : %s" % (len(sl) if sl else "liste absente de Wikipédia, utilise l'import CSV"))

    if c.get("type") == "oneday":
        res = read_oneday(main_page.tables)
        save(os.path.join(cdir, "result.json"), res)
        log("  résultat : %s" % ("%d classés" % len(res) if res else "pas encore"))
        return set()

    tables = list(main_page.tables)
    subs = sorted({x for x in main_page.links if re.match(re.escape(title) + r", (Stage|Prologue)", x)})
    for s in subs:
        p = get_page(s)
        if p:
            tables += p.tables
    stages, ttt, gc = read_stages(tables)
    for n, res in stages.items():
        if 1 <= n <= int(c["stages"]):
            save(os.path.join(cdir, "stage-%d.json" % n), res)
    save(os.path.join(cdir, "gc.json"), gc)
    log("  étapes avec résultat : %s" % (", ".join(map(str, sorted(stages))) or "aucune"))
    if ttt:
        log("  contre-la-montre par équipes : %s" % ", ".join(map(str, sorted(ttt))))
    log("  classement général final : %s" % ("%d classés" % len(gc) if gc else "pas encore"))
    return ttt


def index_entry(c, ttt):
    cdir = os.path.join(DATA, c["id"])
    if c.get("type") == "oneday":
        todo = [("result", "Résultat")]
    else:
        todo = [("stage-%d" % i, "Étape %d" % i) for i in range(1, int(c["stages"]) + 1)]
        todo.append(("gc", "Classement général"))
    stages = []
    for sid, nom in todo:
        e = {"id": sid, "nom": nom, "has_results": bool(read_json(os.path.join(cdir, sid + ".json"), []))}
        if sid.startswith("stage-") and int(sid[6:]) in ttt:
            e["note"] = "par équipes, à saisir à la main"
        stages.append(e)
    return {"id": c["id"], "nom": c.get("nom") or c["id"],
            "startlist_count": len(read_json(os.path.join(cdir, "startlist.json"), [])), "stages": stages}


def main():
    cfg = read_json(CONFIG)
    if not cfg or not cfg.get("courses"):
        log("[ERREUR] scripts/courses.json est vide ou mal écrit (virgule ou guillemet en trop ?).")
        return 2
    old = read_json(os.path.join(DATA, "index.json"), {})
    entries, errors, riders_ok = [], 0, True
    log("== Tous les coureurs")
    try:
        collect_riders()
    except Exception as e:  # noqa: BLE001
        log("  [ERREUR] %s" % e)
        riders_ok = False
    for c in cfg["courses"]:
        log("== %s" % c.get("id", "?"))
        if not c.get("id") or not c.get("page") or (c.get("type") != "oneday" and not c.get("stages")):
            log('  [ERREUR] il faut "id", "page", et "stages" (ou "type": "oneday").')
            errors += 1
            continue
        prev = next((x for x in old.get("courses", []) if x["id"] == c["id"]), {"stages": []})
        ttt = {int(s["id"][6:]) for s in prev["stages"] if s.get("note")}
        try:
            ttt |= collect(c)
        except Exception as e:  # noqa: BLE001 - on continue avec la course suivante
            log("  [ERREUR] %s" % e)
            errors += 1
        entries.append(index_entry(c, ttt))
    if old.get("courses") != entries:
        save(os.path.join(DATA, "index.json"), {
            "generated_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "source": "Wikipédia (CC BY-SA)", "courses": entries})
        log("Données mises à jour.")
    else:
        log("Rien de nouveau.")
    # Rouge seulement si tout a échoué : sinon les courses récupérées doivent être enregistrées.
    return 1 if not riders_ok and errors == len(cfg["courses"]) else 0


if __name__ == "__main__":
    sys.exit(main())
