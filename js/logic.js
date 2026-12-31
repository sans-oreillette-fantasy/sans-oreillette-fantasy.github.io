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

  // Choix par joueur : ses coureurs, puis ses remplaçants (l.subs, 0 si l'option n'est pas activée)
  function rounds(l) { return l.maxPicks + (Number(l.subs) || 0); }
  function totalPicks(l) { return l.order.length * rounds(l); }
  function isDone(l) { return l.picks.length >= totalPicks(l); }
  function roundOf(l, i) { return Math.floor(i / l.order.length) + 1; }

  /* Comment l'ordre change d'un tour à l'autre :
     'serpent'  aller-retour : 1-2-3, 3-2-1, 1-2-3…
     'rotation' le 1er passe dernier au tour suivant : 1-2-3, 2-3-1, 3-1-2…
     'inverse'  1-2-3 au premier tour, puis 3-2-1 à tous les suivants
     'fixe'     toujours le même ordre */
  function turnMode(l) { return l.turn || (l.snake ? 'serpent' : 'fixe'); }

  // Qui joue au pick numéro i (0-indexé) ? La même règle est vérifiée côté serveur (cf_pick).
  function playerAtPick(l, i) {
    var n = l.order.length;
    var round = Math.floor(i / n);
    var pos = i % n;
    var mode = turnMode(l);
    var idx = mode === 'rotation' ? (pos + round) % n : ((mode === 'serpent' && round % 2 === 1) || (mode === 'inverse' && round > 0)) ? n - 1 - pos : pos;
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

  /* ---------- Abandons et remplaçants ---------- */

  // Première étape manquée par un coureur (abandon à l'étape 5 -> 6), ou null. Une saisie d'admin passe avant l'import.
  function outAt(l, riderId) {
    var m = l.outsManual && l.outsManual[riderId];
    if (m !== undefined && m !== null) return Number(m) || null;
    return Number(l.outs && l.outs[riderId]) || null;
  }

  // Numéro d'étape d'une course du lobby. Les classements finaux viennent après tout le reste.
  function stageNo(l, c) {
    var m = String(c.feed || '').match(/\/stage-(\d+)$/) || (!c.feed && String(c.nom).match(/[ée]tape\s*(\d+)/i));
    return m ? Number(m[1]) : c.feed ? 999 : l.courses.indexOf(c) + 1;
  }

  /* Équipe place par place. Quand un coureur abandonne, le premier remplaçant encore en course prend sa place :
     il hérite du multiplicateur et ne marque qu'à partir de l'étape où il entre.
     Renvoie { slots: [{ i, mult, chain: [{ riderId, from, to }] }], bench: [riderId] } ; to = première étape non comptée. */
  function lineup(l, pid) {
    var ids = teamOf(l, pid).map(function (t) { return t.pick.riderId; });
    var bench = ids.slice(l.maxPicks), todo = [];
    var slots = ids.slice(0, l.maxPicks).map(function (id, i) {
      var s = { i: i, mult: multAt(l, i), chain: [{ riderId: id, from: 1, to: outAt(l, id) }] };
      if (s.chain[0].to) todo.push(s);
      return s;
    });
    function at(s) { return s.chain[s.chain.length - 1].to; }
    while (todo.length && bench.length) {
      todo.sort(function (a, b) { return at(a) - at(b) || a.i - b.i; });
      var slot = todo.shift(), when = at(slot);
      var next = bench.filter(function (id) { var o = outAt(l, id); return !o || o > when; })[0];
      if (!next) continue;
      bench.splice(bench.indexOf(next), 1);
      slot.chain.push({ riderId: next, from: when, to: outAt(l, next) });
      if (at(slot)) todo.push(slot);
    }
    return { slots: slots, bench: bench };
  }

  // Points d'un coureur pendant qu'il occupe une place (avant multiplicateur), sur une course ou sur toutes
  function linkPoints(l, link, c) {
    return round2((c ? [c] : l.courses).reduce(function (s, x) {
      var n = stageNo(l, x);
      return n >= link.from && (!link.to || n < link.to) ? s + coursePoints(x, link.riderId) : s;
    }, 0));
  }

  // Course finie : classement final importé, ou case cochée par un admin
  function isOver(l) {
    return l.over === true || l.courses.some(function (c) { return /\/(final|result)$/.test(c.feed || ''); });
  }

  // Nombre de joueurs bien placés dans un pronostic. À égalité, chaque place partagée est acceptée.
  function pronoExact(rows, order) {
    if (!Array.isArray(order)) return null;
    return rows.filter(function (r) {
      var i = order.indexOf(r.playerId) + 1, tied = rows.filter(function (x) { return x.rank === r.rank; }).length;
      return i >= r.rank && i < r.rank + tied;
    }).length;
  }

  function scores(l) {
    var rows = l.order.map(function (pid) {
      var slots = lineup(l, pid).slots;
      var perCourse = l.courses.map(function (c) {
        return round2(slots.reduce(function (s, slot) {
          return s + slot.mult * slot.chain.reduce(function (t, k) { return t + linkPoints(l, k, c); }, 0);
        }, 0));
      });
      var total = round2(perCourse.reduce(function (a, b) { return a + b; }, 0));
      return { playerId: pid, perCourse: perCourse, total: total, rank: 0 };
    });
    function sort() {
      rows.sort(function (a, b) { return b.total - a.total; });
      rows.forEach(function (r, i) {
        r.rank = (i > 0 && r.total === rows[i - 1].total) ? rows[i - 1].rank : i + 1;
      });
    }
    sort();
    // Bonus des pronostics : ajouté une seule fois, quand la course est finie, sur le classement sans bonus
    if (l.prono && l.pronos && isOver(l)) {
      rows.forEach(function (r) { r.exact = pronoExact(rows, l.pronos[r.playerId]); });
      rows.forEach(function (r) { r.prono = r.exact === null ? 0 : round2(r.exact * num(l.prono.pts)); r.total = round2(r.total + r.prono); });
      sort();
    }
    return rows;
  }

  /* Classement après chaque étape : { steps: [nom], rows: [{ playerId, day, cum, pos }] }, un élément par étape.
     pos est toujours différent d'un joueur à l'autre (à égalité, l'ordre de passage départage) pour pouvoir le dessiner. */
  function evolution(l) {
    var cs = l.courses.map(function (c, i) { return { c: c, i: i, n: stageNo(l, c) }; }).sort(function (a, b) { return a.n - b.n || a.i - b.i; });
    var by = {}, extra = false; scores(l).forEach(function (r) { by[r.playerId] = r.perCourse; if (r.prono) { extra = true; by[r.playerId + '+'] = r.prono; } });
    var rows = l.order.map(function (pid) {
      var sum = 0, day = cs.map(function (x) { return by[pid][x.i]; }).concat(extra ? [by[pid + '+'] || 0] : []);
      return { playerId: pid, day: day, cum: day.map(function (v) { return (sum = round2(sum + v)); }), pos: [] };
    });
    cs.concat(extra ? [0] : []).forEach(function (_, k) {
      rows.slice().sort(function (a, b) { return b.cum[k] - a.cum[k] || l.order.indexOf(a.playerId) - l.order.indexOf(b.playerId); })
        .forEach(function (r, i) { r.pos[k] = i + 1; });
    });
    return { steps: cs.map(function (x) { return x.c.nom; }).concat(extra ? ['Pronostics'] : []), rows: rows };
  }

  /* Résumé d'une étape (index dans evolution) : points du jour, changement de leader, meilleur coureur */
  function stageRecap(l, k) {
    var ev = evolution(l), rows = ev.rows;
    if (!ev.steps[k]) return null;
    var c = l.courses.map(function (x, i) { return { x: x, i: i, n: stageNo(l, x) }; }).sort(function (a, b) { return a.n - b.n || a.i - b.i; })[k];
    c = c && c.x;
    function name(id) { return (l.players.filter(function (p) { return p.id === id; })[0] || {}).pseudo || '?'; }
    function lead(j) { return rows.filter(function (r) { return r.pos[j] === 1; })[0].playerId; }
    var best = null;
    if (c) l.order.forEach(function (pid) {
      lineup(l, pid).slots.forEach(function (s) {
        s.chain.forEach(function (link) {
          var v = round2(linkPoints(l, link, c) * s.mult);
          if (v > 0 && (!best || v > best.pts)) best = { rider: (riderById(l, link.riderId) || {}).nom, pts: v, mult: s.mult, player: name(pid) };
        });
      });
    });
    var day = rows.map(function (r) { return { player: name(r.playerId), pts: r.day[k] }; }).sort(function (a, b) { return b.pts - a.pts; });
    var up = k ? rows.map(function (r) { return { player: name(r.playerId), up: r.pos[k - 1] - r.pos[k] }; }).sort(function (a, b) { return b.up - a.up; })[0] : null;
    return { nom: ev.steps[k], day: day, best: best, leader: name(lead(k)), newLeader: k > 0 && lead(k) !== lead(k - 1), climber: up && up.up > 1 ? up : null,
      table: rows.slice().sort(function (a, b) { return a.pos[k] - b.pos[k]; }).map(function (r) { return { pos: r.pos[k], player: name(r.playerId), total: r.cum[k] }; }) };
  }

  /* ---------- Modifier un lobby déjà lancé ---------- */

  // Change le nombre de coureurs et de remplaçants. Renvoie un message si c'est impossible, '' si c'est fait.
  function resize(l, maxPicks, subs, now) {
    var n = l.order.length, p = l.picks.length, same = maxPicks === l.maxPicks && subs === (Number(l.subs) || 0);
    if (same) return '';
    if (n * (maxPicks + subs) < p) return 'Impossible : ' + p + ' choix sont déjà faits. Annule d’abord les derniers picks.';
    if (maxPicks !== l.maxPicks && p > n * Math.min(maxPicks, l.maxPicks) && (subs || Number(l.subs)) ) return 'Impossible de changer le nombre de coureurs : les remplaçants sont déjà en train d’être choisis.';
    if (n * (maxPicks + subs) > l.riders.length) return 'Pas assez de coureurs dans ce lobby (' + l.riders.length + ').';
    var was = isDone(l);
    l.maxPicks = maxPicks; l.subs = subs;
    if (l.status !== 'attente') {
      l.status = isDone(l) ? 'termine' : 'draft';
      if (was && !isDone(l)) l.turnStartedAt = now || Date.now();
    }
    return '';
  }

  // Remplace un choix déjà fait par un coureur encore libre
  function swapPick(l, i, riderId) {
    if (!l.picks[i] || !riderById(l, riderId) || pickedIds(l)[riderId]) return false;
    l.picks[i].riderId = riderId;
    return true;
  }

  // Nouvelle liste de coureurs : ceux déjà choisis sont gardés, les identifiants connus aussi.
  function replacePool(l, riders) {
    var old = indexRiders(l.riders), taken = pickedIds(l), out = [], seen = {};
    riders.forEach(function (r) {
      var o = (r.pcs_id && old.byPcs[r.pcs_id]) || old.byName[normName(r.nom)];
      var x = JSON.parse(JSON.stringify(r));
      if (o) x.id = o.id;
      if (!seen[x.id]) { seen[x.id] = true; out.push(x); }
    });
    l.riders.forEach(function (r) { if (taken[r.id] && !seen[r.id]) out.push(r); });
    l.riders = out;
  }

  // Nouveau barème : les points ajoutés à la main par catégorie suivent aussi
  function setRules(l, rules, custom) {
    l.rules = rules; l.customCats = custom || [];
    l.courses.forEach(function (c) {
      (c.bonus || []).forEach(function (b) { if (rules[b.k]) b.pts = num(rules[b.k][b.place]); });
    });
  }

  /* ---------- Trophées ----------
     Un trophée = une statistique (k) et un sens (max ou min), ou une attribution à la main. */
  var STATS = [
    { k: 'total', label: 'Total de points', unit: 'pts' },
    { k: 'bestDay', label: 'Meilleur score sur une étape', unit: 'pts' },
    { k: 'dayWins', label: 'Étapes gagnées (meilleur score du jour)', unit: 'étape(s)' },
    { k: 'seconds', label: '2es places du jour', unit: 'fois' },
    { k: 'zeroDays', label: 'Étapes à 0 point', unit: 'étape(s)' },
    { k: 'leadDays', label: 'Étapes en tête du classement', unit: 'étape(s)' },
    { k: 'climb', label: 'Places regagnées jusqu’à l’arrivée', unit: 'place(s)' },
    { k: 'fall', label: 'Places perdues jusqu’à l’arrivée', unit: 'place(s)' },
    { k: 'outs', label: 'Coureurs qui ont abandonné', unit: 'coureur(s)' },
    { k: 'bestRider', label: 'Points du meilleur coureur (avec multiplicateur)', unit: 'pts' },
    { k: 'firstPick', label: 'Points du premier choix (sans multiplicateur)', unit: 'pts' },
    { k: 'lastPick', label: 'Points du dernier choix (sans multiplicateur)', unit: 'pts' },
    { k: 'latePick', label: 'Meilleur coureur de la 2e moitié du draft (sans multiplicateur)', unit: 'pts' },
    { k: 'blanks', label: 'Coureurs à 0 point', unit: 'coureur(s)' },
    { k: 'subPts', label: 'Points des remplaçants', unit: 'pts' },
    { k: 'exact', label: 'Joueurs bien placés dans le pronostic', unit: 'joueur(s)' }
  ];
  var TROPHIES = [
    { k: 'flair', emoji: '🎯', nom: 'Le flair', stat: 'lastPick', dir: 'max' },
    { k: 'pepite', emoji: '💎', nom: 'La pépite', stat: 'latePick', dir: 'max' },
    { k: 'remontada', emoji: '🚀', nom: 'La remontada', stat: 'climb', dir: 'max' },
    { k: 'patron', emoji: '👑', nom: 'Le patron', stat: 'leadDays', dir: 'max' },
    { k: 'gloire', emoji: '💥', nom: 'Le jour de gloire', stat: 'bestDay', dir: 'max' },
    { k: 'poissard', emoji: '🚑', nom: 'Le poissard', stat: 'outs', dir: 'max' },
    { k: 'second', emoji: '🥈', nom: 'L’éternel second', stat: 'seconds', dir: 'max' },
    { k: 'lanterne', emoji: '🏮', nom: 'La lanterne rouge', stat: 'total', dir: 'min' }
  ];

  // { joueur: { stat: valeur, …, notes: { stat: texte } } }
  function playerStats(l) {
    var ev = evolution(l), out = {}, n = ev.steps[ev.steps.length - 1] === 'Pronostics' ? ev.steps.length - 1 : ev.steps.length;
    var stages = [];      // les classements finaux ne sont pas des étapes
    for (var k = 0; k < n; k++) if (!/^Classements finaux$/.test(ev.steps[k])) stages.push(k);
    var exact = {}; scores(l).forEach(function (r) { exact[r.playerId] = r.exact || 0; });
    ev.rows.forEach(function (r) {
      var s = { notes: {} }, up = lineup(l, r.playerId), last = ev.steps.length - 1;
      s.total = last >= 0 ? r.cum[last] : 0; s.exact = exact[r.playerId];
      s.bestDay = 0; s.dayWins = 0; s.seconds = 0; s.zeroDays = 0; s.leadDays = 0; s.climb = 0; s.fall = 0;
      stages.forEach(function (k) {
        var better = ev.rows.filter(function (x) { return x.day[k] > r.day[k]; }).length;
        if (r.day[k] > s.bestDay) { s.bestDay = r.day[k]; s.notes.bestDay = ev.steps[k]; }
        if (r.day[k] > 0 && better === 0) s.dayWins++;
        if (r.day[k] > 0 && better === 1) s.seconds++;
        if (!r.day[k]) s.zeroDays++;
        if (r.pos[k] === 1 && r.cum[k] > 0) s.leadDays++;
        s.climb = Math.max(s.climb, r.pos[k] - r.pos[last]); s.fall = Math.max(s.fall, r.pos[last] - r.pos[k]);
      });
      var riders = [], base = [];
      up.slots.forEach(function (slot) {
        slot.chain.forEach(function (c, j) {
          var pts = linkPoints(l, c), nom = (riderById(l, c.riderId) || {}).nom || '?';
          riders.push({ nom: nom, pts: pts, mult: round2(pts * slot.mult), sub: j > 0, out: !!c.to });
          if (!j) base.push({ nom: nom, pts: pts });
        });
      });
      function best(list, f) { return list.reduce(function (m, x) { return !m || x[f] > m[f] ? x : m; }, null); }
      function put(key, x, f) { s[key] = x ? x[f] : 0; if (x) s.notes[key] = x.nom; }
      put('bestRider', best(riders, 'mult'), 'mult'); put('firstPick', base[0], 'pts');
      put('lastPick', base.length === l.maxPicks ? base[base.length - 1] : null, 'pts');
      put('latePick', best(base.slice(Math.ceil(l.maxPicks / 2)), 'pts'), 'pts');
      s.outs = riders.filter(function (x) { return x.out; }).length; s.notes.outs = riders.filter(function (x) { return x.out; }).map(function (x) { return x.nom; }).join(', ');
      s.blanks = riders.filter(function (x) { return !x.pts; }).length;
      s.subPts = round2(riders.reduce(function (t, x) { return x.sub ? t + x.mult : t; }, 0));
      out[r.playerId] = s;
    });
    return out;
  }

  // Gagnants : [{ t, winners: [joueur], value, unit, note }]. Aucun gagnant tant qu'il n'y a rien à récompenser.
  function trophyResults(l) {
    var st = playerStats(l), any = l.courses.length > 0;
    return (l.trophies || []).map(function (t) {
      if (t.stat === 'main') return { t: t, manual: true, winners: t.who && l.order.indexOf(t.who) >= 0 ? [t.who] : [] };
      var def = STATS.filter(function (x) { return x.k === t.stat; })[0];
      if (!def || !any) return { t: t, winners: [] };
      var vals = l.order.map(function (id) { return st[id][t.stat]; }), v = t.dir === 'min' ? Math.min.apply(null, vals) : Math.max.apply(null, vals);
      var win = l.order.filter(function (id) { return st[id][t.stat] === v; });
      if ((t.dir !== 'min' && !(v > 0)) || win.length === l.order.length) win = [];
      return { t: t, winners: win, value: v, unit: def.unit, note: win.length === 1 ? st[win[0]].notes[t.stat] || '' : '' };
    });
  }

  /* ---------- Trames ---------- */

  // Une trame = le nombre de coureurs à ×1, ×2 et ×3
  var TRAMES = [
    { k: '4-4-1', label: 'Grand Tour 4-4-1', sizes: [4, 4, 1] },
    { k: '4-3-1', label: 'Course par étapes 4-3-1', sizes: [4, 3, 1] },
    { k: '3-3-1', label: 'Autre course 3-3-1', sizes: [3, 3, 1] }
  ];
  function trameMults(sizes) {
    return sizes.reduce(function (a, n, i) { for (var k = 0; k < n; k++) a.push(i + 1); return a; }, []);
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
      subs: opts.subs || 0,
      timerSec: opts.timerSec,
      turn: opts.turn || (opts.snake ? 'serpent' : 'fixe'),
      snake: opts.turn ? opts.turn === 'serpent' : !!opts.snake,
      status: 'draft',
      players: players,
      order: opts.order || (opts.random ? shuffle(ids) : ids),
      raceId: opts.raceId || '',
      mults: opts.mults || [],
      rules: opts.rules || null,
      customCats: opts.customCats || [],
      trophies: opts.trophies || [],
      prono: opts.prono || null,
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
  /* Startlist copiée depuis une page web : [{ nom, equipe, num }].
     rows : textes dans l'ordre de la page, { t: texte, k: 'coureur' | 'equipe' | '' } (k vient des liens de la page, s'il y en a) */
  function readStartlist(rows) {
    var out = [], by = {}, team = '', bib = 0, links = rows.some(function (x) { return x.k === 'coureur'; }), BIB = /^(\d{1,3})\s*(?=[^\d\s])/;
    function split(t) {
      var m = BIB.exec(t), n = m ? Number(m[1]) : 0;
      if (m) t = t.slice(m[0].length);
      return { n: n, t: t.replace(/[*†‡]+$/, '').replace(/\s*\((DNS|DNF|DSQ|OTL|[A-Z]{3})\)$/, '').trim() };
    }
    rows = rows.map(function (x) { return { k: x.k, t: x.t.replace(/\s+/g, ' ').trim() }; }).filter(function (x) { return x.t; });
    // Des dossards sur la page ? Alors un nom sans dossard est un directeur sportif, une équipe ou un menu
    var prev = false, nb = 0;
    rows.forEach(function (x) { var p = split(x.t); if ((p.n || prev) && (x.k === 'coureur' || fromUpperName(p.t))) nb++; prev = /^\d{1,3}$/.test(x.t); });
    rows.forEach(function (x) {
      if (/^\d{1,3}$/.test(x.t)) { bib = Number(x.t); return; }
      if (links && !x.k) return;
      var p = split(x.t), n = p.n || bib, nom = null; bib = 0;
      if (x.k !== 'equipe' && !/\((WT|WTW|WWT|PRT|PRO|CT|CTW|NAT|CLUB)\)$/i.test(x.t) && (nb < 20 || n)) nom = fromUpperName(p.t) || (x.k === 'coureur' && /\S\s\S/.test(p.t) ? p.t : null);
      if (!nom) { if (x.k !== 'coureur') team = cleanTeam(x.t); return; }
      var k = normName(nom);
      if (!by[k]) out.push(by[k] = { nom: nom, equipe: team || '—', num: n });
    });
    var full = out.filter(function (r) { return r.equipe !== '—'; });      // hors équipe : menus de la page
    return full.length > out.length / 2 ? full : out;
  }
  function cleanTeam(t) { return t.replace(/\s*\([A-Za-z]{2,4}\)$/, '').replace(/^\d+[.)]\s*/, '').trim(); }
  function parseStartlist(text) {
    var lines = String(text || '').split(/[\t\r\n]+/), own = lines.map(function (t) { return /^(?:(\d{1,3}) )?(.+?) · (.+)$/.exec(t.trim()); }).filter(Boolean);
    if (own.length > 1 && own.length > lines.length / 2) return own.map(function (m) { return { nom: m[2], equipe: m[3], num: Number(m[1]) || 0 }; });   // texte déjà lu, puis retouché
    return readStartlist(lines.map(function (t) { return { t: t, k: '' }; }));
  }
  /* Rattache chaque partant au coureur connu : même nom, ou un nom contenu dans l'autre (« Mattias Skjelmose Jensen ») */
  function matchRiders(list, known) {
    var idx = indexRiders(known), words = known.map(function (r) { return normName(r.nom).split(' '); });
    return list.map(function (x) {
      var k = normName(x.nom), w = k.split(' '), r = idx.byName[k], hits;
      if (!r && w.length > 1) {
        hits = known.filter(function (_, i) {
          var a = words[i].length < w.length ? words[i] : w, b = a === w ? words[i] : w;
          return a.length > 1 && a.every(function (y) { return b.indexOf(y) >= 0; });
        });
        if (hits.length === 1) r = hits[0];
      }
      return { nom: r ? r.nom : x.nom, equipe: x.equipe !== '—' ? x.equipe : r ? r.equipe : '—', pcs_id: r ? r.pcs_id || '' : '', connu: !!r };
    });
  }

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
        categorie: f.cat || (old ? old.categorie : 'Autre'),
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
  // first : le porteur du maillot est toujours importé, les places suivantes quand Wikipédia les publie.
  // auto : rempli par les résultats automatiques. Les autres se saisissent dans la page Classement.
  var RULE_CATS = [
    { k: 'etape', g: 'etape', label: 'Étape', auto: true },
    { k: 'cgjour', g: 'etape', label: 'Général du jour', auto: true },
    { k: 'ttt', g: 'etape', label: 'Chrono par équipes', auto: true },
    { k: 'ptsjour', g: 'etape', label: 'Points du jour', first: true },
    { k: 'montjour', g: 'etape', label: 'Montagne du jour', first: true },
    { k: 'jeunesjour', g: 'etape', label: 'Jeunes du jour', first: true },
    { k: 'combatif', g: 'etape', label: 'Combatif du jour', auto: true },
    { k: 'cg', g: 'final', label: 'Général final', auto: true },
    { k: 'pts', g: 'final', label: 'Points final', auto: true },
    { k: 'mont', g: 'final', label: 'Montagne final', auto: true },
    { k: 'jeunes', g: 'final', label: 'Jeunes final', auto: true },
    { k: 'super', g: 'final', label: 'Super combatif', auto: true },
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
  /* Résultats collés à la main (l.colles), dans la même forme que les données automatiques. Ils passent avant elles.
     Clés : 'result', 's-3-res' (étape 3), 's-3-cg', 's-3-pts', 's-3-mont', 's-3-jeunes', 'f-cg', 'f-pts', 'f-mont', 'f-jeunes' */
  function withPasted(l, race) {
    var keys = Object.keys(l.colles || {});
    if (!keys.length) return race;
    race = JSON.parse(JSON.stringify(race || {})); race.id = race.id || l.raceId || 'perso'; race.stages = race.stages || {}; race.finals = race.finals || {};
    keys.forEach(function (k) {
      var p = k.split('-'), list = l.colles[k];
      if (k === 'result') race.result = list;
      else if (p[0] === 'f') race.finals[p[1]] = list;
      else {
        var st = race.stages[p[1]] = race.stages[p[1]] || {};
        if (p[2] === 'res') { st.res = list; delete st.ttt; } else if (p[2] === 'cg') st.cg = list; else { st.annexes = st.annexes || {}; st.annexes[p[2]] = list; }
      }
    });
    return race;
  }
  /* Classement collé : [{ rank, nom, alt }] -> noms remplacés par ceux des coureurs du lobby quand on les reconnaît */
  function matchResult(list, riders) {
    var idx = indexRiders(riders), words = riders.map(function (r) { return normName(r.nom).split(' '); });
    return list.map(function (x) {
      var names = [x.alt, x.nom].filter(Boolean).map(normName), r = null;
      names.forEach(function (n) { r = r || idx.byName[n]; });
      names.forEach(function (n) {
        if (r) return;
        var w = n.split(' '), hits = riders.filter(function (_, i) {
          var a = words[i].length < w.length ? words[i] : w, b = a === w ? words[i] : w;
          return a.length > 1 && a.every(function (y) { return b.indexOf(y) >= 0; });
        });
        if (hits.length === 1) r = hits[0];
      });
      return { rank: x.rank, nom: r ? r.nom : x.nom, ok: !!r };
    });
  }
  // Texte simple : une ligne par coureur, qui commence par sa place
  function parseResult(text, riders) {
    var out = [], seen = {}, words = riders.map(function (r) { return normName(r.nom).split(' '); });
    String(text || '').split(/[\r\n]+/).forEach(function (line) {
      var m = /^\s*(\d{1,3})[.)]?\s+(\S.*)$/.exec(line); if (!m || seen[m[1]]) return;
      var w = normName(m[2]).split(' '), best = -1;
      words.forEach(function (a, i) { if (a.length > 1 && a.every(function (y) { return w.indexOf(y) >= 0; }) && (best < 0 || a.length > words[best].length)) best = i; });
      seen[m[1]] = true;
      out.push({ rank: Number(m[1]), nom: best >= 0 ? riders[best].nom : m[2].split('\t')[0].slice(0, 60).trim() });
    });
    return out.length && out[0].rank === 1 ? out : [];
  }

  function syncRace(l, race) {
    race = withPasted(l, race || {});
    var rules = rulesOf(l), done = 0, idx = indexRiders(l.riders);
    var outs = {};
    (race.startlist || []).forEach(function (f) {
      if (!f.out) return;
      var r = (f.pcs_id && idx.byPcs[f.pcs_id]) || idx.byName[normName(f.nom)];
      if (r) outs[r.id] = Number(f.out);
    });
    l.outs = outs;
    function put(key, nom, parts) {
      var points = {}, any = false, old = l.courses.filter(function (x) { return x.feed === race.id + '/' + key; })[0];
      parts.forEach(function (x) {
        var list = x[0], scale = x[1] || [];
        if (!list || !list.length) return;
        // Places déjà ajoutées à la main pour cette catégorie : on ne compte pas deux fois
        if (x[2] && old) list = list.filter(function (e) { return !(old.bonus || []).some(function (b) { return b.k === x[2] && b.place === e.rank - 1; }); });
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
    function ttt(list, n) {
      var out = [];
      (list || []).forEach(function (t) {
        l.riders.forEach(function (r) {
          var o = outAt(l, r.id);
          if (normName(r.equipe) === normName(t.equipe) && !(o && o <= n)) out.push({ rank: t.rank, pcs_id: r.pcs_id, nom: r.nom });
        });
      });
      return out;
    }
    Object.keys(race.stages || {}).map(Number).sort(function (a, b) { return a - b; }).forEach(function (n) {
      var st = race.stages[n];
      put('stage-' + n, 'Étape ' + n, [[st.res, rules.etape], [ttt(st.ttt, n), rules.ttt], [st.cg, rules.cgjour]].concat(['pts', 'mont', 'jeunes', 'combatif'].map(function (k) {
        // annexes : classement complet du jour ; à défaut maillots : seulement le porteur
        var all = (st.annexes || {})[k], r = (st.maillots || {})[k], cat = k === 'combatif' ? k : k + 'jour';
        return [all && all.length ? all : r ? [r] : null, rules[cat], cat];
      })));
    });
    var f = race.finals || {};
    put('final', 'Classements finaux', [[f.cg, rules.cg], [f.pts, rules.pts], [f.mont, rules.mont], [f.jeunes, rules.jeunes], [f.super, rules.super, 'super']]);
    put('result', 'Résultat', [[race.result, rules.course || rules.cg]]);
    return done;
  }

  /* ---------- Classement de la saison ---------- */

  // Année d'un lobby : celle de la course si on la connaît, sinon celle de sa création
  function seasonOf(l) {
    var m = String(l.raceId || '').match(/^(20\d\d)-/) || String(l.course || '').match(/\b(20\d\d)\b/);
    return m ? Number(m[1]) : new Date(l.createdAt || Date.now()).getFullYear();
  }

  // Additionne les points des lobbies. Un joueur est reconnu par son pseudo (accents et majuscules ignorés).
  function seasonTable(lobbies, isOver) {
    var by = {}, rows = [];
    lobbies.forEach(function (l, i) {
      scores(l).forEach(function (r) {
        var p = l.players.filter(function (x) { return x.id === r.playerId; })[0];
        var k = normName(p.pseudo) || p.pseudo;
        var o = by[k];
        if (!o) { o = by[k] = { pseudo: p.pseudo, per: lobbies.map(function () { return null; }), total: 0, wins: 0, played: 0 }; rows.push(o); }
        o.per[i] = round2((o.per[i] || 0) + r.total);
        o.total = round2(o.total + r.total); o.played++;
        if (r.rank === 1 && r.total > 0 && (!isOver || isOver(l))) o.wins++;
      });
    });
    rows.sort(function (a, b) { return b.total - a.total || b.wins - a.wins || a.pseudo.localeCompare(b.pseudo); });
    rows.forEach(function (r, i) {
      var p = rows[i - 1];
      r.rank = p && p.total === r.total && p.wins === r.wins ? p.rank : i + 1;
    });
    return rows;
  }

  /* ---------- Statistiques d'une équipe ----------
     entries : [{ l, who: { joueur: membre }, over }]. Un joueur est reconnu par son compte, sinon par son pseudo.
     Victoires et podiums ne comptent que pour une course finie ; le podium, qu'à partir de 4 joueurs. */
  function teamStats(entries, members) {
    var by = {}, rows = [];
    function row(key, id, pseudo) {
      if (!by[key]) { by[key] = { key: key, member: id, pseudo: pseudo, total: 0, wins: 0, podiums: 0, played: 0, rankSum: 0, best: null, picks: {}, riders: {}, per: entries.map(function () { return null; }) }; rows.push(by[key]); }
      return by[key];
    }
    members.forEach(function (m) { row('m' + m.id, m.id, m.pseudo); });
    entries.forEach(function (e, i) {
      var l = e.l, who = e.who || {}, seated = Object.keys(who).map(function (k) { return who[k]; });
      var table = scores(l), scored = table.some(function (r) { return r.total > 0; });
      table.forEach(function (r) {
        var pseudo = (l.players.filter(function (x) { return x.id === r.playerId; })[0] || {}).pseudo || '?', k = normName(pseudo);
        var m = members.filter(function (x) { return x.id === who[r.playerId]; })[0] ||
          members.filter(function (x) { return !who[r.playerId] && normName(x.pseudo) === k && seated.indexOf(x.id) < 0; })[0];
        var o = m ? by['m' + m.id] : row('x' + k, null, pseudo);
        if (o.per[i]) return;
        lineup(l, r.playerId).slots.forEach(function (s) {
          s.chain.forEach(function (c, j) {
            var rd = riderById(l, c.riderId), nom = rd ? rd.nom : '?';
            if (!j) o.picks[nom] = (o.picks[nom] || 0) + 1;
            o.riders[nom] = round2((o.riders[nom] || 0) + linkPoints(l, c) * s.mult);
          });
        });
        if (!scored) return;
        o.per[i] = { total: r.total, rank: r.rank, n: table.length };
        o.played++; o.total = round2(o.total + r.total); o.rankSum += r.rank;
        if (!o.best || r.total > o.best.total) o.best = { i: i, total: r.total };
        if (e.over && r.total > 0) { if (r.rank === 1) o.wins++; if (r.rank <= 3 && table.length > 3) o.podiums++; }
      });
    });
    rows.sort(function (a, b) { return b.total - a.total || b.wins - a.wins || a.pseudo.localeCompare(b.pseudo); });
    rows.forEach(function (r, i) { var p = rows[i - 1]; r.rank = p && p.total === r.total && p.wins === r.wins ? p.rank : i + 1; });
    return rows;
  }

  // Lobbies où a finit devant b, et l'inverse (courses finies ou en cours)
  function faceToFace(a, b) {
    return a.per.reduce(function (s, x, i) {
      var y = b.per[i];
      if (x && y) { s.n++; if (x.rank < y.rank) s.a++; else if (y.rank < x.rank) s.b++; }
      return s;
    }, { n: 0, a: 0, b: 0 });
  }

  var api = {
    isOver: isOver, STATS: STATS, TROPHIES: TROPHIES, playerStats: playerStats, trophyResults: trophyResults,
    stageRecap: stageRecap, teamStats: teamStats, faceToFace: faceToFace,
    rounds: rounds, outAt: outAt, stageNo: stageNo, lineup: lineup, linkPoints: linkPoints, evolution: evolution,
    resize: resize, swapPick: swapPick, replacePool: replacePool, setRules: setRules, TRAMES: TRAMES, trameMults: trameMults,
    seasonOf: seasonOf, seasonTable: seasonTable,
    turnMode: turnMode, multAt: multAt, orderPlayers: orderPlayers, defaultRules: defaultRules, rulesOf: rulesOf,
    RULE_CATS: RULE_CATS, RULE_GROUPS: RULE_GROUPS, catsOf: catsOf, advisedMult: advisedMult, coursePoints: coursePoints, syncRace: syncRace, matchResult: matchResult, parseResult: parseResult,
    DEFAULT_SCALE: DEFAULT_SCALE, DEFAULT_SCALE_GC: DEFAULT_SCALE_GC,
    normName: normName, parseScale: parseScale,
    ridersFromFeed: ridersFromFeed, pointsFromResults: pointsFromResults,
    parseRanking: parseRanking, parseStartlist: parseStartlist, readStartlist: readStartlist, matchRiders: matchRiders, mergeRiders: mergeRiders,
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
