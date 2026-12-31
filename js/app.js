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
      '<p>Crée un lobby, drafte tes coureurs à tour de rôle (ordre serpent) et suis le classement course après course.</p>' +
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
      '<form id="newForm" class="panel">' +
      '<div class="row2"><div class="field"><label for="f_nom">Nom du lobby *</label><input type="text" id="f_nom" required maxlength="60" placeholder="Ex. Les Grimpeurs"></div>' +
      '<div class="field"><label for="f_course">Course</label><input type="text" id="f_course" maxlength="60" placeholder="Ex. Tour de France 2027"></div></div>' +
      '<div class="field"><label for="f_players">Joueurs * (un par ligne, 2 à 12)</label>' +
      '<textarea id="f_players" required placeholder="Kévin&#10;Max&#10;Julie | https://exemple.fr/julie.jpg"></textarea>' +
      '<p class="hint">Option : ajoute « | » puis l’adresse d’une photo pour avoir un avatar. Sans photo, ce sont les initiales qui s’affichent.</p></div>' +
      '<div class="row2"><div class="field"><label for="f_picks">Coureurs par joueur</label><input type="number" id="f_picks" min="1" max="20" value="' + CFG.defaultMaxPicks + '"></div>' +
      '<div class="field"><label for="f_timer">Temps par pick (secondes)</label><input type="number" id="f_timer" min="0" max="600" value="' + CFG.defaultTimer + '">' +
      '<p class="hint">0 = sans limite. À la fin du temps, le coureur sélectionné (ou à défaut le meilleur disponible) est pris automatiquement.</p></div></div>' +
      '<label class="check"><input type="checkbox" id="f_snake" checked><span>Ordre serpent (1→2→3 puis 3→2→1…)</span></label>' +
      '<label class="check"><input type="checkbox" id="f_random" checked><span>Tirer l’ordre de passage au hasard</span></label>' +
      '<p class="hint" style="margin-bottom:14px">Liste de coureurs utilisée : ' + state.riders.length + ' (modifiable dans l’onglet Coureurs).</p>' +
      '<button class="btn" type="submit">Lancer le draft</button></form>';

    $('#newForm').onsubmit = function (e) {
      e.preventDefault();
      var players = L.parsePlayers($('#f_players').value);
      var maxPicks = parseInt($('#f_picks').value, 10) || CFG.defaultMaxPicks;
      var timer = parseInt($('#f_timer').value, 10);
      if (!isFinite(timer) || timer < 0) timer = 0;
      if (players.length < 2) return toast('Il faut au moins 2 joueurs.');
      if (players.length > 12) return toast('12 joueurs maximum.');
      if (players.length * maxPicks > state.riders.length) {
        return toast('Pas assez de coureurs (' + state.riders.length + ') pour ' + players.length + ' × ' + maxPicks + ' picks.');
      }
      var lobby = L.createLobby({
        nom: $('#f_nom').value.trim(), course: $('#f_course').value.trim(),
        players: players, maxPicks: maxPicks, timerSec: timer,
        snake: $('#f_snake').checked, random: $('#f_random').checked
      }, state.riders);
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

    var selected = null, filter = 'Tous', query = '', viewPid = null;
    var total = L.totalPicks(l);
    if (!L.isDone(l)) { l.turnStartedAt = Date.now(); S.save(); }

    var cats = ['Tous'].concat(Array.from(new Set(l.riders.map(function (r) { return r.categorie; }))).sort());

    app.innerHTML =
      '<div class="draft-head"><div><h1>' + esc(l.nom) + '</h1><p class="sub" id="sub"></p></div>' +
      '<div class="timer" id="timer"><span class="tval" id="tval"></span><span class="tbar"><span class="tfill" id="tfill"></span></span></div></div>' +
      '<div class="banner" id="banner"></div>' +
      '<div class="draft-grid">' +
      '<section class="panel p-order"><h2>Ordre de draft</h2><div id="order"></div><div class="upcoming" id="upcoming"></div></section>' +
      '<section class="panel p-riders"><h2>Coureurs disponibles <span class="count" id="count"></span></h2>' +
      '<input type="search" id="search" placeholder="Rechercher un coureur ou une équipe…" autocomplete="off">' +
      '<div class="filters" id="filters"></div><div class="rider-list" id="riders"></div></section>' +
      '<section class="panel p-team"><h2 id="teamTitle">Équipe</h2><div id="team"></div></section>' +
      '</div>' +
      '<div class="actionbar" id="bar"></div>';

    var el = {
      sub: $('#sub'), timer: $('#timer'), tval: $('#tval'), tfill: $('#tfill'), banner: $('#banner'),
      order: $('#order'), upcoming: $('#upcoming'), count: $('#count'), filters: $('#filters'),
      riders: $('#riders'), team: $('#team'), teamTitle: $('#teamTitle'), bar: $('#bar'), search: $('#search')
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
      el.riders.innerHTML = list.length ? list.map(function (r) {
        return '<button class="rider' + (r.id === selected ? ' sel' : '') + '" data-id="' + esc(r.id) + '">' +
          '<span class="r-main"><span class="r-name">' + esc(r.nom) + '</span><span class="r-team">' + esc(r.equipe) + '</span>' +
          '<span class="tag">' + esc(r.categorie) + '</span></span><span class="r-pts">' + esc(r.points_base) + ' pts</span></button>';
      }).join('') : '<div class="empty">Aucun coureur ne correspond.</div>';
    }

    function renderTeam() {
      var pid = viewPid || L.currentPlayerId(l) || l.order[0];
      var team = L.teamOf(l, pid), html = '';
      el.teamTitle.textContent = 'Équipe de ' + pseudoOf(l, pid);
      for (var i = 0; i < l.maxPicks; i++) {
        var t = team[i];
        html += t
          ? '<div class="slot"><span class="num">' + (i + 1) + '</span><span class="s-name">' + esc(t.rider.nom) +
            '<span class="s-team">' + esc(t.rider.equipe) + ' · ' + esc(t.rider.categorie) + '</span></span></div>'
          : '<div class="slot empty"><span class="num">' + (i + 1) + '</span>Slot vide</div>';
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
          ? '<strong>' + esc(r.nom) + '</strong><span>' + esc(r.equipe) + ' · ' + esc(r.categorie) + ' · ' + esc(r.points_base) + ' pts</span>'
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
      var b = e.target.closest('.rider'); if (!b) return;
      selected = (selected === b.getAttribute('data-id')) ? null : b.getAttribute('data-id');
      renderRiders(); renderBar();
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
  // Message affiché quand les données automatiques ne sont pas disponibles
  var FEED_UNAVAILABLE = '<p class="muted">Les données automatiques ne sont pas disponibles ici. Elles fonctionnent sur le site hébergé, une fois la mise à jour planifiée activée (voir le README).</p>';

  function fmtDate(iso) {
    var d = iso ? new Date(iso) : null;
    return d && !isNaN(d) ? d.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '';
  }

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
      '<details class="panel" id="feedRes"><summary>Importer des résultats automatiques</summary><div id="feedResBody"><p class="muted">Chargement…</p></div></details>' +
      '<section class="panel"><h2>Courses et points</h2>' +
      '<p class="muted">Ajoute une course (ou une étape), puis saisis les points marqués par chaque coureur. Les totaux se mettent à jour automatiquement.</p>' +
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
        var items = team.map(function (t) {
          var pts = L.riderTotal(l, t.pick.riderId); sum += pts;
          return '<li><span>' + esc(t.rider.nom) + '</span><strong>' + pts + '</strong></li>';
        }).join('') || '<li class="muted"><span>Aucun coureur</span></li>';
        return '<div class="team-card"><header>' + avatar(l, pid, 34) + '<strong>' + esc(pseudoOf(l, pid)) + '</strong><span class="total">' + sum + '</span></header><ul>' + items + '</ul></div>';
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
      if (inp.value === '') delete c.points[rid]; else c.points[rid] = Number(inp.value);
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

    /* ----- Import automatique des résultats ----- */
    var feedLoaded = false;
    $('#feedRes').addEventListener('toggle', function () {
      if (!this.open || feedLoaded) return;
      feedLoaded = true;
      var body = $('#feedResBody');
      F.index().then(function (idx) {
        var cs = (idx && idx.courses) || [];
        if (!cs.length) { body.innerHTML = '<p class="muted">Aucune course dans les données automatiques pour l’instant.</p>'; return; }
        body.innerHTML =
          '<p class="muted">Choisis une course et une étape : les points sont calculés d’après la place à l’arrivée et le barème ci-dessous.' + (idx.generated_at ? ' Données du ' + esc(fmtDate(idx.generated_at)) + (idx.source ? ', source : ' + esc(idx.source) : '') + '.' : '') + '</p>' +
          '<div class="add-form" style="margin-bottom:10px">' +
          '<div><label>Course</label><select id="frCourse">' + cs.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.nom) + '</option>'; }).join('') + '</select></div>' +
          '<div><label>Étape</label><select id="frStage"></select></div></div>' +
          '<label>Barème (points par place : 1re, 2e, 3e…)</label><input type="text" id="frScale" inputmode="text">' +
          '<p class="hint">Séparés par des virgules ; décimales avec un point. Au-delà de la dernière valeur : 0 point.</p>' +
          '<div class="tools" style="margin-top:12px"><button class="btn small" id="frGo">Importer les points</button></div>';

        var scaleDirty = false;
        function stagesOf(cid) { return cs.filter(function (c) { return c.id === cid; })[0].stages || []; }
        function fillStages() {
          $('#frStage').innerHTML = stagesOf($('#frCourse').value).map(function (s) {
            return '<option value="' + esc(s.id) + '"' + (s.has_results ? '' : ' disabled') + '>' + esc(s.nom) + (s.has_results ? '' : ' (' + esc(s.note || 'pas encore de résultat') + ')') + '</option>';
          }).join('');
          var firstOk = stagesOf($('#frCourse').value).filter(function (s) { return s.has_results; });
          if (firstOk.length) $('#frStage').value = firstOk[firstOk.length - 1].id;
          fillScale();
        }
        function fillScale() {
          if (scaleDirty) return;
          $('#frScale').value = ($('#frStage').value === 'gc' ? L.DEFAULT_SCALE_GC : L.DEFAULT_SCALE).join(', ');
        }
        $('#frCourse').onchange = fillStages;
        $('#frStage').onchange = fillScale;
        $('#frScale').oninput = function () { scaleDirty = true; };
        fillStages();

        $('#frGo').onclick = function () {
          var cid = $('#frCourse').value, sid = $('#frStage').value;
          var scale = L.parseScale($('#frScale').value);
          if (!sid) return toast('Aucune étape avec résultat à importer.');
          if (!scale) return toast('Barème invalide : écris des nombres séparés par des virgules.');
          var course = cs.filter(function (c) { return c.id === cid; })[0];
          var stage = course.stages.filter(function (s) { return s.id === sid; })[0];
          F.results(cid, sid).then(function (results) {
            var r = L.pointsFromResults(l, results, scale);
            if (!r.matched) return toast('Aucun coureur de ta liste dans le top ' + scale.length + '. Charge d’abord la startlist automatique dans « Coureurs ».');
            var key = cid + '/' + sid;
            var existing = l.courses.filter(function (c) { return c.feed === key; })[0];
            if (existing) existing.points = r.points;
            else l.courses.push({ id: L.uid('c'), nom: course.nom + ' – ' + stage.nom, points: r.points, feed: key });
            S.save(); renderCourses(); refresh();
            toast(r.matched + ' coureur(s) marquent des points' + (existing ? ' (étape mise à jour)' : '') + (r.unmatched.length ? ' · ' + r.unmatched.length + ' du top sans correspondance dans ta liste' : '') + '.');
          }).catch(function () { toast('Résultats introuvables pour cette étape.'); });
        };
      }).catch(function () { body.innerHTML = FEED_UNAVAILABLE; });
    });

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
        '<details class="panel" id="feedList"><summary>Importer la startlist automatique</summary><div id="feedListBody"><p class="muted">Chargement…</p></div></details>' +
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

      var feedListLoaded = false;
      $('#feedList').addEventListener('toggle', function () {
        if (!this.open || feedListLoaded) return;
        feedListLoaded = true;
        var body = $('#feedListBody');
        F.index().then(function (idx) {
          var cs = ((idx && idx.courses) || []).filter(function (c) { return c.startlist_count > 0; });
          if (!cs.length) { body.innerHTML = '<p class="muted">Aucune startlist dans les données automatiques pour l’instant.</p>'; return; }
          body.innerHTML =
            '<p class="muted">Remplace la liste par les coureurs engagés. Les catégories et points de base déjà saisis sont conservés pour les coureurs reconnus.' + (idx.generated_at ? ' Données du ' + esc(fmtDate(idx.generated_at)) + (idx.source ? ', source : ' + esc(idx.source) : '') + '.' : '') + '</p>' +
            '<label>Course</label><select id="flCourse">' + cs.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.nom) + ' (' + c.startlist_count + ' coureurs)</option>'; }).join('') + '</select>' +
            '<div class="tools" style="margin-top:12px"><button class="btn small" id="flGo">Charger la startlist</button></div>';
          $('#flGo').onclick = function () {
            F.startlist($('#flCourse').value).then(function (list) {
              if (!list.length) return toast('Startlist vide.');
              var riders = L.ridersFromFeed(list, state.riders);
              ask('Remplacer les ' + state.riders.length + ' coureurs actuels par ' + riders.length + ' coureurs de la startlist ?', 'Remplacer').then(function (ok) {
                if (!ok) return;
                state.riders = riders; state.listMode = 'startlist'; S.save();
                toast(riders.length + ' coureurs importés.'); render();
              });
            }).catch(function () { toast('Startlist introuvable.'); });
          };
        }).catch(function () { body.innerHTML = FEED_UNAVAILABLE; });
      });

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
