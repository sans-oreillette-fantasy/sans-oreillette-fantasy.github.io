/* ============================================================
   Logique pure du jeu (aucun accès à la page).
   Testable avec Node : voir tests/logic.test.js
   ============================================================ */
(function (root) {
  'use strict';

  var counter = 0;
  function uid(prefix) {
    counter += 1;
    return (prefix || 'id') + Date.now().toString(36) + counter.toString(36) +
      Math.random().toString(36).slice(2, 6);
  }

  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /* ---------- Draft ---------- */

  function totalPicks(l) { return l.order.length * l.maxPicks; }
  function isDone(l) { return l.picks.length >= totalPicks(l); }
  function roundOf(l, i) { return Math.floor(i / l.order.length) + 1; }

  // Qui joue au pick numéro i (0-indexé) ? Ordre serpent : le tour pair est inversé.
  function playerAtPick(l, i) {
    var n = l.order.length;
    var round = Math.floor(i / n);
    var pos = i % n;
    var idx = (l.snake && round % 2 === 1) ? n - 1 - pos : pos;
    return l.order[idx];
  }

  function currentPlayerId(l) {
    return isDone(l) ? null : playerAtPick(l, l.picks.length);
  }

  function pickedIds(l) {
    var s = {};
    l.picks.forEach(function (p) { s[p.riderId] = true; });
    return s;
  }

  function available(l) {
    var s = pickedIds(l);
    return l.riders.filter(function (r) { return !s[r.id]; });
  }

  function riderById(l, id) {
    for (var i = 0; i < l.riders.length; i++) if (l.riders[i].id === id) return l.riders[i];
    return null;
  }

  function teamOf(l, playerId) {
    return l.picks
      .filter(function (p) { return p.playerId === playerId; })
      .map(function (p) { return { pick: p, rider: riderById(l, p.riderId) }; });
  }

  function makePick(l, riderId, now) {
    if (isDone(l)) throw new Error('Le draft est terminé.');
    if (!riderById(l, riderId)) throw new Error('Coureur inconnu.');
    if (pickedIds(l)[riderId]) throw new Error('Ce coureur est déjà pris.');
    var pid = currentPlayerId(l);
    var t = now || Date.now();
    l.picks.push({ n: l.picks.length + 1, playerId: pid, riderId: riderId, at: t });
    l.turnStartedAt = t;
    if (isDone(l)) l.status = 'termine';
    return pid;
  }

  function undoLast(l, now) {
    if (!l.picks.length) return null;
    var p = l.picks.pop();
    l.status = 'draft';
    l.turnStartedAt = now || Date.now();
    return p;
  }

  function bestAvailable(l) {
    var list = available(l).slice().sort(function (a, b) {
      return (b.points_base - a.points_base) || a.nom.localeCompare(b.nom);
    });
    return list[0] || null;
  }

  /* ---------- Scores ---------- */

  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }

  // Multiplicateur du n-ième coureur choisi par un joueur (index à partir de 0). 1 par défaut.
  function multAt(l, i) {
    var m = l.mults && l.mults[i];
    return (m === undefined || m === null || m === '' || !isFinite(Number(m))) ? 1 : Number(m);
  }

  function round2(n) { return Math.round(n * 100) / 100; }

  // Multiplicateur conseillé : choix 1 à 4 ×1, 5 à 8 ×2, à partir du 9e ×3.
  function advisedMult(i) { return i < 4 ? 1 : i < 8 ? 2 : 3; }

  // Points d'un coureur sur une course ou étape : import/saisie + points ajoutés par catégorie.
  function coursePoints(c, riderId) {
    return round2((c.bonus || []).reduce(function (s, b) { return b.riderId === riderId ? s + num(b.pts) : s; }, num(c.points[riderId])));
  }

  function riderTotal(l, riderId) {
    return l.courses.reduce(function (s, c) { return round2(s + coursePoints(c, riderId)); }, 0);
  }

  function scores(l) {
    var rows = l.order.map(function (pid) {
      var team = teamOf(l, pid);
      var perCourse = l.courses.map(function (c) {
        return round2(team.reduce(function (s, t, i) { return s + coursePoints(c, t.pick.riderId) * multAt(l, i); }, 0));
      });
      var total = round2(perCourse.reduce(function (a, b) { return a + b; }, 0));
      return { playerId: pid, perCourse: perCourse, total: total, rank: 0 };
    });
    rows.sort(function (a, b) { return b.total - a.total; });
    rows.forEach(function (r, i) {
      r.rank = (i > 0 && r.total === rows[i - 1].total) ? rows[i - 1].rank : i + 1;
    });
    return rows;
  }

  /* ---------- Création de lobby ---------- */

  // "Kévin" ou "Max | https://exemple.fr/max.jpg" — un joueur par ligne (ou séparés par des virgules)
  function parsePlayers(text) {
    var raw = String(text || '');
    var parts = raw.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
    if (parts.length === 1) parts = parts[0].split(/[,;]/).map(function (s) { return s.trim(); }).filter(Boolean);
    var seen = {};
    var players = [];
    parts.forEach(function (line) {
      var bits = line.split('|');
      var pseudo = bits[0].trim();
      var url = (bits[1] || '').trim();
      if (!pseudo) return;
      var key = pseudo.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      players.push({ id: uid('p'), pseudo: pseudo, avatar: /^https?:\/\//i.test(url) ? url : '' });
    });
    return players;
  }

  /* mode : 'hasard' (tous), 'liste' (tel quel), 'partiel' (seuls les joueurs de `tossed` sont tirés au sort :
     leur place est tirée au hasard, les autres gardent leur ordre entre eux). */
  function orderPlayers(ids, mode, tossed) {
    if (mode === 'hasard') return shuffle(ids);
    if (mode !== 'partiel') return ids.slice();
    var drawn = shuffle(ids.filter(function (x) { return tossed.indexOf(x) >= 0; }));
    var fixed = ids.filter(function (x) { return tossed.indexOf(x) < 0; });
    var slots = shuffle(ids.map(function (_, i) { return i; })).slice(0, drawn.length);
    return ids.map(function (_, i) { return slots.indexOf(i) >= 0 ? drawn.shift() : fixed.shift(); });
  }

  function createLobby(opts, riders) {
    var players = opts.players;
    var ids = players.map(function (p) { return p.id; });
    return {
      id: uid('l'),
      nom: opts.nom,
      course: opts.course || '',
      createdAt: Date.now(),
      maxPicks: opts.maxPicks,
      timerSec: opts.timerSec,
      snake: !!opts.snake,
      status: 'draft',
      players: players,
      order: opts.order || (opts.random ? shuffle(ids) : ids),
      raceId: opts.raceId || '',
      mults: opts.mults || [],
      rules: opts.rules || null,
      customCats: opts.customCats || [],
      riders: riders.map(function (r) { return JSON.parse(JSON.stringify(r)); }),
      picks: [],
      turnStartedAt: Date.now(),
      courses: []
    };
  }

  /* ---------- Import CSV des coureurs ---------- */

  function splitLine(line, d) {
    var out = [], cur = '', q = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (q) {
        if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; }
        else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === d) { out.push(cur); cur = ''; }
      else cur += ch;
    }
    out.push(cur);
    return out.map(function (s) { return s.trim(); });
  }

  function parseRidersCSV(text) {
    var lines = String(text || '').replace(/^\ufeff/, '').split(/\r?\n/).filter(function (l) { return l.trim(); });
    if (!lines.length) return { riders: [], errors: ['Aucune ligne à importer.'] };

    var first = lines[0];
    var counts = { ';': (first.match(/;/g) || []).length, ',': (first.match(/,/g) || []).length, '\t': (first.match(/\t/g) || []).length };
    var d = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; })[0];

    var KEYS = {
      nom: ['nom', 'name', 'coureur'],
      equipe: ['equipe', 'équipe', 'team'],
      categorie: ['categorie', 'catégorie', 'category', 'type'],
      points_base: ['points_base', 'points', 'pts', 'note']
    };
    var head = splitLine(first, d).map(function (s) { return s.toLowerCase(); });
    var hasHeader = head.some(function (h) { return KEYS.nom.indexOf(h) >= 0; });
    var map = { nom: 0, equipe: 1, categorie: 2, points_base: 3 };
    if (hasHeader) {
      map = {};
      Object.keys(KEYS).forEach(function (k) {
        var i = head.findIndex(function (h) { return KEYS[k].indexOf(h) >= 0; });
        if (i >= 0) map[k] = i;
      });
    }

    var riders = [], errors = [];
    (hasHeader ? lines.slice(1) : lines).forEach(function (line, idx) {
      var n = idx + (hasHeader ? 2 : 1);
      var c = splitLine(line, d);
      var nom = map.nom !== undefined ? c[map.nom] : '';
      if (!nom) { errors.push('Ligne ' + n + ' : nom manquant, ignorée.'); return; }
      var pts = parseFloat(String(map.points_base !== undefined ? c[map.points_base] || '' : '').replace(',', '.'));
      riders.push({
        id: uid('r'),
        nom: nom,
        equipe: (map.equipe !== undefined && c[map.equipe]) || '—',
        categorie: (map.categorie !== undefined && c[map.categorie]) || 'Autre',
        points_base: isFinite(pts) ? pts : 50
      });
    });
    return { riders: riders, errors: errors };
  }

  /* ---------- Classement PCS copié-collé ---------- */

  var PARTICLES = ' van der den de da di del della la le von ten ter dos du des ';

  // "VAN DER POEL Mathieu" -> "Mathieu van der Poel" ; null si ce n'est pas "NOM Prénom"
  function fromUpperName(s) {
    var w = String(s || '').replace(/[\s\u00a0]+/g, ' ').trim().split(' '), last = [];
    while (w.length && w[0].length > 1 && w[0] === w[0].toUpperCase() && w[0] !== w[0].toLowerCase() && !/\d/.test(w[0])) last.push(w.shift());
    if (!last.length || !w.length || w.length > 4 || !/^[^\d]+$/.test(w.join(''))) return null;
    if (w[0] === w[0].toLowerCase()) return null;
    var fam = last.map(function (x, i) {
      var low = x.toLowerCase();
      if (i < last.length - 1 && PARTICLES.indexOf(' ' + low + ' ') >= 0) return low;
      return low.replace(/(^|[-'’])([^-'’])/g, function (m, a, b) { return a + b.toUpperCase(); });
    }).join(' ');
    return w.join(' ') + ' ' + fam;
  }

  // Tableau copié depuis une page web : cellules séparées par des tabulations (ou une par ligne).
  function parseRanking(text) {
    var cells = String(text || '').split(/[\t\r\n]+/).map(function (c) { return c.trim(); }).filter(Boolean);
    var riders = [], cur = null, seen = {};
    function flush() {
      if (cur && cur.pts !== null) {
        var k = normName(cur.nom);
        if (!seen[k]) {
          seen[k] = true;
          riders.push({ id: uid('r'), nom: cur.nom, equipe: cur.equipe || '—', categorie: 'Autre', points_base: cur.pts });
        }
      }
      cur = null;
    }
    cells.forEach(function (c) {
      // Une équipe tout en majuscules ne doit pas être prise pour un coureur : elle suit toujours le nom.
      var nom = (cur && !cur.equipe) ? null : fromUpperName(c);
      if (nom) { flush(); cur = { nom: nom, equipe: '', pts: null }; return; }
      if (!cur) return;
      if (/^\d[\d\s.,]*$/.test(c)) { if (cur.pts === null) cur.pts = parseFloat(c.replace(/\s/g, '').replace(',', '.')); }
      else if (!cur.equipe && /[a-zA-Z]{2}/.test(c)) cur.equipe = c;
    });
    flush();
    return riders;
  }

  // Ajoute les coureurs, ou met à jour équipe et points de ceux déjà présents (catégorie conservée).
  function mergeRiders(current, incoming) {
    var out = current.map(function (r) { return JSON.parse(JSON.stringify(r)); });
    var idx = indexRiders(out);
    incoming.forEach(function (n) {
      var old = idx.byName[normName(n.nom)];
      if (old) { old.points_base = n.points_base; if (n.equipe !== '—') old.equipe = n.equipe; }
      else out.push(n);
    });
    return out;
  }

  function ridersToCSV(riders) {
    function q(s) { s = String(s == null ? '' : s); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
    return ['nom;equipe;categorie;points_base'].concat(riders.map(function (r) {
      return [q(r.nom), q(r.equipe), q(r.categorie), r.points_base].join(';');
    })).join('\n');
  }

  /* ---------- Données automatiques (Wikipédia) : coureurs et points ---------- */

  var DEFAULT_SCALE = [50, 30, 20, 15, 12, 10, 8, 6, 4, 2];
  var DEFAULT_SCALE_GC = [100, 70, 50, 40, 30, 25, 20, 15, 10, 5];

  var CHAR_MAP = { 'ø': 'o', 'æ': 'ae', 'œ': 'oe', 'ł': 'l', 'đ': 'd', 'ð': 'd', 'þ': 'th', 'ß': 'ss', 'ı': 'i' };

  // "Tadej Pogačar" et "POGACAR Tadej" donnent la même clé.
  function normName(s) {
    var t = String(s || '').toLowerCase().replace(/[øæœłđðþßı]/g, function (c) { return CHAR_MAP[c]; });
    if (t.normalize) t = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return t.replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).sort().join(' ');
  }

  // "50, 30, 20" ou "50 30 20" (décimales avec un point). Renvoie null si invalide.
  function parseScale(text) {
    var v = String(text || '').split(/[\s,;]+/).filter(Boolean).map(Number);
    if (!v.length || v.some(function (x) { return !isFinite(x) || x < 0; })) return null;
    return v;
  }

  function indexRiders(riders) {
    var byPcs = {}, byName = {};
    riders.forEach(function (r) {
      if (r.pcs_id) byPcs[r.pcs_id] = r;
      var k = normName(r.nom);
      if (k && !byName[k]) byName[k] = r;
    });
    return { byPcs: byPcs, byName: byName };
  }

  // Transforme la startlist automatique en coureurs du jeu.
  // Si un coureur existait déjà dans la liste actuelle, on garde sa catégorie et ses points de base.
  function ridersFromFeed(feed, existing, dropOldPoints) {
    var idx = indexRiders(existing || []);
    // Coureur inconnu : niveau le plus bas de la liste actuelle, sans dépasser 50.
    var low = (existing || []).reduce(function (m, r) { return Math.min(m, num(r.points_base)); }, 50);
    return feed.map(function (f) {
      var old = (f.pcs_id && idx.byPcs[f.pcs_id]) || idx.byName[normName(f.nom)] || null;
      return {
        id: uid('r'),
        nom: f.nom,
        equipe: f.equipe || '—',
        categorie: old ? old.categorie : 'Autre',
        points_base: isFinite(f.points) ? f.points : (old && !dropOldPoints ? old.points_base : (dropOldPoints ? 50 : low)),
        pcs_id: f.pcs_id || ''
      };
    });
  }

  // Classement d'une étape -> points par coureur du lobby, selon le barème (place 1 = scale[0]).
  function pointsFromResults(l, results, scale) {
    var idx = indexRiders(l.riders);
    var points = {}, matched = 0, unmatched = [];
    results.forEach(function (e) {
      var rank = Number(e.rank);
      if (!(rank >= 1) || rank > scale.length) return;
      var r = (e.pcs_id && idx.byPcs[e.pcs_id]) || idx.byName[normName(e.nom)] || null;
      if (!r) { unmatched.push(e.nom); return; }
      points[r.id] = scale[rank - 1];
      matched++;
    });
    return { points: points, matched: matched, unmatched: unmatched };
  }

  /* ---------- Barème ---------- */

  var MAILLOT = [20, 15, 12, 10, 7];
  var BASE_RULES = {
    etape: [50, 40, 32, 24, 20, 16, 14, 12, 10, 8, 5, 4, 3, 2, 1],
    cgjour: [15, 12, 10, 8, 6, 5, 4, 3, 2, 1],
    ttt: [25, 20, 15, 12, 10, 8, 6, 4, 2, 1]
  };
  // auto : rempli par les résultats automatiques. Les autres se saisissent dans la page Classement.
  var RULE_CATS = [
    { k: 'etape', g: 'etape', label: 'Étape', auto: true },
    { k: 'cgjour', g: 'etape', label: 'Général du jour', auto: true },
    { k: 'ttt', g: 'etape', label: 'Chrono par équipes', auto: true },
    { k: 'ptsjour', g: 'etape', label: 'Points du jour' },
    { k: 'montjour', g: 'etape', label: 'Montagne du jour' },
    { k: 'jeunesjour', g: 'etape', label: 'Jeunes du jour' },
    { k: 'combatif', g: 'etape', label: 'Combatif du jour' },
    { k: 'cg', g: 'final', label: 'Général final', auto: true },
    { k: 'pts', g: 'final', label: 'Points final', auto: true },
    { k: 'mont', g: 'final', label: 'Montagne final', auto: true },
    { k: 'jeunes', g: 'final', label: 'Jeunes final', auto: true },
    { k: 'super', g: 'final', label: 'Super combatif' },
    { k: 'course', g: 'course', label: 'Classement', auto: true }
  ];
  var RULE_GROUPS = { etape: 'À chaque étape', final: 'À la fin de la course', course: 'Classement de la course' };

  // Catégories réellement utilisées, personnalisées comprises, dans l'ordre d'affichage.
  function catsOf(rules, custom) {
    return RULE_CATS.concat(custom || []).filter(function (c) { return rules[c.k]; });
  }

  // type : 'gt' (Grand Tour), 'etapes' (autre course par étapes), 'jour' (classique)
  function defaultRules(type) {
    var autre = [100, 75, 50, 40, 30, 25, 20, 15, 12, 10], r;
    if (type === 'jour') return { course: autre };
    r = JSON.parse(JSON.stringify(BASE_RULES));
    r.ptsjour = [5, 4, 3, 2, 1]; r.montjour = [5, 4, 3, 2, 1]; r.jeunesjour = [5, 4, 3, 2, 1]; r.combatif = [10];
    if (type === 'gt') {
      r.cg = [150, 120, 100, 75, 60, 50, 45, 40, 35, 30];
      r.pts = [50, 25, 20, 15, 10]; r.mont = [50, 25, 20, 15, 10]; r.jeunes = [50, 25, 20, 12, 10];
    } else { r.cg = autre; r.pts = MAILLOT.slice(); r.mont = MAILLOT.slice(); r.jeunes = MAILLOT.slice(); }
    r.super = [30];
    return r;
  }

  function rulesOf(l) { return l.rules || defaultRules('gt'); }

  /* Met à jour les points du lobby à partir du fichier d'une course.
     Une valeur corrigée à la main (c.manual) n'est jamais écrasée. Renvoie le nombre d'étapes à jour. */
  function syncRace(l, race) {
    var rules = rulesOf(l), done = 0;
    function put(key, nom, parts) {
      var points = {}, any = false;
      parts.forEach(function (x) {
        var list = x[0], scale = x[1] || [];
        if (!list || !list.length) return;
        any = true;
        var got = pointsFromResults(l, list, scale).points;
        Object.keys(got).forEach(function (id) { points[id] = round2((points[id] || 0) + got[id]); });
      });
      if (!any) return;
      done++;
      var feed = race.id + '/' + key;
      var c = l.courses.filter(function (x) { return x.feed === feed; })[0];
      if (!c) { c = { id: uid('c'), nom: nom, points: {}, feed: feed }; l.courses.push(c); }
      Object.keys(c.manual || {}).forEach(function (id) { points[id] = c.manual[id]; });
      c.points = points;
    }
    function ttt(list) {
      var out = [];
      (list || []).forEach(function (t) {
        l.riders.forEach(function (r) {
          if (normName(r.equipe) === normName(t.equipe)) out.push({ rank: t.rank, pcs_id: r.pcs_id, nom: r.nom });
        });
      });
      return out;
    }
    Object.keys(race.stages || {}).map(Number).sort(function (a, b) { return a - b; }).forEach(function (n) {
      var st = race.stages[n];
      put('stage-' + n, 'Étape ' + n, [[st.res, rules.etape], [ttt(st.ttt), rules.ttt], [st.cg, rules.cgjour]]);
    });
    var f = race.finals || {};
    put('final', 'Classements finaux', [[f.cg, rules.cg], [f.pts, rules.pts], [f.mont, rules.mont], [f.jeunes, rules.jeunes]]);
    put('result', 'Résultat', [[race.result, rules.course || rules.cg]]);
    return done;
  }

  var api = {
    multAt: multAt, orderPlayers: orderPlayers, defaultRules: defaultRules, rulesOf: rulesOf,
    RULE_CATS: RULE_CATS, RULE_GROUPS: RULE_GROUPS, catsOf: catsOf, advisedMult: advisedMult, coursePoints: coursePoints, syncRace: syncRace,
    DEFAULT_SCALE: DEFAULT_SCALE, DEFAULT_SCALE_GC: DEFAULT_SCALE_GC,
    normName: normName, parseScale: parseScale,
    ridersFromFeed: ridersFromFeed, pointsFromResults: pointsFromResults,
    parseRanking: parseRanking, mergeRiders: mergeRiders,
    uid: uid, shuffle: shuffle,
    totalPicks: totalPicks, isDone: isDone, roundOf: roundOf,
    playerAtPick: playerAtPick, currentPlayerId: currentPlayerId,
    available: available, riderById: riderById, teamOf: teamOf,
    makePick: makePick, undoLast: undoLast, bestAvailable: bestAvailable,
    riderTotal: riderTotal, scores: scores,
    parsePlayers: parsePlayers, createLobby: createLobby,
    parseRidersCSV: parseRidersCSV, ridersToCSV: ridersToCSV
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.CFLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
