/* ============================================================
   Interface : routeur + vues
   Routes : #/  #/nouveau  #/draft/:id  #/resultats/:id  #/coureurs
   ============================================================ */
(function () {
  'use strict';

  var L = window.CFLogic;
  var S = window.CFStore;
  var CFG = window.CF_CONFIG;
  var F = window.CFFeed;
  var state = S.init(window.CF_SEED_RIDERS);
  var app = document.getElementById('app');
  var cleanup = null;

  document.getElementById('brandName').textContent = CFG.brand;
  document.title = CFG.brand;

  /* ---------- Outils ---------- */

  function $(sel, el) { return (el || document).querySelector(sel); }
  function $$(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function norm(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  function toast(msg) {
    var t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._h);
    toast._h = setTimeout(function () { t.classList.remove('show'); }, 3400);
  }

  function fmtTime(s) {
    s = Math.max(0, s);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  function download(filename, text, mime) {
    var blob = new Blob([text], { type: mime || 'text/plain' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  // Boîte de confirmation intégrée à la page (confirm() est bloqué dans certains contextes)
  function ask(message, okLabel) {
    return new Promise(function (resolve) {
      var ov = document.createElement('div');
      ov.className = 'modal';
      ov.innerHTML = '<div class="modal-box" role="dialog" aria-modal="true"><p>' + esc(message) + '</p>' +
        '<div class="modal-actions"><button class="btn ghost small" data-no>Annuler</button>' +
        '<button class="btn small" data-yes>' + esc(okLabel || 'Confirmer') + '</button></div></div>';
      function close(v) { document.removeEventListener('keydown', onKey); ov.remove(); resolve(v); }
      function onKey(e) { if (e.key === 'Escape') close(false); }
      ov.addEventListener('click', function (e) {
        if (e.target === ov || e.target.closest('[data-no]')) close(false);
        else if (e.target.closest('[data-yes]')) close(true);
      });
      document.addEventListener('keydown', onKey);
      document.body.appendChild(ov);
      ov.querySelector('[data-yes]').focus();
    });
  }

  // Même boîte, avec plusieurs choix : options = [[valeur, libellé, explication]]
  function choose(message, options) {
    return new Promise(function (resolve) {
      var ov = document.createElement('div');
      ov.className = 'modal';
      ov.innerHTML = '<div class="modal-box" role="dialog" aria-modal="true"><p>' + esc(message) + '</p>' +
        options.map(function (o) { return '<button class="choice" data-v="' + esc(o[0]) + '"><strong>' + esc(o[1]) + '</strong><span>' + esc(o[2]) + '</span></button>'; }).join('') +
        '<div class="modal-actions"><button class="btn ghost small" data-v="">Continuer le draft</button></div></div>';
      function close(v) { document.removeEventListener('keydown', onKey); ov.remove(); resolve(v); }
      function onKey(e) { if (e.key === 'Escape') close(''); }
      ov.addEventListener('click', function (e) {
        var b = e.target.closest('[data-v]');
        if (b) close(b.getAttribute('data-v')); else if (e.target === ov) close('');
      });
      document.addEventListener('keydown', onKey);
      document.body.appendChild(ov);
    });
  }

  /* ---------- Courses disponibles ---------- */

  function today() { var d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
  function dm(iso) { return iso.slice(8, 10) + '/' + iso.slice(5, 7); }
  function raceType(c) { return c.gt ? 'gt' : c.oneday ? 'jour' : 'etapes'; }

  function raceOptions(cs) {
    var t = today();
    function opt(c) {
      var when = c.start ? ' · ' + dm(c.start) + (c.end !== c.start ? ' → ' + dm(c.end) : '') : '';
      return '<option value="' + esc(c.id) + '">' + esc(c.nom + when) + '</option>';
    }
    var next = cs.filter(function (c) { return !c.end || c.end >= t; });
    var past = cs.filter(function (c) { return c.end && c.end < t; }).reverse();
    return (next.length ? '<optgroup label="En cours et à venir">' + next.map(opt).join('') + '</optgroup>' : '') +
      (past.length ? '<optgroup label="Terminées (pour tester)">' + past.map(opt).join('') + '</optgroup>' : '');
  }

  function loadRaces() {
    return F.index().then(function (i) { return ((i && i.courses) || []).filter(function (c) { return c.page; }); }).catch(function () { return []; });
  }

  // Règles des points, lisibles par tous les joueurs
  function rulesHTML(l) {
    var r = L.rulesOf(l), html = '';
    Object.keys(L.RULE_LABELS).forEach(function (k) {
      if (!r[k] || !r[k].length) return;
      html += '<div class="rule"><h4>' + esc(L.RULE_LABELS[k]) + '</h4><div class="places">' + r[k].map(function (v, i) {
        return '<span><b>' + (i + 1) + (i ? 'e' : 'er') + '</b>' + esc(v) + '</span>';
      }).join('') + '</div></div>';
    });
    var m = [];
    for (var i = 0; i < l.maxPicks; i++) m.push('<span><b>' + (i + 1) + (i ? 'e' : 'er') + ' choix</b>×' + esc(L.multAt(l, i)) + '</span>');
    return '<div class="rule"><h4>Multiplicateur selon l’ordre de tes choix</h4><div class="places">' + m.join('') + '</div></div>' + html +
      '<p class="hint">Exemple : ton 2e choix gagne ' + (r.etape ? 'une étape' : 'la course') + ' = ' + ((r.etape || r.course || r.cg)[0]) + ' × ' + L.multAt(l, 1) + ' = <strong>' +
      Math.round((r.etape || r.course || r.cg)[0] * L.multAt(l, 1) * 100) / 100 + ' points</strong>.</p>';
  }

  function readFile(file, cb) {
    var fr = new FileReader();
    fr.onload = function () { cb(String(fr.result || '')); };
    fr.readAsText(file);
  }

  function findLobby(id) {
    for (var i = 0; i < state.lobbies.length; i++) if (state.lobbies[i].id === id) return state.lobbies[i];
    return null;
  }

  var AV_COLORS = ['#6B1A2B', '#0f766e', '#a16207', '#4338ca', '#be123c', '#4d7c0f', '#7c3aed', '#b45309', '#0369a1', '#9d174d', '#3f6212', '#575757'];

  function pseudoOf(l, pid) {
    var p = l.players.filter(function (x) { return x.id === pid; })[0];
    return p ? p.pseudo : '?';
  }

  function initials(name) {
    var parts = String(name).trim().split(/\s+/);
    var s = parts.length > 1 ? parts[0][0] + parts[1][0] : String(name).slice(0, 2);
    return s.toUpperCase();
  }

  function avatar(l, pid, size) {
    var p = l.players.filter(function (x) { return x.id === pid; })[0] || { pseudo: '?', avatar: '' };
    var idx = Math.max(0, l.order.indexOf(pid));
    var img = p.avatar ? '<img src="' + esc(p.avatar) + '" alt="" referrerpolicy="no-referrer" onerror="this.remove()">' : '';
    return '<span class="av" style="width:' + size + 'px;height:' + size + 'px;font-size:' + Math.round(size * 0.42) +
      'px;background:' + AV_COLORS[idx % AV_COLORS.length] + '" title="' + esc(p.pseudo) + '">' + esc(initials(p.pseudo)) + img + '</span>';
  }

  function statusBadge(l) {
    return L.isDone(l)
      ? '<span class="badge done">Draft terminé</span>'
      : '<span class="badge">En cours · ' + l.picks.length + '/' + L.totalPicks(l) + '</span>';
  }

  /* ---------- Routeur ---------- */

  function route() {
    if (cleanup) { cleanup(); cleanup = null; }
    var parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
    window.scrollTo(0, 0);
    $$('.top nav a').forEach(function (a) {
      a.classList.toggle('on', a.getAttribute('data-nav') === (parts[0] === 'coureurs' ? 'coureurs' : ''));
    });
    if (!parts.length) return viewHome();
    if (parts[0] === 'nouveau') return viewNew();
    if (parts[0] === 'coureurs') return viewRiders();
    if (parts[0] === 'draft' && parts[1]) return viewDraft(parts[1]);
    if (parts[0] === 'resultats' && parts[1]) return viewResults(parts[1]);
    viewNotFound();
  }

  function viewNotFound() {
    app.innerHTML = '<div class="empty"><h3>Page introuvable</h3><p>Ce lobby n’existe plus ou le lien est incorrect.</p><a class="btn" href="#/">Retour à l’accueil</a></div>';
  }

  /* ============================================================
     ACCUEIL
     ============================================================ */
  function viewHome() {
    var lobbies = state.lobbies.slice().sort(function (a, b) { return b.createdAt - a.createdAt; });
    var cards = lobbies.map(function (l) {
      var avs = l.order.map(function (pid) { return avatar(l, pid, 32); }).join('');
      return '<article class="card">' +
        '<div class="lc-top"><div><h3>' + esc(l.nom) + '</h3>' + (l.course ? '<p class="muted">' + esc(l.course) + '</p>' : '') + '</div>' + statusBadge(l) + '</div>' +
        '<div class="avatars">' + avs + '</div>' +
        '<div class="lc-actions">' +
        '<a class="btn small" href="#/draft/' + l.id + '">' + (L.isDone(l) ? 'Voir le draft' : 'Draft') + '</a>' +
        '<a class="btn small ghost" href="#/resultats/' + l.id + '">Classement</a>' +
        '<button class="link danger" data-del="' + l.id + '">Supprimer</button>' +
        '</div></article>';
    }).join('');

    app.innerHTML =
      '<section class="hero"><h1>Le fantasy cyclisme entre potes</h1>' +
      '<p>Crée un lobby, drafte tes coureurs à tour de rôle (ordre serpent) et suis le classement étape après étape.</p>' +
      '<a class="btn" href="#/nouveau">+ Créer un lobby</a></section>' +
      '<h2>Mes lobbies</h2>' +
      (cards ? '<div class="grid">' + cards + '</div>'
        : '<div class="empty"><p>Aucun lobby pour l’instant.</p><a class="btn" href="#/nouveau">Créer mon premier lobby</a></div>') +
      '<details class="panel" style="margin-top:24px"><summary>Sauvegarde des données</summary>' +
      '<p class="muted">Tout est enregistré dans ce navigateur. Exporte une sauvegarde pour la garder ou la transférer sur un autre appareil.</p>' +
      '<div class="tools"><button class="btn small ghost" id="bkExport">Exporter la sauvegarde</button>' +
      '<label class="btn small ghost" style="margin:0;cursor:pointer">Importer une sauvegarde<input type="file" id="bkImport" accept=".json,application/json" hidden></label></div>' +
      (S.isMemoryOnly() ? '<p class="notice">Le stockage du navigateur est indisponible ici : les données seront perdues à la fermeture de la page.</p>' : '') +
      '</details>';

    app.onclick = function (e) {
      var del = e.target.closest('[data-del]');
      if (del) {
        var l = findLobby(del.getAttribute('data-del'));
        if (l) ask('Supprimer le lobby « ' + l.nom + ' » ? Cette action est définitive.', 'Supprimer').then(function (ok) {
          if (!ok) return;
          state.lobbies = state.lobbies.filter(function (x) { return x.id !== l.id; });
          S.save(); viewHome();
        });
      }
    };
    $('#bkExport').onclick = function () {
      download('cyclofantasy-sauvegarde-' + new Date().toISOString().slice(0, 10) + '.json', S.exportJSON(), 'application/json');
    };
    $('#bkImport').onchange = function (e) {
      var f = e.target.files[0]; if (!f) return;
      readFile(f, function (txt) {
        var obj;
        try { obj = JSON.parse(txt); } catch (err) { return toast('Fichier invalide : ' + err.message); }
        ask('Remplacer toutes les données actuelles par cette sauvegarde ?', 'Remplacer').then(function (ok) {
          if (!ok) return;
          try { S.replaceAll(obj); state = S.get(); toast('Sauvegarde importée.'); viewHome(); }
          catch (err) { toast('Fichier invalide : ' + err.message); }
        });
      });
    };
  }

  /* ============================================================
     NOUVEAU LOBBY
     ============================================================ */
  function viewNew() {
    app.onclick = null;
    app.innerHTML =
      '<h1>Créer un lobby</h1><p class="sub" style="margin-bottom:16px">Les joueurs draftent chacun leur tour sur cet appareil.</p>' +
      '<form id="newForm">' +
      '<section class="panel"><h2>1. La course</h2>' +
      '<div class="row2"><div class="field"><label for="f_race">Course</label><select id="f_race"><option value="">Autre course (écrire le nom)</option></select>' +
      '<p class="hint" id="raceInfo">Chargement des courses…</p></div>' +
      '<div class="field" id="courseBox"><label for="f_course">Nom de la course</label><input type="text" id="f_course" maxlength="60" placeholder="Ex. Tour de France 2027"></div></div>' +
      '<div class="field"><label for="f_nom">Nom du lobby *</label><input type="text" id="f_nom" required maxlength="60" placeholder="Ex. Les Grimpeurs"></div></section>' +

      '<section class="panel"><h2>2. Les joueurs</h2>' +
      '<div class="field"><label for="f_players">Joueurs * (un par ligne, 2 à 15)</label>' +
      '<textarea id="f_players" required placeholder="Kévin&#10;Max&#10;Julie | https://exemple.fr/julie.jpg"></textarea>' +
      '<p class="hint">Option : ajoute « | » puis l’adresse d’une photo pour avoir un avatar.</p></div>' +
      '<div class="field"><label for="f_order">Ordre de passage</label><select id="f_order">' +
      '<option value="hasard">Tiré au hasard (tout le monde)</option>' +
      '<option value="liste">Dans l’ordre de la liste</option>' +
      '<option value="manuel">Je le définis moi-même</option>' +
      '<option value="partiel">Seulement certains joueurs tirés au hasard</option></select>' +
      '<p class="hint" id="orderHint"></p></div><div id="orderList"></div>' +
      '<label class="check"><input type="checkbox" id="f_snake" checked><span>Ordre serpent (1→2→3 puis 3→2→1…)</span></label></section>' +

      '<section class="panel"><h2>3. Le draft</h2>' +
      '<div class="row2"><div class="field"><label for="f_picks">Nombre de coureurs par joueur</label>' +
      '<div class="stepper"><button type="button" data-step="-1" aria-label="Moins">−</button><input type="number" id="f_picks" min="1" max="30" value="' + CFG.defaultMaxPicks + '"><button type="button" data-step="1" aria-label="Plus">+</button></div></div>' +
      '<div class="field"><label for="f_timer">Temps par pick (secondes)</label><input type="number" id="f_timer" min="0" max="600" value="' + CFG.defaultTimer + '">' +
      '<p class="hint">0 = sans limite. À la fin du temps, le coureur sélectionné (ou à défaut le meilleur disponible) est pris automatiquement.</p></div></div>' +
      '<label>Multiplicateur de points pour chaque choix</label><div class="mults" id="mults"></div>' +
      '<p class="hint">Les points du coureur sont multipliés selon son rang dans tes choix. ×1 partout = pas d’effet.</p></section>' +

      '<details class="panel" id="rulesBox"><summary>4. Barème des points (modifiable)</summary><p class="muted" id="rulesNote"></p><div id="rulesForm"></div></details>' +
      '<p class="hint" id="poolInfo" style="margin-bottom:14px"></p>' +
      '<button class="btn" type="submit">Lancer le draft</button></form>';

    var races = [], race = null, startlist = null, req = 0, order = [], tossed = {}, mults = [];
    var rulesDirty = false;

    function key(p) { return p.pseudo.toLowerCase(); }

    /* Course */
    function pool() { return startlist && startlist.length ? L.ridersFromFeed(startlist, state.riders) : state.riders; }
    function renderPool() {
      $('#poolInfo').textContent = startlist && startlist.length
        ? 'Coureurs proposés : les ' + startlist.length + ' partants de la course.'
        : 'Coureurs proposés : les ' + state.riders.length + ' de la page Coureurs.';
    }
    function pickRace() {
      race = races.filter(function (c) { return c.id === $('#f_race').value; })[0] || null;
      startlist = null;
      $('#courseBox').style.display = race ? 'none' : '';
      var info = $('#raceInfo'), mine = ++req;
      if (!race) info.textContent = races.length ? 'Résultats à saisir à la main pour une course hors liste.' : 'La liste des courses est disponible sur le site en ligne.';
      else if (race.partants) {
        info.textContent = 'Chargement des partants…';
        F.race(race.id).then(function (d) {
          if (mine !== req) return;
          startlist = d.startlist || []; info.textContent = startlist.length + ' partants. Points importés automatiquement.'; renderPool();
        }).catch(function () { if (mine === req) info.textContent = 'Partants indisponibles pour le moment : la liste complète sera utilisée.'; });
      } else info.textContent = 'Partants pas (encore) publiés : tous les coureurs seront proposés. Points importés automatiquement.';
      if (!rulesDirty) fillRules();
      renderPool();
    }
    $('#f_race').onchange = pickRace;
    loadRaces().then(function (cs) {
      if (!$('#f_race')) return;
      races = cs;
      if (cs.length) {
        $('#f_race').innerHTML = raceOptions(cs) + '<option value="">Autre course (écrire le nom)</option>';
      }
      pickRace();
    });

    /* Ordre des joueurs */
    var HINTS = {
      hasard: 'Le tirage est fait au lancement du draft.',
      liste: 'Le premier de la liste choisit en premier.',
      manuel: 'Utilise les flèches pour placer chaque joueur.',
      partiel: 'Coche les joueurs à tirer au sort : leur place sera tirée au hasard. Les autres gardent leur ordre entre eux.'
    };
    function renderOrder() {
      var mode = $('#f_order').value, ps = L.parsePlayers($('#f_players').value);
      var keys = ps.map(key);
      order = order.filter(function (k) { return keys.indexOf(k) >= 0; });
      keys.forEach(function (k) { if (order.indexOf(k) < 0) order.push(k); });
      $('#orderHint').textContent = HINTS[mode];
      if (mode !== 'manuel' && mode !== 'partiel') { $('#orderList').innerHTML = ''; return; }
      $('#orderList').innerHTML = !ps.length ? '<p class="muted">Écris d’abord les joueurs ci-dessus.</p>' : order.map(function (k, i) {
        var p = ps[keys.indexOf(k)];
        return '<div class="orow"><span class="num">' + (i + 1) + '</span><span class="oname">' + esc(p.pseudo) + '</span>' +
          (mode === 'partiel' ? '<label class="toss"><input type="checkbox" data-toss="' + i + '"' + (tossed[k] ? ' checked' : '') + '> au hasard</label>' : '') +
          '<button type="button" data-up="' + i + '" aria-label="Monter ' + esc(p.pseudo) + '"' + (i ? '' : ' disabled') + '>▲</button>' +
          '<button type="button" data-down="' + i + '" aria-label="Descendre ' + esc(p.pseudo) + '"' + (i < order.length - 1 ? '' : ' disabled') + '>▼</button></div>';
      }).join('');
    }
    $('#f_order').onchange = $('#f_players').oninput = renderOrder;
    $('#orderList').onclick = function (e) {
      var b = e.target.closest('[data-up],[data-down]'); if (!b) return;
      var up = b.hasAttribute('data-up'), i = Number(b.getAttribute(up ? 'data-up' : 'data-down')), j = up ? i - 1 : i + 1;
      var t = order[i]; order[i] = order[j]; order[j] = t; renderOrder();
    };
    $('#orderList').onchange = function (e) {
      if (e.target.hasAttribute('data-toss')) tossed[order[Number(e.target.getAttribute('data-toss'))]] = e.target.checked;
    };

    /* Nombre de coureurs et multiplicateurs */
    function nbPicks() { return Math.max(1, Math.min(30, parseInt($('#f_picks').value, 10) || CFG.defaultMaxPicks)); }
    function renderMults() {
      var html = '';
      for (var i = 0; i < nbPicks(); i++) {
        if (mults[i] === undefined) mults[i] = 1;
        html += '<label><span>' + (i + 1) + (i ? 'e' : 'er') + ' choix</span><span class="x">×<input type="number" min="0" max="100" step="any" inputmode="decimal" data-m="' + i + '" value="' + esc(mults[i]) + '"></span></label>';
      }
      $('#mults').innerHTML = html;
    }
    $('#f_picks').oninput = renderMults;
    $('.stepper').onclick = function (e) {
      var b = e.target.closest('[data-step]'); if (!b) return;
      $('#f_picks').value = Math.max(1, Math.min(30, nbPicks() + Number(b.getAttribute('data-step')))); renderMults();
    };
    $('#mults').oninput = function (e) { mults[Number(e.target.getAttribute('data-m'))] = e.target.value; };

    /* Barème */
    function fillRules() {
      var type = race ? raceType(race) : 'gt', r = L.defaultRules(type);
      $('#rulesNote').textContent = 'Barème ' + { gt: 'des Grands Tours', etapes: 'des autres courses par étapes', jour: 'des classiques' }[type] + ' de votre ligue. Points de la 1re place, puis de la 2e, etc., séparés par des virgules. Case vide = pas de points.';
      $('#rulesForm').innerHTML = Object.keys(r).map(function (k) {
        return '<div class="field"><label>' + esc(L.RULE_LABELS[k]) + '</label><input type="text" data-rule="' + k + '" value="' + r[k].join(', ') + '"></div>';
      }).join('');
    }
    $('#rulesForm').oninput = function () { rulesDirty = true; };

    fillRules(); renderOrder(); renderMults(); renderPool();

    $('#newForm').onsubmit = function (e) {
      e.preventDefault();
      var players = L.parsePlayers($('#f_players').value), maxPicks = nbPicks(), mode = $('#f_order').value;
      var timer = parseInt($('#f_timer').value, 10), riders = pool();
      if (!isFinite(timer) || timer < 0) timer = 0;
      if (players.length < 2) return toast('Il faut au moins 2 joueurs.');
      if (players.length > 15) return toast('15 joueurs maximum.');
      if (players.length * maxPicks > riders.length) {
        return toast('Pas assez de coureurs (' + riders.length + ') pour ' + players.length + ' joueurs × ' + maxPicks + '.');
      }
      var byKey = {}; players.forEach(function (p) { byKey[key(p)] = p.id; });
      var ids = (mode === 'manuel' || mode === 'partiel' ? order : players.map(key)).map(function (k) { return byKey[k]; });
      var toss = order.filter(function (k) { return tossed[k]; }).map(function (k) { return byKey[k]; });
      if (mode === 'partiel' && (!toss.length || toss.length >= ids.length)) {
        return toast('Coche au moins un joueur à tirer au hasard, mais pas tous.');
      }
      var bad = false, m = mults.slice(0, maxPicks).map(function (v) {
        var n = Number(String(v).replace(',', '.')); if (v === '' || !isFinite(n) || n < 0) bad = true; return n;
      });
      if (bad) return toast('Multiplicateur invalide : écris un nombre, par exemple 1 ou 1.5.');
      var rules = {}, wrong = '';
      $$('[data-rule]').forEach(function (inp) {
        var k = inp.getAttribute('data-rule'), v = inp.value.trim() ? L.parseScale(inp.value) : [];
        if (!v) wrong = L.RULE_LABELS[k]; else rules[k] = v;
      });
      if (wrong) { $('#rulesBox').open = true; return toast('Barème invalide pour « ' + wrong + ' ».'); }
      if (!(rules.etape || rules.course || rules.cg || []).length) return toast('Le barème doit donner des points au moins au vainqueur.');
      var lobby = L.createLobby({
        nom: $('#f_nom').value.trim(), course: race ? race.nom : $('#f_course').value.trim(), raceId: race ? race.id : '',
        players: players, maxPicks: maxPicks, timerSec: timer, snake: $('#f_snake').checked,
        order: L.orderPlayers(ids, mode, toss), mults: m, rules: rules
      }, riders);
      state.lobbies.push(lobby);
      S.save();
      location.hash = '#/draft/' + lobby.id;
    };
  }

  /* ============================================================
     DRAFT
     ============================================================ */
  function viewDraft(id) {
    var l = findLobby(id);
    if (!l) return viewNotFound();
    app.onclick = null;

    var selected = null, filter = 'Tous', query = '', viewPid = null, view = 'equipe', closed = {};
    var total = L.totalPicks(l), paused = false;
    if (!L.isDone(l)) { l.turnStartedAt = Date.now(); S.save(); }

    var cats = ['Tous'].concat(Array.from(new Set(l.riders.map(function (r) { return r.categorie; }))).sort());

    app.innerHTML =
      '<div class="draft-head"><div><h1>' + esc(l.nom) + '</h1><p class="sub" id="sub"></p><button class="btn ghost small cancel-draft" id="cancelDraft">Annuler la draft</button></div>' +
      '<div class="timer" id="timer"><span class="tval" id="tval"></span><span class="tbar"><span class="tfill" id="tfill"></span></span></div></div>' +
      '<details class="panel rules"><summary>Règles des points</summary>' + rulesHTML(l) + '</details>' +
      '<div class="banner" id="banner"></div>' +
      '<div class="draft-grid">' +
      '<section class="panel p-order"><h2>Ordre de draft</h2><div id="order"></div><div class="upcoming" id="upcoming"></div></section>' +
      '<section class="panel p-riders"><h2>Coureurs disponibles <span class="count" id="count"></span></h2>' +
      '<input type="search" id="search" placeholder="Rechercher un coureur ou une équipe…" autocomplete="off">' +
      '<div class="seg" id="seg"><button data-view="equipe">Par équipe</button><button data-view="points">Par points</button></div>' +
      '<div class="filters" id="filters"></div><div class="rider-list" id="riders"></div></section>' +
      '<section class="panel p-team"><h2 id="teamTitle">Équipe</h2><div id="team"></div></section>' +
      '</div>' +
      '<div class="actionbar" id="bar"></div>';

    var el = {
      sub: $('#sub'), timer: $('#timer'), tval: $('#tval'), tfill: $('#tfill'), banner: $('#banner'),
      order: $('#order'), upcoming: $('#upcoming'), count: $('#count'), filters: $('#filters'),
      riders: $('#riders'), seg: $('#seg'), team: $('#team'), teamTitle: $('#teamTitle'), bar: $('#bar'), search: $('#search')
    };

    function renderHead() {
      var done = L.isDone(l), n = l.picks.length, c = l.course ? esc(l.course) + ' · ' : '';
      el.sub.innerHTML = done ? c + 'Draft terminé · ' + total + ' picks'
        : c + 'Tour ' + L.roundOf(l, n) + '/' + l.maxPicks + ' · Pick ' + (n + 1) + '/' + total + (l.snake ? ' · ordre serpent' : '');
      if (done) {
        el.banner.className = 'banner done';
        el.banner.innerHTML = '<strong>Draft terminé !</strong> <a class="btn small" href="#/resultats/' + l.id + '">Voir le classement</a>';
      } else {
        var pid = L.currentPlayerId(l);
        el.banner.className = 'banner';
        el.banner.innerHTML = avatar(l, pid, 30) + '<span>Au tour de <strong>' + esc(pseudoOf(l, pid)) + '</strong></span>';
      }
    }

    function renderOrder() {
      var cur = L.currentPlayerId(l), shown = viewPid || cur || l.order[0];
      el.order.innerHTML = l.order.map(function (pid) {
        var count = L.teamOf(l, pid).length, dots = '';
        for (var i = 0; i < l.maxPicks; i++) dots += '<i class="dot' + (i < count ? ' on' : '') + '"></i>';
        return '<button class="prow' + (pid === cur ? ' active' : '') + (pid === shown ? ' viewing' : '') + '" data-pid="' + pid + '">' +
          avatar(l, pid, 36) + '<span class="pinfo"><span class="pname">' + esc(pseudoOf(l, pid)) +
          (pid === cur ? '<span class="tag now">Joue</span>' : '') + '</span><span class="dots">' + dots + '</span></span></button>';
      }).join('');

      if (L.isDone(l)) { el.upcoming.innerHTML = ''; return; }
      var next = [];
      for (var i = l.picks.length + 1; i < Math.min(total, l.picks.length + 4); i++) next.push(esc(pseudoOf(l, L.playerAtPick(l, i))));
      el.upcoming.innerHTML = next.length ? 'À suivre : <strong>' + next.join('</strong> → <strong>') + '</strong>' : 'Dernier pick du draft.';
    }

    function renderFilters() {
      el.filters.style.display = cats.length > 2 ? '' : 'none';
      $$('button', el.seg).forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-view') === view); });
      el.filters.innerHTML = cats.map(function (c) {
        return '<button class="pill' + (c === filter ? ' on' : '') + '" data-cat="' + esc(c) + '">' + esc(c) + '</button>';
      }).join('');
    }

    function renderRiders() {
      var avail = L.available(l);
      if (selected && !avail.some(function (r) { return r.id === selected; })) selected = null;
      var q = norm(query);
      var list = avail.filter(function (r) {
        return (filter === 'Tous' || r.categorie === filter) && (!q || norm(r.nom + ' ' + r.equipe).indexOf(q) >= 0);
      }).sort(function (a, b) { return (b.points_base - a.points_base) || a.nom.localeCompare(b.nom); });
      el.count.textContent = '(' + list.length + ')';
      function row(r) {
        return '<button class="rider' + (r.id === selected ? ' sel' : '') + '" data-id="' + esc(r.id) + '">' +
          '<span class="r-main"><span class="r-name">' + esc(r.nom) + '</span>' + (view === 'equipe' ? '' : '<span class="r-team">' + esc(r.equipe) + '</span>') +
          (r.categorie && r.categorie !== 'Autre' ? '<span class="tag">' + esc(r.categorie) + '</span>' : '') + '</span><span class="r-pts">' + esc(r.points_base) + ' pts</span></button>';
      }
      var html = '';
      if (view === 'equipe') {
        var groups = {};
        list.forEach(function (r) { (groups[r.equipe] = groups[r.equipe] || []).push(r); });
        html = Object.keys(groups).sort(function (a, b) { return a.localeCompare(b, 'fr'); }).map(function (t) {
          var shut = closed[t] && !q;
          return '<button class="team-h" data-team="' + esc(t) + '" aria-expanded="' + !shut + '"><span>' + (shut ? '▸' : '▾') + ' ' + esc(t) + '</span><span>' + groups[t].length + '</span></button>' +
            (shut ? '' : groups[t].map(row).join(''));
        }).join('');
      } else html = list.map(row).join('');
      el.riders.innerHTML = html || '<div class="empty">Aucun coureur ne correspond.</div>';
    }

    function renderTeam() {
      var pid = viewPid || L.currentPlayerId(l) || l.order[0];
      var team = L.teamOf(l, pid), html = '';
      el.teamTitle.textContent = 'Équipe de ' + pseudoOf(l, pid);
      for (var i = 0; i < l.maxPicks; i++) {
        var t = team[i];
        html += t
          ? '<div class="slot"><span class="num">' + (i + 1) + '</span><span class="s-name">' + esc(t.rider.nom) +
            '<span class="s-team">' + esc(t.rider.equipe) + '</span></span><span class="mult">×' + esc(L.multAt(l, i)) + '</span></div>'
          : '<div class="slot empty"><span class="num">' + (i + 1) + '</span><span class="s-name">À choisir</span><span class="mult">×' + esc(L.multAt(l, i)) + '</span></div>';
      }
      el.team.innerHTML = html;
    }

    function renderBar() {
      if (L.isDone(l)) {
        el.bar.innerHTML = '<div class="bar-info"><strong>Le draft est terminé</strong></div>' +
          '<div class="bar-actions">' + (l.picks.length ? '<button class="btn ghost small" id="undo">Annuler le dernier pick</button>' : '') +
          '<a class="btn" href="#/resultats/' + l.id + '">Voir le classement</a></div>';
        return;
      }
      var cur = L.currentPlayerId(l);
      var r = selected ? L.riderById(l, selected) : null;
      el.bar.innerHTML =
        '<div class="bar-info">' + (r
          ? '<strong>' + esc(r.nom) + '</strong><span>' + esc(r.equipe) + ' · ' + esc(r.points_base) + ' pts · compte ×' + esc(L.multAt(l, L.teamOf(l, cur).length)) + '</span>'
          : '<span>Sélectionne un coureur pour <strong>' + esc(pseudoOf(l, cur)) + '</strong></span>') + '</div>' +
        '<div class="bar-actions">' + (l.picks.length ? '<button class="btn ghost small" id="undo">Annuler le dernier pick</button>' : '') +
        '<button class="btn" id="choose"' + (r ? '' : ' disabled') + '>' + (r ? 'Choisir ' + esc(r.nom) : 'Choisir') + '</button></div>';
    }

    function renderAll() { renderHead(); renderOrder(); renderFilters(); renderRiders(); renderTeam(); renderBar(); tick(); }

    function doPick(riderId) {
      try { L.makePick(l, riderId); } catch (err) { toast(err.message); return false; }
      S.save();
      selected = null; viewPid = null;
      renderAll();
      if (L.isDone(l)) toast('Draft terminé !');
      return true;
    }

    function autoPick() {
      var ok = selected && L.available(l).some(function (r) { return r.id === selected; });
      var rid = ok ? selected : (L.bestAvailable(l) || {}).id;
      if (!rid) return;
      var who = pseudoOf(l, L.currentPlayerId(l)), r = L.riderById(l, rid);
      if (doPick(rid)) toast('Temps écoulé : ' + r.nom + ' choisi pour ' + who);
    }

    function tick() {
      if (paused) return;
      if (L.isDone(l)) { el.timer.classList.add('hidden'); return; }
      el.timer.classList.remove('hidden');
      if (!l.timerSec) { el.tval.textContent = '∞'; el.tfill.style.width = '100%'; el.timer.classList.remove('urgent'); return; }
      var elapsed = (Date.now() - l.turnStartedAt) / 1000;
      var rem = Math.ceil(l.timerSec - elapsed);
      el.tval.textContent = fmtTime(rem);
      el.tfill.style.width = Math.max(0, Math.min(100, (l.timerSec - elapsed) / l.timerSec * 100)) + '%';
      el.timer.classList.toggle('urgent', rem <= 10);
      if (rem <= 0) autoPick();
    }

    el.riders.onclick = function (e) {
      var h = e.target.closest('.team-h');
      if (h) { var t = h.getAttribute('data-team'); closed[t] = !closed[t]; renderRiders(); return; }
      var b = e.target.closest('.rider'); if (!b) return;
      selected = (selected === b.getAttribute('data-id')) ? null : b.getAttribute('data-id');
      renderRiders(); renderBar();
    };
    el.seg.onclick = function (e) {
      var b = e.target.closest('[data-view]'); if (!b) return;
      view = b.getAttribute('data-view'); el.riders.scrollTop = 0; renderFilters(); renderRiders();
    };
    $('#cancelDraft').onclick = function () {
      var since = Date.now(); paused = true;
      choose('Annuler la draft « ' + l.nom + ' » ?', [
        ['zero', 'Recommencer à zéro', 'Efface tous les choix, garde les joueurs, l’ordre et les règles.'],
        ['suppr', 'Supprimer le lobby', 'Tout est effacé définitivement.']
      ]).then(function (v) {
        paused = false;
        if (v === 'suppr') { state.lobbies = state.lobbies.filter(function (x) { return x.id !== l.id; }); S.save(); location.hash = '#/'; toast('Draft annulée.'); return; }
        if (v === 'zero') { l.picks = []; l.status = 'draft'; l.turnStartedAt = Date.now(); selected = null; viewPid = null; toast('Le draft repart à zéro.'); }
        else l.turnStartedAt += Date.now() - since;      // le chrono était en pause
        S.save(); renderAll();
      });
    };
    el.filters.onclick = function (e) {
      var b = e.target.closest('.pill'); if (!b) return;
      filter = b.getAttribute('data-cat'); renderFilters(); renderRiders();
    };
    el.order.onclick = function (e) {
      var b = e.target.closest('.prow'); if (!b) return;
      var pid = b.getAttribute('data-pid');
      viewPid = (pid === L.currentPlayerId(l)) ? null : pid;
      renderOrder(); renderTeam();
    };
    el.search.oninput = function () { query = el.search.value; renderRiders(); };
    el.bar.onclick = function (e) {
      if (e.target.closest('#choose') && selected) doPick(selected);
      else if (e.target.closest('#undo')) {
        var p = L.undoLast(l); S.save();
        if (p) { var r = L.riderById(l, p.riderId); toast('Pick annulé : ' + (r ? r.nom : '')); }
        selected = null; viewPid = null; renderAll();
      }
    };

    renderAll();
    var h = setInterval(tick, 500);
    cleanup = function () { clearInterval(h); };
  }

  /* ============================================================
     CLASSEMENT / RÉSULTATS
     ============================================================ */
  function viewResults(id) {
    var l = findLobby(id);
    if (!l) return viewNotFound();
    app.onclick = null;
    var total = L.totalPicks(l);

    app.innerHTML =
      '<div class="draft-head"><div><h1>Classement</h1><p class="sub">' + esc(l.nom) + (l.course ? ' · ' + esc(l.course) : '') + '</p></div>' +
      '<a class="btn ghost small" href="#/draft/' + l.id + '">← Retour au draft</a></div>' +
      (L.isDone(l) ? '' : '<div class="notice">Draft en cours : ' + l.picks.length + '/' + total + ' picks. Le classement se base sur les picks déjà faits.</div>') +
      '<section class="panel"><h2>Classement</h2><div id="ranking"></div></section>' +
      '<section class="panel"><h2>Équipes</h2><div class="teams" id="teams"></div></section>' +
      '<section class="panel" id="feedRes"><h2>Résultats automatiques</h2><div class="inline-form"><select id="frCourse" aria-label="Course"><option value="">Chargement…</option></select>' +
      '<button class="btn small" id="frGo" type="button">Mettre à jour</button></div><p class="hint" id="frInfo"></p></section>' +
      '<details class="panel rules"><summary>Règles des points</summary>' + rulesHTML(l) + '</details>' +
      '<section class="panel"><h2>Courses et points</h2>' +
      '<p class="muted">Points avant multiplicateur. Tu peux corriger ou compléter un coureur (combativité, maillots du jour, places 11 à 15…) : ta valeur est gardée lors des mises à jour.</p>' +
      '<form class="inline-form" id="addCourse"><input type="text" name="nom" placeholder="Ex. Étape 1 – Barcelone" maxlength="60" required><button class="btn small" type="submit">Ajouter</button></form>' +
      '<div id="courses"></div></section>';

    function renderRanking() {
      var rows = L.scores(l);
      var head = '<th>#</th><th>Joueur</th>' + l.courses.map(function (c) { return '<th class="num" title="' + esc(c.nom) + '">' + esc(c.nom.length > 14 ? c.nom.slice(0, 13) + '…' : c.nom) + '</th>'; }).join('') + '<th class="num">Total</th>';
      var body = rows.map(function (r) {
        return '<tr><td class="rank' + (r.rank === 1 ? ' r1' : '') + '">' + r.rank + '</td>' +
          '<td><span class="player-cell">' + avatar(l, r.playerId, 34) + esc(pseudoOf(l, r.playerId)) + '</span></td>' +
          r.perCourse.map(function (v) { return '<td class="num">' + v + '</td>'; }).join('') +
          '<td class="num total">' + r.total + '</td></tr>';
      }).join('');
      $('#ranking').innerHTML = '<div class="table-wrap"><table><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>' +
        (l.courses.length ? '' : '<p class="hint">Aucun point saisi pour l’instant : ajoute une course ci-dessous.</p>');
    }

    function renderTeams() {
      $('#teams').innerHTML = l.order.map(function (pid) {
        var team = L.teamOf(l, pid), sum = 0;
        var items = team.map(function (t, i) {
          var base = L.riderTotal(l, t.pick.riderId), k = L.multAt(l, i), pts = Math.round(base * k * 100) / 100; sum += pts;
          return '<li><span>' + esc(t.rider.nom) + (k !== 1 ? ' <small>' + base + ' ×' + k + '</small>' : '') + '</span><strong>' + pts + '</strong></li>';
        }).join('') || '<li class="muted"><span>Aucun coureur</span></li>';
        return '<div class="team-card"><header>' + avatar(l, pid, 34) + '<strong>' + esc(pseudoOf(l, pid)) + '</strong><span class="total">' + Math.round(sum * 100) / 100 + '</span></header><ul>' + items + '</ul></div>';
      }).join('');
    }

    function renderCourses() {
      if (!l.courses.length) { $('#courses').innerHTML = ''; return; }
      $('#courses').innerHTML = l.courses.map(function (c) {
        var groups = l.order.map(function (pid) {
          var team = L.teamOf(l, pid);
          if (!team.length) return '';
          return '<div class="pts-group-title">' + avatar(l, pid, 22) + esc(pseudoOf(l, pid)) + '</div>' +
            team.map(function (t) {
              var v = c.points[t.pick.riderId];
              return '<label class="pts-row"><span>' + esc(t.rider.nom) + '<span class="who">' + esc(t.rider.equipe) + '</span></span>' +
                '<input type="number" step="any" inputmode="decimal" data-c="' + c.id + '" data-r="' + esc(t.pick.riderId) + '" value="' + (v === undefined ? '' : esc(v)) + '" placeholder="0"></label>';
            }).join('');
        }).join('');
        return '<div class="course-card"><header><h3>' + esc(c.nom) + '</h3><button class="link danger" data-delc="' + c.id + '">Supprimer</button></header>' +
          '<div class="pts-grid">' + (groups || '<p class="muted">Aucun coureur drafté.</p>') + '</div></div>';
      }).join('');
    }

    function refresh() { renderRanking(); renderTeams(); }

    $('#addCourse').onsubmit = function (e) {
      e.preventDefault();
      var nom = this.nom.value.trim(); if (!nom) return;
      l.courses.push({ id: L.uid('c'), nom: nom, points: {} });
      S.save(); this.reset(); renderCourses(); refresh();
    };
    $('#courses').oninput = function (e) {
      var inp = e.target.closest('input[data-c]'); if (!inp) return;
      var c = l.courses.filter(function (x) { return x.id === inp.getAttribute('data-c'); })[0]; if (!c) return;
      var rid = inp.getAttribute('data-r');
      if (inp.value === '') { delete c.points[rid]; if (c.manual) delete c.manual[rid]; }
      else { c.points[rid] = Number(inp.value); if (c.feed) (c.manual = c.manual || {})[rid] = c.points[rid]; }
      S.save(); refresh();
    };
    $('#courses').onclick = function (e) {
      var b = e.target.closest('[data-delc]'); if (!b) return;
      var c = l.courses.filter(function (x) { return x.id === b.getAttribute('data-delc'); })[0];
      if (c) ask('Supprimer « ' + c.nom + ' » et ses points ?', 'Supprimer').then(function (ok) {
        if (!ok) return;
        l.courses = l.courses.filter(function (x) { return x.id !== c.id; });
        S.save(); renderCourses(); refresh();
      });
    };

    /* ----- Résultats automatiques : mis à jour à chaque ouverture de la page ----- */
    function sync(asked) {
      var id = $('#frCourse').value, info = $('#frInfo');
      if (!id) { info.textContent = 'Choisis la course de ce lobby pour importer ses points.'; return; }
      info.textContent = 'Mise à jour…';
      F.race(id).then(function (d) {
        if (!$('#frInfo')) return;
        if (l.raceId && l.raceId !== id) l.courses = l.courses.filter(function (c) { return !c.feed; });
        l.raceId = id;
        var n = L.syncRace(l, d);
        S.save(); renderCourses(); refresh();
        info.textContent = n ? n + ' résultat(s) à jour. Source : Wikipédia (top 10 uniquement).' : 'Pas encore de résultat pour cette course.';
        if (asked) toast(n ? 'Points mis à jour.' : 'Pas encore de résultat.');
      }).catch(function () { if ($('#frInfo')) info.textContent = 'Pas encore de résultat pour cette course.'; });
    }
    loadRaces().then(function (cs) {
      if (!$('#frCourse')) return;
      if (!cs.length) { $('#frCourse').innerHTML = '<option value="">Aucune course</option>'; $('#frInfo').textContent = 'Les résultats automatiques sont disponibles sur le site en ligne.'; return; }
      $('#frCourse').innerHTML = '<option value="">Choisir la course…</option>' + raceOptions(cs);
      $('#frCourse').value = cs.some(function (c) { return c.id === l.raceId; }) ? l.raceId : '';
      sync(false);
    });
    $('#frGo').onclick = function () { sync(true); };

    renderCourses(); refresh();
  }

  /* ============================================================
     COUREURS (liste de référence pour les nouveaux lobbies)
     ============================================================ */
  function viewRiders() {
    app.onclick = null;

    function render() {
      var rows = state.riders.slice().sort(function (a, b) { return b.points_base - a.points_base; }).map(function (r) {
        return '<tr><td>' + esc(r.nom) + '</td><td>' + esc(r.equipe) + '</td><td><span class="tag">' + esc(r.categorie) + '</span></td>' +
          '<td class="num">' + esc(r.points_base) + '</td><td class="num"><button class="link danger" data-delr="' + esc(r.id) + '">Retirer</button></td></tr>';
      }).join('');

      app.innerHTML =
        '<h1>Coureurs</h1><p class="sub" style="margin-bottom:16px">' + state.riders.length + ' coureurs · liste utilisée pour les <strong>nouveaux</strong> lobbies (un lobby existant garde sa propre copie).</p>' +
        (state.autoInfo && !state.listMode
          ? '<div class="notice"><strong>Liste automatique.</strong> ' + esc(state.autoInfo) + ' Elle se met à jour toute seule.</div>'
          : state.listMode
            ? '<div class="notice"><strong>Liste ' + (state.listMode === 'startlist' ? 'd’une course' : 'personnalisée') + '.</strong> Elle n’est plus mise à jour automatiquement. <button class="link" id="autoBack">Revenir à la liste automatique</button></div>'
            : '<div class="notice"><strong>Données d’exemple.</strong> Elles seront remplacées par la liste automatique dès que le site en ligne l’aura récupérée.</div>') +
        '<details class="panel"><summary>Ajouter un coureur</summary><form id="addRider" class="add-form">' +
        '<div><label>Nom *</label><input type="text" name="nom" required></div><div><label>Équipe</label><input type="text" name="equipe"></div>' +
        '<div><label>Catégorie</label><input type="text" name="categorie" placeholder="GC, Sprint…"></div>' +
        '<div><label>Points</label><input type="number" step="any" name="points_base" value="50"></div><button class="btn" type="submit">Ajouter</button></form></details>' +
        '<details class="panel"><summary>Importer / exporter (CSV)</summary>' +
        '<p class="muted">Colonnes : <code>nom;equipe;categorie;points_base</code> (séparateur ; , ou tabulation, en-tête facultatif). Tu peux coller le contenu d’un Excel/Sheets ou choisir un fichier.</p>' +
        '<textarea id="csvText" placeholder="nom;equipe;categorie;points_base&#10;Tadej Pogačar;UAE Team Emirates;GC;98"></textarea>' +
        '<div class="tools" style="margin-top:10px"><label class="btn small ghost" style="margin:0;cursor:pointer">Choisir un fichier<input type="file" id="csvFile" accept=".csv,.txt,text/csv" hidden></label>' +
        '<button class="btn small" id="csvReplace">Importer et remplacer la liste</button><button class="btn small ghost" id="csvAdd">Importer et ajouter</button>' +
        '<button class="btn small ghost" id="csvExport">Exporter en CSV</button></div></details>' +
        '<details class="panel" id="rankPanel"><summary>Coller le classement PCS</summary>' +
        '<p class="muted">Sur ProCyclingStats, ouvre « Rankings », sélectionne le tableau à la souris, copie (Ctrl+C) et colle ici (Ctrl+V). Tu peux coller plusieurs pages à la suite.</p>' +
        '<textarea id="rankText" placeholder="1   1   -   POGAČAR Tadej   UAE Team Emirates - XRG   …"></textarea><p class="hint" id="rankInfo"></p>' +
        '<div class="tools" style="margin-top:10px"><button class="btn small" id="rankReplace">Remplacer la liste</button><button class="btn small ghost" id="rankMerge">Ajouter / mettre à jour</button></div></details>' +
        '<div class="panel"><div class="table-wrap"><table><thead><tr><th>Nom</th><th>Équipe</th><th>Catégorie</th><th class="num">Points</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
        '<p style="margin-top:12px"><button class="link danger" id="resetRiders">Remettre la liste d’exemple</button></p></div>';

      if ($('#autoBack')) $('#autoBack').onclick = function () { state.listMode = ''; state.autoKey = ''; S.save(); loadAutoRiders(true); };
      $('#rankText').oninput = function () {
        var r = L.parseRanking(this.value);
        $('#rankInfo').textContent = !this.value.trim() ? '' : r.length
          ? r.length + ' coureurs reconnus. Premier : ' + r[0].nom + ' (' + r[0].equipe + ', ' + r[0].points_base + ' pts).'
          : 'Aucun coureur reconnu : sélectionne bien les lignes du tableau, avec les noms et les points.';
      };
      function importRanking(replace) {
        var r = L.parseRanking($('#rankText').value);
        if (!r.length) return toast('Aucun coureur reconnu dans le texte collé.');
        function apply() {
          // La catégorie déjà saisie d'un coureur connu est conservée dans les deux cas.
          var known = {};
          state.riders.forEach(function (x) { known[L.normName(x.nom)] = x.categorie; });
          r.forEach(function (x) { x.categorie = known[L.normName(x.nom)] || x.categorie; });
          state.riders = replace ? r : L.mergeRiders(state.riders, r); state.listMode = 'manuel';
          S.save(); toast(r.length + ' coureurs importés.'); render();
        }
        if (!replace) return apply();
        ask('Remplacer les ' + state.riders.length + ' coureurs actuels par ' + r.length + ' coureurs du classement ?', 'Remplacer').then(function (ok) { if (ok) apply(); });
      }
      $('#rankReplace').onclick = function () { importRanking(true); };
      $('#rankMerge').onclick = function () { importRanking(false); };

      $('#addRider').onsubmit = function (e) {
        e.preventDefault();
        var f = this, pts = parseFloat(f.points_base.value);
        state.riders.push({ id: L.uid('r'), nom: f.nom.value.trim(), equipe: f.equipe.value.trim() || '—', categorie: f.categorie.value.trim() || 'Autre', points_base: isFinite(pts) ? pts : 50 });
        S.save(); toast('Coureur ajouté.'); render();
      };

      function doImport(replace) {
        var res = L.parseRidersCSV($('#csvText').value);
        if (!res.riders.length) return toast(res.errors[0] || 'Rien à importer.');
        function apply() {
          state.riders = replace ? res.riders : state.riders.concat(res.riders); state.listMode = 'manuel';
          S.save();
          toast(res.riders.length + ' coureurs importés' + (res.errors.length ? ' (' + res.errors.length + ' ligne(s) ignorée(s))' : '') + '.');
          render();
        }
        if (!replace) return apply();
        ask('Remplacer les ' + state.riders.length + ' coureurs actuels par ' + res.riders.length + ' coureurs ?', 'Remplacer').then(function (ok) { if (ok) apply(); });
      }
      $('#csvReplace').onclick = function () { doImport(true); };
      $('#csvAdd').onclick = function () { doImport(false); };
      $('#csvExport').onclick = function () { download('coureurs.csv', L.ridersToCSV(state.riders), 'text/csv'); };
      $('#csvFile').onchange = function (e) { var f = e.target.files[0]; if (f) readFile(f, function (t) { $('#csvText').value = t; }); };
      $('#resetRiders').onclick = function () {
        ask('Remettre la liste d’exemple ? Tes coureurs actuels seront remplacés.', 'Remettre').then(function (ok) {
          if (ok) { S.resetRiders(window.CF_SEED_RIDERS); state = S.get(); render(); }
        });
      };
      app.onclick = function (e) {
        var b = e.target.closest('[data-delr]'); if (!b) return;
        state.riders = state.riders.filter(function (r) { return r.id !== b.getAttribute('data-delr'); });
        S.save(); render();
      };
    }
    render();
  }

  /* Liste automatique : chargée à l'ouverture, sauf si une autre liste a été choisie à la main. */
  function loadAutoRiders(asked) {
    F.riders().then(function (d) {
      var list = (d && d.coureurs) || [];
      if (state.listMode || list.length < 100) { if (asked) toast('Liste automatique pas encore disponible.'); return; }
      var key = list.length + ':' + JSON.stringify(list).split('').reduce(function (h, c) { return (h * 31 + c.charCodeAt(0)) | 0; }, 7);
      if (state.autoKey === key) return;
      state.riders = L.ridersFromFeed(list, state.riders, true);
      state.autoKey = key;
      state.autoInfo = list.length + ' coureurs, saison ' + d.saison + ', source : ' + d.source + '.';
      S.save();
      if (/^#\/(coureurs)?$/.test(location.hash || '#/')) route();
    }).catch(function () { if (asked) { toast('Liste automatique indisponible ici : elle marche sur le site en ligne.'); route(); } });
  }

  window.addEventListener('hashchange', route);
  route();
  loadAutoRiders();
})();
