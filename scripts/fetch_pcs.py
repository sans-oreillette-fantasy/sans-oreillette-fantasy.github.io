#!/usr/bin/env python3
"""
Collecte des startlists et des résultats depuis ProCyclingStats (PCS).

Ce script lit  scripts/courses.json  puis écrit des fichiers JSON dans  data/ :
  data/index.json                      -> liste des courses et des étapes disponibles
  data/<course>/startlist.json         -> coureurs engagés
  data/<course>/<étape>.json           -> classement (top 60) d'une étape

Le site lit ensuite ces fichiers (aucun serveur à gérer).
Il est lancé automatiquement par GitHub Actions (voir .github/workflows/update-data.yml).

Respect de la source :
  * une pause entre deux requêtes ;
  * une étape déjà récupérée n'est jamais redemandée ;
  * on s'arrête à la première étape sans résultat (les suivantes n'en ont pas non plus) ;
  * le classement général est lu sur la page de la dernière étape (aucune requête en plus).
PCS interdit l'usage d'outils automatiques dans ses conditions d'utilisation : garde un usage
personnel et occasionnel, et ne multiplie pas les courses suivies.

Usage :  python scripts/fetch_pcs.py [--force] [--pause 4]
"""
import argparse
import datetime
import json
import os
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
CONFIG = os.path.join(ROOT, "scripts", "courses.json")
TOP_N = 60

PARTICLES = {"van", "der", "den", "de", "da", "di", "del", "della", "la", "le",
             "von", "ten", "ter", "dos", "du", "des"}


# ---------------------------------------------------------------- fonctions pures

def display_name(raw):
    """'POGAČAR Tadej' -> 'Tadej Pogačar' ; 'VAN DER POEL Mathieu' -> 'Mathieu Van der Poel'."""
    tokens = str(raw or "").split()
    last = []
    while tokens and tokens[0].isupper():
        last.append(tokens.pop(0))
    if not last or not tokens:
        return " ".join(str(raw or "").split())
    fixed = []
    for i, t in enumerate(last):
        low = t.lower()
        fixed.append(low if (i > 0 and low in PARTICLES) else t.title())
    return " ".join(tokens + fixed)


def pcs_id(url):
    """'rider/tadej-pogacar' -> 'tadej-pogacar'."""
    url = str(url or "").strip().strip("/")
    return url.split("/")[-1] if url else ""


def course_stages(course):
    """Liste ordonnée des étapes à suivre : [{'id', 'nom', 'path'}]."""
    race = course["pcs_race"].strip("/")
    if course.get("type", "stages") == "oneday":
        return [{"id": "result", "nom": "Résultat", "path": race + "/result"}]
    n = int(course.get("stages", 0))
    stages = [{"id": "stage-%d" % i, "nom": "Étape %d" % i, "path": "%s/stage-%d" % (race, i)}
              for i in range(1, n + 1)]
    if course.get("classement_general", True) and n:
        stages.append({"id": "gc", "nom": "Classement général", "path": race + "/gc"})
    return stages


def clean_results(rows):
    """Garde les classés (rang entier), triés, limités au top N."""
    out = []
    for r in rows or []:
        rank = r.get("rank")
        try:
            rank = int(rank)
        except (TypeError, ValueError):
            continue
        if rank < 1:
            continue
        out.append({"rank": rank, "pcs_id": pcs_id(r.get("rider_url")),
                    "nom": display_name(r.get("rider_name"))})
    out.sort(key=lambda x: x["rank"])
    return out[:TOP_N]


def clean_startlist(rows):
    seen, out = set(), []
    for r in rows or []:
        pid = pcs_id(r.get("rider_url"))
        nom = display_name(r.get("rider_name"))
        key = pid or nom
        if not key or key in seen:
            continue
        seen.add(key)
        out.append({"pcs_id": pid, "nom": nom, "equipe": str(r.get("team_name") or "—")})
    out.sort(key=lambda x: x["nom"].lower())
    return out


# ---------------------------------------------------------------- entrées / sorties

def read_json(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def write_json(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
        f.write("\n")


def log(msg):
    print(msg, flush=True)


# ---------------------------------------------------------------- accès à PCS

def load_lib():
    try:
        from procyclingstats import RaceStartlist, Stage  # type: ignore
    except ImportError:
        log("[ERREUR] Le paquet 'procyclingstats' n'est pas installé (pip install procyclingstats).")
        sys.exit(2)
    return RaceStartlist, Stage


def fetch_startlist(RaceStartlist, race):
    return clean_startlist(RaceStartlist(race.strip("/") + "/startlist").startlist())


def fetch_stage(Stage, path, with_gc=False):
    """Résultats de l'étape, et (si demandé) le classement général lu sur la même page."""
    st = Stage(path)
    res = clean_results(st.results())
    gc = clean_results(st.gc()) if with_gc else []
    return res, gc


# ---------------------------------------------------------------- programme principal

def build_index(courses):
    out = []
    for c in courses:
        cdir = os.path.join(DATA, c["id"])
        stages = []
        for s in course_stages(c):
            res = read_json(os.path.join(cdir, s["id"] + ".json"), [])
            stages.append({"id": s["id"], "nom": s["nom"], "has_results": bool(res)})
        sl = read_json(os.path.join(cdir, "startlist.json"), [])
        out.append({"id": c["id"], "nom": c.get("nom") or c["id"],
                    "startlist_count": len(sl), "stages": stages})
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true", help="redemande tout, même ce qui existe déjà")
    ap.add_argument("--pause", type=float, default=4.0, help="secondes entre deux requêtes")
    args = ap.parse_args()

    cfg = read_json(CONFIG)
    if not cfg or not cfg.get("courses"):
        log("[ERREUR] scripts/courses.json est vide ou illisible.")
        return 2
    courses = cfg["courses"]

    RaceStartlist, Stage = load_lib()
    ok, errors = 0, 0
    first = [True]

    def pause():
        if not first[0]:
            time.sleep(args.pause)
        first[0] = False

    for c in courses:
        cid = c["id"]
        cdir = os.path.join(DATA, cid)
        stages = course_stages(c)
        log("== %s (%s)" % (cid, c["pcs_race"]))

        # Startlist : on la redemande tant qu'aucun résultat n'existe (elle peut encore bouger).
        sl_path = os.path.join(cdir, "startlist.json")
        have_results = any(os.path.exists(os.path.join(cdir, s["id"] + ".json")) for s in stages)
        if args.force or not os.path.exists(sl_path) or not have_results:
            pause()
            try:
                sl = fetch_startlist(RaceStartlist, c["pcs_race"])
                if sl:
                    write_json(sl_path, sl)
                    log("  startlist : %d coureurs" % len(sl))
                    ok += 1
                else:
                    log("  startlist : vide (pas encore publiée ?)")
            except Exception as e:  # noqa: BLE001 - on continue avec la course suivante
                log("  [ERREUR] startlist : %s" % e)
                errors += 1

        # Résultats : dans l'ordre, on s'arrête à la première étape sans résultat.
        # Le classement général (gc.json) est lu sur la page de la dernière étape.
        real = [x for x in stages if x["id"] != "gc"]
        want_gc = any(x["id"] == "gc" for x in stages)
        gc_path = os.path.join(cdir, "gc.json")
        for s in real:
            path = os.path.join(cdir, s["id"] + ".json")
            is_last = s is real[-1]
            need_gc = want_gc and is_last and not os.path.exists(gc_path)
            if os.path.exists(path) and not args.force and not need_gc:
                continue
            pause()
            try:
                res, gc = fetch_stage(Stage, s["path"], want_gc and is_last)
            except Exception as e:  # noqa: BLE001
                log("  %s : pas de résultat (%s)" % (s["nom"], str(e)[:80]))
                res, gc = [], []
            if not res:
                log("  %s : pas encore de résultat, on s'arrête là." % s["nom"])
                break
            if args.force or not os.path.exists(path):
                write_json(path, res)
                log("  %s : %d classés" % (s["nom"], len(res)))
                ok += 1
            if gc:
                write_json(gc_path, gc)
                log("  Classement général : %d classés" % len(gc))
                ok += 1

    # index.json : réécrit seulement si le contenu a changé (évite un commit à chaque exécution).
    new_courses = build_index(courses)
    old = read_json(os.path.join(DATA, "index.json"), {})
    if old.get("courses") != new_courses:
        write_json(os.path.join(DATA, "index.json"), {
            "generated_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "courses": new_courses})
        log("index.json mis à jour.")
    else:
        log("index.json inchangé.")

    log("Terminé : %d récupération(s) réussie(s), %d erreur(s)." % (ok, errors))
    return 1 if (errors and not ok) else 0


if __name__ == "__main__":
    sys.exit(main())
